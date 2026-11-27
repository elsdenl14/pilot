// Fonction Supabase « stripe-webhook » : Stripe l'appelle quand un paiement est confirmé.
// À déployer SANS vérification JWT : supabase functions deploy stripe-webhook --no-verify-jwt
// Secrets nécessaires : STRIPE_WEBHOOK_SECRET (whsec_…)
// Idempotence : chaque évènement Stripe est enregistré dans stripe_events (clé unique) ; chaque écriture est contrôlée ;
// en cas d'erreur on répond 500 (Stripe réessaie) et les étapes déjà faites ne sont jamais refaites. Voir migration_v27.sql.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const enc = new TextEncoder();
async function verify(raw: string, header: string, secret: string) {
  const parts = Object.fromEntries(header.split(",").map((x) => x.split("=") as [string, string]));
  const t = parts["t"], v1 = header.split(",").filter((x) => x.startsWith("v1=")).map((x) => x.slice(3));
  if (!t || !v1.length || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`${t}.${raw}`));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return v1.includes(hex);
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const resp = (m: string, status = 200) => new Response(m, { status });

Deno.serve(async (req) => {
  const raw = await req.text();
  const ok = await verify(raw, req.headers.get("stripe-signature") || "", Deno.env.get("STRIPE_WEBHOOK_SECRET") || "");
  if (!ok) return resp("Signature invalide", 400);
  let ev: any;
  try { ev = JSON.parse(raw); } catch (_) { return resp("JSON invalide", 400); }
  if (ev.type !== "checkout.session.completed" && ev.type !== "checkout.session.async_payment_succeeded") return resp("ignoré");
  const s = ev.data?.object;
  if (!s || !ev.id) return resp("évènement incomplet", 400);
  if (s.payment_status !== "paid") return resp("pas encore payé");

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const ref = "stripe:" + s.id;

  // 1) Réservation de l'évènement (clé unique) : un même évènement n'est traité qu'une fois, même reçu deux fois en même temps
  const ins = await sb.from("stripe_events").insert({ event_id: ev.id, session_id: s.id, type: ev.type, statut: "traitement" });
  if (ins.error) {
    if (String(ins.error.code) !== "23505") return resp("erreur : " + ins.error.message, 500);
    const { data: ex, error: e2 } = await sb.from("stripe_events").select("statut,created_at,plan").eq("event_id", ev.id).maybeSingle();
    if (e2 || !ex) return resp("erreur de lecture : " + (e2?.message || "introuvable"), 500);
    if (ex.statut === "ok") return resp("déjà traité");
    // évènement en échec (ou bloqué depuis plus de 2 minutes) : on le reprend une seule fois
    const stale = new Date(Date.now() - 120_000).toISOString();
    const { data: got, error: e3 } = await sb.from("stripe_events").update({ statut: "traitement", erreur: null, created_at: new Date().toISOString() })
      .eq("event_id", ev.id).or(`statut.eq.echec,and(statut.eq.traitement,created_at.lt.${stale})`).select("event_id");
    if (e3) return resp("erreur : " + e3.message, 500);
    if (!got || got.length !== 1) return resp("traitement en cours", 409); // Stripe réessaiera
  }
  const fail = async (msg: string) => { await sb.from("stripe_events").update({ statut: "echec", erreur: msg.slice(0, 500) }).eq("event_id", ev.id); return resp("erreur : " + msg, 500); };

  try {
    const fid = s.metadata?.facture_id || s.client_reference_id;
    const { data: f, error: ef } = await sb.from("v_factures").select("id,numero,reste,client_id,client_nom").eq("id", fid).maybeSingle();
    const { data: fo, error: eo } = await sb.from("factures").select("user_id").eq("id", fid).maybeSingle();
    if (ef || eo) return await fail((ef || eo)!.message);
    if (!f || !fo) {
      await sb.from("stripe_events").update({ statut: "ok", erreur: "facture introuvable" }).eq("event_id", ev.id);
      return resp("facture introuvable"); // rien à réessayer
    }
    const paid = r2(Math.round(Number(s.amount_total)) / 100);
    const today = new Date().toISOString().slice(0, 10);

    // 2) Plan (montant appliqué / trop-perçu) figé à la première tentative : une reprise ne le recalcule pas
    const { data: prev, error: ep } = await sb.from("stripe_events").select("plan").eq("event_id", ev.id).maybeSingle();
    if (ep) return await fail(ep.message);
    let plan = prev?.plan as { appl: number; exc: number } | null;
    if (!plan) {
      // la même session peut arriver via deux types d'évènements : on reprend alors son plan s'il existe déjà
      const { data: same } = await sb.from("stripe_events").select("plan").eq("session_id", s.id).not("plan", "is", null).limit(1);
      plan = same?.[0]?.plan ?? null;
    }
    if (!plan) {
      const reste = Math.max(0, r2(Number(f.reste)));
      const appl = Math.min(paid, reste);
      plan = { appl, exc: r2(paid - appl) };
    }
    const up = await sb.from("stripe_events").update({ plan }).eq("event_id", ev.id);
    if (up.error) return await fail(up.error.message);

    // 3) Paiement (une seule fois par session, vérifié aussi côté base par un index unique)
    let payId: string | null = null;
    if (plan.appl > 0.005) {
      const { data: ex, error: e1 } = await sb.from("paiements").select("id").eq("reference", ref).maybeSingle();
      if (e1) return await fail(e1.message);
      if (ex) payId = ex.id;
      else {
        const { data: pay, error } = await sb.from("paiements").insert({ user_id: fo.user_id, facture_id: f.id, montant: plan.appl, date_paiement: today, mode: "Carte", reference: ref }).select("id").single();
        if (error) {
          if (String(error.code) !== "23505") return await fail(error.message);
          const { data: again, error: e4 } = await sb.from("paiements").select("id").eq("reference", ref).maybeSingle();
          if (e4 || !again) return await fail(e4?.message || "paiement introuvable");
          payId = again.id;
        } else payId = pay.id;
      }
    }
    // 4) Trop-perçu : crédit client créé une seule fois (référence unique)
    if (plan.exc > 0.005) {
      const { data: ec, error: e5 } = await sb.from("client_credits").select("id").eq("reference", ref).maybeSingle();
      if (e5) return await fail(e5.message);
      if (!ec) {
        const { error } = await sb.from("client_credits").insert({ user_id: fo.user_id, client_id: f.client_id, montant: plan.exc, type: "Trop-perçu", facture_id: f.id, paiement_id: payId, date_op: today, mode: "Carte", reference: ref, motif: `Excédent sur ${f.numero} (paiement en ligne)` });
        if (error && String(error.code) !== "23505") return await fail(error.message);
      }
    }
    // 5) Lien de paiement
    const lk = await sb.from("paiement_liens").update({ statut: "Payé", paid_at: new Date().toISOString() }).eq("ref_externe", s.id);
    if (lk.error) return await fail(lk.error.message);
    // 6) Notification (facultative, une seule fois grâce à la réservation de l'évènement)
    try { await sb.from("notifications").insert({ user_id: fo.user_id, type: "paiement", titre: `Paiement reçu · ${f.numero}`, message: `${f.client_nom} a payé ${paid.toFixed(2)} € par carte.` }); } catch (_) { /* facultatif */ }
    const done = await sb.from("stripe_events").update({ statut: "ok", erreur: null, processed_at: new Date().toISOString() }).eq("event_id", ev.id);
    if (done.error) return await fail(done.error.message);
    return resp("ok");
  } catch (e) {
    return await fail(String((e as Error).message || e));
  }
});

/* v29 : historique contextuel dans les fiches, bilan des avenants sur le devis d'origine, espace client personnel (lien par client).
   Rien de dupliqué : l'historique lit le journal d'audit existant, les avenants sont les devis rattachés (parent_id), l'espace client
   affiche les devis, factures et chantiers déjà dans Pilot et renvoie vers les pages de partage existantes. Tables : migration_v29.sql. */

function loadV29() { return ex29Load(); }
async function ex29Load() {
  try { db.portails = await q(sb.from("client_portails").select("*").order("created_at")); db.v29 = true; }
  catch (e) { db.portails = []; db.v29 = false; }
}

/* ---------- Historique contextuel (chargé à la demande pour garder les fiches légères) ---------- */
const HI_EV = {
  facture_creee: "Facture créée", facture_emise: "Facture émise", facture_annulee: "Facture annulée", facture_statut: "Statut de la facture modifié", facture_supprimee_brouillon: "Brouillon supprimé",
  paiement_enregistre: "Paiement enregistré", paiement_modifie: "Paiement modifié", paiement_supprime: "Paiement supprimé",
  devis_cree: "Devis créé", devis_statut: "Statut du devis modifié", devis_supprime: "Devis supprimé", chantier_cree: "Chantier créé", chantier_statut: "Statut du chantier modifié",
};
function histCard(ids) {
  const l = (ids || []).filter(Boolean);
  if (!l.length) return "";
  return card("Historique", `<div id="histbox" class="cb"><button class="btn o sm" data-act="histLoad" data-id="${esc(l.join(","))}">Afficher l'historique</button><p class="mut" style="margin:8px 0 0">Créations, changements de statut, paiements et corrections, avec la date et l'auteur.</p></div>`);
}
async function histLoad(ids) {
  const box = $("#histbox"); if (!box) return;
  box.innerHTML = `<p class="mut" style="margin:0">Chargement…</p>`;
  try {
    const rows = await q(sb.from("audit_journal").select("at,evenement,table_name,record_id,detail").in("record_id", String(ids).split(",")).order("at", { ascending: false }).limit(100));
    box.innerHTML = rows.length ? rows.map((r) => { const d = r.detail || {}, tr = d.de && d.vers ? `${esc(d.de)} → ${esc(d.vers)}` : d.de && d.a ? `${esc(d.de)} → ${esc(d.a)}` : d.montant ? E2(d.montant) : "";
      return `<div class="row"><div><b>${esc(HI_EV[r.evenement] || String(r.evenement).replace(/_/g, " "))}</b><small>${new Date(r.at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })} · ${esc(d.par || "utilisateur de l'entreprise")}${d.numero ? " · " + esc(d.numero) : ""}${tr ? " · " + tr : ""}</small></div></div>`; }).join("")
      + `<p class="note">Ce journal est protégé : ses lignes ne peuvent ni être modifiées ni supprimées.</p>`
      : `<p class="mut" style="margin:0">Aucun événement enregistré pour cet élément (les événements antérieurs à l'activation du journal n'existent pas).</p>`;
  } catch (e) { box.innerHTML = `<p class="mut" style="margin:0">Historique indisponible : ${esc(friendly(e))}</p>`; }
}

/* ---------- Avenants : bilan sur le devis d'origine ---------- */
function avenantCard(d) {
  if (!db.v14 || !db.avn) return "";
  const parent = db.avn[d.id] ? byId(db.devis, db.avn[d.id]) : null;
  if (parent) return card("Avenant", `<dl class="kv"><dt>Devis d'origine</dt><dd><a href="#/devis/${parent.id}">${esc(parent.numero || "")}</a></dd><dt>Statut</dt><dd>${chip(d.statut)}</dd></dl><p class="note">Cet avenant ne modifie le montant du marché qu'une fois accepté ou signé par le client.</p>`);
  const avs = db.devis.filter((x) => db.avn[x.id] === d.id);
  if (!avs.length) return "";
  const acc = avs.filter((a) => a.statut === "Accepté"), init = Number(d.montant_ht) || 0, add = r2(acc.reduce((s, a) => s + (Number(a.montant_ht) || 0), 0)), tot = r2(init + add), ch = d.chantier_id ? byId(db.chantiers, d.chantier_id) : null;
  const sync = ch && Math.abs((Number(ch.montant_marche) || 0) - tot) > 0.5 && d.statut === "Accepté";
  return card("Avenants", `${tbl(["Avenant", "Statut", { h: "HT", r: 1 }], avs.map((a) => ({ go: `devis/${a.id}`, c: [`<strong>${esc(a.numero || "Brouillon")}</strong><small>${D(a.date_devis)}</small>`, chip(a.statut), `<span class="num">${E2(a.montant_ht)}</span>`] })))}
    <dl class="kv"><dt>Devis initial</dt><dd>${E2(init)} HT</dd><dt>Avenants acceptés</dt><dd>${E2(add)} HT</dd><dt>Marché actuel</dt><dd><b>${E2(tot)} HT</b></dd></dl>
    ${sync ? `<div class="cb"><button class="btn o sm w" data-act="avSync" data-id="${d.id}">Mettre à jour le montant du chantier (${E(tot)} HT)</button></div>` : ""}
    <p class="note">Seuls les avenants acceptés sont comptés. Les avenants proposés ou refusés ne changent pas le montant du marché.</p>`);
}
async function avSync(id) {
  if (!guard()) return;
  const d = byId(db.devis, id), ch = d && d.chantier_id ? byId(db.chantiers, d.chantier_id) : null; if (!ch) return;
  const acc = db.devis.filter((x) => db.avn[x.id] === id && x.statut === "Accepté"), tot = r2((Number(d.montant_ht) || 0) + acc.reduce((s, a) => s + (Number(a.montant_ht) || 0), 0));
  if (!confirm(`Remplacer le montant du marché du chantier « ${ch.nom} » (${E2(ch.montant_marche || 0)} HT) par ${E2(tot)} HT, avenants acceptés compris ?`)) return;
  await q(sb.from("chantiers").update({ montant_marche: tot }).eq("id", ch.id)); toast("Montant du chantier mis à jour.", "ok"); await refresh();
}

/* ---------- Espace client personnel (un lien par client) ---------- */
/* Adresse du site « Espace client » (dépôt pilot-client), ex. "https://pilot-client.exemple.workers.dev/". Vide = page p.html de cette application. */
const PORTAL_URL = "";
const portalLink = (t) => (PORTAL_URL ? PORTAL_URL.replace(/\/?$/, "/") + "?c=" + t : new URL("p.html?c=" + t, location.href).href);
function clientPortalCard(cid) {
  const c = byId(db.clients, cid); if (!c) return "";
  if (!db.v29) return card("Espace client", `<p class="emp" style="padding:16px 18px;margin:0;color:var(--mut)">Pour donner à ce client un espace personnel (devis, factures, avancement), exécutez <b>migration_v29.sql</b> dans Supabase.</p>`);
  const p = db.portails.find((x) => x.client_id === cid), on = p && p.actif !== false && !p.revoque_at;
  if (!p) return card("Espace client", `<div class="cb"><p class="mut" style="margin:0 0 10px">Un lien personnel où ${esc(c.nom)} retrouve ses devis envoyés, ses factures et l'avancement de ses chantiers, sans compte. Vous choisissez ce qui est visible.</p>${btn("Créer son espace client", "pcNew", cid, "", "w")}</div>`);
  const ck = (k, l) => `<label class="chk" style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-chg="pcOpt" data-id="${p.id}" data-arg="${k}" ${p[k] ? "checked" : ""}>${l}</label>`;
  return card("Espace client", `<div class="cb">${on ? `<p style="margin:0 0 8px">Lien actif · ${p.derniere_visite ? "dernière visite le " + new Date(p.derniere_visite).toLocaleDateString("fr-FR") : "jamais ouvert"}</p>
    <input readonly value="${esc(portalLink(p.token))}" style="width:100%;margin-bottom:8px" aria-label="Lien de l'espace client">
    <div style="display:flex;gap:14px;flex-wrap:wrap;margin-bottom:10px">${ck("voir_devis", "Devis envoyés")}${ck("voir_factures", "Factures")}${ck("voir_chantiers", "Avancement des chantiers")}</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap">${btn("Copier le lien", "pcCopy", p.id, "", "o sm")}${c.email ? `<a class="btn o sm" href="mailto:${esc(c.email)}?subject=${encodeURIComponent("Votre espace client")}&body=${encodeURIComponent("Bonjour,\n\nVoici le lien pour suivre vos devis, factures et chantiers :\n" + portalLink(p.token) + "\n\nCordialement")}">Envoyer par e-mail</a>` : ""}${btn("Révoquer l'accès", "pcRevoke", p.id, "", "dn-o sm w")}</div>`
    : `<p style="margin:0 0 10px"><span class="chip dn">Accès révoqué</span> Le lien ne fonctionne plus.</p>${btn("Réactiver avec un nouveau lien", "pcRenew", p.id, "", "w")}`}
    <p class="note" style="margin:10px 0 0">Toute personne qui possède ce lien voit ces informations : ne l'envoyez qu'à ce client. Seuls les devis déjà envoyés et les factures émises apparaissent. Le paiement en ligne passe par la page de chaque facture, si vous l'avez configuré.</p></div>`);
}
const exActions = {
  histLoad: (id) => histLoad(id), avSync: (id) => avSync(id),
  pcNew: async (cid) => { if (!guard()) return; await q(sb.from("client_portails").insert({ client_id: cid, token: crypto.randomUUID(), actif: true, voir_devis: true, voir_factures: true, voir_chantiers: true })); await ex29Load(); toast("Espace client créé.", "ok"); render(true); },
  pcOpt: async (id, k, el) => { if (!guard()) { el.checked = !el.checked; return; } await q(sb.from("client_portails").update({ [k]: !!el.checked }).eq("id", id)); await ex29Load(); },
  pcCopy: async (id) => { const p = db.portails.find((x) => x.id === id); if (!p) return; try { await navigator.clipboard.writeText(portalLink(p.token)); toast("Lien copié.", "ok"); } catch (e) { toast("Copiez le lien affiché dans le champ.", "dn"); } },
  pcRevoke: async (id) => { if (!guard() || !confirm("Révoquer l'accès ? Le lien actuel cessera immédiatement de fonctionner.")) return; await q(sb.from("client_portails").update({ actif: false, revoque_at: new Date().toISOString() }).eq("id", id)); await ex29Load(); render(true); },
  pcRenew: async (id) => { if (!guard()) return; await q(sb.from("client_portails").update({ actif: true, revoque_at: null, token: crypto.randomUUID() }).eq("id", id)); await ex29Load(); toast("Nouveau lien créé.", "ok"); render(true); },
};

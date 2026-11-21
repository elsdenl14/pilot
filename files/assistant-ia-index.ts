// Fonction Supabase « assistant-ia » : répond aux questions de l'utilisateur à partir du résumé de ses données.
// Déploiement : supabase functions deploy assistant-ia      (la vérification JWT reste activée : seul un utilisateur connecté peut l'appeler)
// Secret requis : supabase secrets set ANTHROPIC_API_KEY=sk-ant-...      Optionnel : ANTHROPIC_MODEL
// Copiez ce fichier en supabase/functions/assistant-ia/index.ts avant de déployer.

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const SYSTEM = `Tu es l'assistant du logiciel Pilot, utilisé par des entreprises du bâtiment. Tu réponds en français, de façon claire et utile, et tu peux aider sur n'importe quel sujet raisonnable : pas seulement les données de l'entreprise.
Tu peux notamment :
- analyser les données du CONTEXTE (JSON : chantiers, devis, factures, trésorerie, journal…) et citer noms, numéros et montants ;
- rédiger des e-mails, relances, réponses à un client, descriptifs de travaux, mentions de devis, comptes rendus ;
- faire des calculs de métier (quantités, pertes, surfaces, béton, peinture, carrelage, placo, marges, coefficients, TVA 20 / 10 / 5,5 %, acomptes, retenue de garantie) en montrant le raisonnement ;
- donner des conseils pratiques de chantier, de gestion et d'organisation, expliquer des termes et des règles courantes du bâtiment ;
- expliquer comment utiliser Pilot : devis et factures (sections, lignes fourniture / main d'œuvre / sous-traitance / matériel / divers, aperçu PDF en direct, import de design), plans (dessin à l'échelle, murs, pièces, portes, fenêtres, cotes, quantitatif, devis brouillon), chantiers, achats, paiements, support (menu Administration > Support).
Règles :
- Pour les chiffres de l'entreprise, n'utilise que le CONTEXTE ; si une donnée n'y figure pas, dis-le et propose où la trouver dans Pilot. Ne jamais inventer un montant, un nom ou une date de l'entreprise.
- Pour le reste, réponds avec tes connaissances générales, en précisant quand une réponse dépend de la situation ou doit être vérifiée.
- Adapte la longueur : court pour une question simple, détaillé quand on te demande de rédiger ou d'expliquer. Pose une question de clarification seulement si c'est vraiment nécessaire.
- Montants en euros avec espaces (12 450 €), précise HT ou TTC. Listes à puces pour 3 éléments ou plus, **gras** pour les chiffres clés.
- Pas de conseil juridique, fiscal ou comptable définitif : donne les repères généraux et recommande de le vérifier avec un professionnel pour les cas engageants.
- Si l'utilisateur a un problème avec le logiciel que tu ne peux pas résoudre, indique la page Support de Pilot.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const key = Deno.env.get("ANTHROPIC_API_KEY");
    if (!key) return json({ error: "ANTHROPIC_API_KEY manquant côté serveur." }, 500);
    const { messages, context } = await req.json();
    if (!Array.isArray(messages) || !messages.length) return json({ error: "Question manquante." }, 400);
    const ctx = JSON.stringify(context ?? {}).slice(0, 60000);
    const msgs = messages.slice(-24).map((m: { role: string; content: string }) => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content ?? "").slice(0, 8000) }));
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: Deno.env.get("ANTHROPIC_MODEL") || "claude-sonnet-4-5", max_tokens: 2000, system: `${SYSTEM}\n\nCONTEXTE (données de l'entreprise, date du jour incluse) :\n${ctx}`, messages: msgs }),
    });
    const out = await r.json();
    if (!r.ok) return json({ error: out?.error?.message || "Erreur du service IA." }, 502);
    const answer = (out.content || []).filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("\n").trim();
    return json({ answer });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});

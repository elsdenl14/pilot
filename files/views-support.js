/* v25 · Support : contacter l'équipe depuis Pilot (formulaire + e-mail), questions fréquentes, suivi des demandes.
   Les demandes sont enregistrées dans la table support_tickets (migration_v25.sql). Facultatif : window.PILOT_CONFIG.supportEmail
   (config.js) affiche une adresse e-mail et propose d'ouvrir le message dans la messagerie de l'utilisateur. */

Object.assign(ic, { support: "M4 13v-1a8 8 0 0116 0v1 M4 13h3v5H5a1 1 0 01-1-1z M20 13h-3v5h2a1 1 0 001-1z M17 18a4 4 0 01-4 3h-2" });
const SUP_CATS = ["Question d'utilisation", "Problème ou bug", "Demande d'amélioration", "Facturation et abonnement", "Autre"];
const SUP_FAQ = [
  ["Comment créer un devis rapidement ?", "Devis > Nouveau devis. Ajoutez des lignes par type (fourniture, main d'œuvre, sous-traitance, matériel, divers), organisez-les en sections et suivez le rendu PDF en direct à droite."],
  ["Comment importer le design de mes devis ?", "Paramètres > Documents PDF > Importer mon design. Pilot reprend les couleurs, la police, les tailles, la disposition et le style du tableau de votre fichier (PDF de préférence) et adapte le contenu à chaque document."],
  ["Comment chiffrer à partir d'un plan ?", "Chantiers > Plans. Dessinez un plan à l'échelle ou importez un PDF, mesurez, puis « Quantitatif » pour créer un devis brouillon."],
  ["Le PDF ne s'affiche pas", "L'aperçu est affiché dans la page. S'il reste vide, rechargez la page (Ctrl+F5) ou utilisez « Ouvrir dans un onglet »."],
  ["Où sont mes données ?", "Dans votre espace Pilot sécurisé : chaque compte ne voit que ses propres données."],
];
const supMail = () => (window.PILOT_CONFIG?.supportEmail || "").trim();
const supDiag = () => ({ page: location.hash || "#/", navigateur: navigator.userAgent, ecran: `${innerWidth}x${innerHeight}`, date: new Date().toISOString(), entreprise: db.ent?.nom || "" });

V.support = async () => {
  let rows = [], ok = true;
  try { rows = await q(sb.from("support_tickets").select("*").order("created_at", { ascending: false }).limit(20)); } catch (e) { ok = false; }
  const mail = supMail();
  const contact = `<div class="cb"><div class="sup-row"><div><b>Écrire au support</b><div class="mut">Décrivez votre question ou votre problème : on vous répond par e-mail.</div></div>${btn("Nouveau message", "supportNew", "", "", "w")}</div>
    ${mail ? `<div class="sup-row"><div><b>Par e-mail</b><div class="mut"><a href="mailto:${esc(mail)}">${esc(mail)}</a></div></div></div>` : ""}</div>`;
  const faq = `<div class="cb">${SUP_FAQ.map(([qq, a]) => `<details class="sup-q"><summary>${esc(qq)}</summary><p>${esc(a)}</p></details>`).join("")}<p class="mut" style="margin:10px 0 0">Une autre question ? L'<b>assistant</b> (bouton en bas à droite) répond librement à vos questions sur Pilot et sur votre activité.</p></div>`;
  const list = ok ? (rows.length ? `<div class="cb">${rows.map((r) => `<div class="row"><div><b>${esc(r.sujet)}</b><small>${esc(r.categorie || "")} · ${D(r.created_at)}</small></div>${chip(r.statut || "Envoyée")}</div>`).join("")}</div>` : `<p class="mut" style="padding:16px 18px;margin:0">Aucune demande pour le moment.</p>`)
    : `<p class="mut" style="padding:16px 18px;margin:0">Le suivi des demandes sera activé après l'exécution de <b>migration_v25.sql</b> dans Supabase. Vous pouvez déjà écrire au support par e-mail.</p>`;
  return page("Support", "Une question, un problème, une idée ? Contactez-nous depuis Pilot.", btn("Nouveau message", "supportNew", "", "", "w"),
    card("Nous contacter", contact) + card("Questions fréquentes", faq) + card("Mes demandes", list));
};

function supportForm(pre = {}) {
  const mail = supMail();
  modal("Contacter le support", `<div class="frm">
    ${fld({ k: "categorie", l: "Type de demande", t: "select", r: 0, cls: "full", v: pre.categorie || SUP_CATS[0], o: SUP_CATS.map((c) => ({ v: c, l: c })) })}
    ${fld({ k: "sujet", l: "Sujet", r: 1, cls: "full", v: pre.sujet || "", ph: "En une phrase" })}
    ${fld({ k: "message", l: "Votre message", t: "textarea", rows: 6, r: 1, cls: "full", v: pre.message || "", ph: "Que s'est-il passé ? Que souhaitiez-vous faire ?" })}
    <label class="full" style="display:flex;gap:8px;align-items:flex-start;cursor:pointer;font-size:13px"><input type="checkbox" name="diag" value="1" checked style="width:auto;margin-top:3px"><span>Joindre des informations techniques (page, navigateur) pour accélérer le diagnostic. Aucune donnée de facturation n'est jointe.</span></label></div>
    ${mail ? `<p class="note" style="margin:10px 0 0">Vous préférez l'e-mail ? <a href="mailto:${esc(mail)}">${esc(mail)}</a></p>` : ""}`, {
    submit: "Envoyer", cancel: "Annuler",
    onSubmit: async (v, api) => {
      if (!guard()) return;
      if (!(v.sujet || "").trim() || !(v.message || "").trim()) throw new Error("Indiquez un sujet et un message.");
      const infos = v.diag ? supDiag() : null;
      try {
        await q(sb.from("support_tickets").insert({ categorie: v.categorie, sujet: v.sujet.trim(), message: v.message.trim(), infos, email: typeof email !== "undefined" ? email : null }));
      } catch (e) {
        if (!mail) throw new Error("L'envoi n'est pas encore activé sur ce compte (migration_v25.sql). " + friendly(e));
        window.location.href = `mailto:${mail}?subject=${encodeURIComponent(v.sujet.trim())}&body=${encodeURIComponent(v.message.trim() + (infos ? "\n\n--\n" + JSON.stringify(infos) : ""))}`;
        api.close(); return;
      }
      api.close(); toast("Message envoyé au support. Merci !", "ok");
      if (location.hash.startsWith("#/support")) render(true);
    },
  });
}
const supportActions = { supportNew: (id, arg) => supportForm(), supportContact: () => supportForm() };

/* Centre d'automatisations (v26)
   Principes : aucune opération financière ou contractuelle sensible n'est validée sans clic humain ; chaque règle est activable,
   configurable ; chaque exécution est tracée dans auto_journal ; un même événement ne déclenche jamais deux fois la même action
   (clé unique par règle + élément, réservée AVANT l'action) ; les droits sont revérifiés à chaque exécution.
   Le moteur tourne dans le navigateur (au chargement puis toutes les 5 min tant que Pilot est ouvert) : il n'y a pas de planificateur serveur. */

const AU_PREF = "auto_cfg";
const AU = { j: [], busy: false, last: 0, timer: 0, ok: null, dom: "", st: "", jf: "" };
const auDay = () => today();
const auNum = (v, d) => { const n = parseFloat(String(v ?? "").replace(",", ".")); return isFinite(n) ? n : d; };
const auPerm = (r) => !r.perm || (typeof permOk === "function" ? permOk(r.perm) : true);

/* ---------- Règles ---------- */
const AU_RULES = [
  { id: "devis_accepte_chantier", dom: "Commercial", nom: "Devis accepté : proposer le chantier", mode: "proposition", sensible: true, perm: "ventes",
    desc: "Propose de créer le chantier à partir d'un devis accepté (client, adresse, montant). Rien n'est créé sans votre validation.",
    quand: "Un devis passe au statut « Accepté ».", si: "Le devis n'est lié à aucun chantier et a un client.", alors: "Propose la création d'un chantier lié au devis (à valider).",
    params: { jours: 60 }, schema: [["jours", "Ne considérer que les devis des … derniers jours", "Évite de proposer des chantiers pour de très vieux devis."]],
    scan: (p) => db.devis.filter((d) => d.statut === "Accepté" && !d.chantier_id && daysBetween(String(d.date_devis || "").slice(0, 10) || auDay(), auDay()) <= p.jours)
      .map((d) => ({ cle: `devis:${d.id}`, titre: `Créer le chantier du devis ${d.numero || ""}`.trim(), message: `${d.client_nom || "Client"} · ${E(d.montant_ht || 0)} HT`, lien: `devis/${d.id}`, cible_type: "devis", cible_id: d.id, incomplet: !d.client_id ? "Devis sans client : règle non exécutée." : "" })),
    obsolete: (row) => { const d = byId(db.devis, row.cible_id); return !d ? "Devis introuvable." : d.chantier_id ? "Le devis est déjà lié à un chantier." : d.statut !== "Accepté" ? "Le devis n'est plus accepté." : ""; },
    apply: async (row) => {
      const { data: d } = await sb.from("devis").select("id,numero,client_id,chantier_id,statut,objet").eq("id", row.cible_id).maybeSingle();
      if (!d) throw new Error("Devis introuvable.");
      if (d.chantier_id) throw new Error("Ce devis est déjà lié à un chantier : aucun doublon créé.");
      if (d.statut !== "Accepté") throw new Error("Le devis n'est plus au statut « Accepté ».");
      const dv = byId(db.devis, d.id) || {}, c = byId(db.clients, d.client_id) || {};
      const ch = await q(sb.from("chantiers").insert({ nom: `${d.objet || "Devis " + (d.numero || "")}${c.nom ? " · " + c.nom : ""}`.trim(), client_id: d.client_id, adresse: c.adresse || null, ville: c.ville || null, statut: "En cours", montant_marche: Number(dv.montant_ht) || 0, notes: `Créé depuis le devis ${d.numero || ""}.` }).select("id").single());
      await q(sb.from("devis").update({ chantier_id: ch.id }).eq("id", d.id).is("chantier_id", null));
      return { detail: `Chantier créé et lié au devis ${d.numero || ""}.`, lien: `chantiers/${ch.id}` };
    } },
  { id: "devis_relance", dom: "Commercial", nom: "Devis sans réponse : tâche de relance", mode: "tache", perm: "ventes",
    desc: "Crée une tâche pour relancer le client quand un devis envoyé reste sans réponse.",
    quand: "Un devis envoyé n'a pas de réponse après un délai.", si: "Statut « Envoyé » depuis plus de N jours.", alors: "Crée une tâche de relance liée au devis.",
    params: { jours: 7 }, schema: [["jours", "Délai sans réponse (jours)", ""]],
    scan: (p) => db.devis.filter((d) => d.statut === "Envoyé" && daysBetween(String(d.date_devis || "").slice(0, 10) || auDay(), auDay()) >= p.jours)
      .map((d) => ({ cle: `devis:${d.id}`, titre: `Relancer ${d.client_nom || "le client"} : devis ${d.numero || ""}`.trim(), message: `Sans réponse depuis ${daysBetween(String(d.date_devis).slice(0, 10), auDay())} jours.`, lien: `devis/${d.id}`, cible_type: "devis", cible_id: d.id })),
    effect: (it) => auTache({ titre: it.titre, description: it.message, echeance: auDay(), priorite: "Normale", lien: it.lien, regle: "devis_relance" }) },
  { id: "devis_expire", dom: "Commercial", nom: "Devis qui expire : notification", mode: "notif", perm: "ventes",
    desc: "Vous prévient quand la validité d'un devis envoyé approche ou est dépassée.",
    quand: "La date de validité d'un devis approche.", si: "Statut « Envoyé ».", alors: "Notification dans Pilot avec lien vers le devis.",
    params: { avant: 3 }, schema: [["avant", "Prévenir … jours avant la fin de validité", ""]],
    scan: (p) => db.devis.filter((d) => d.statut === "Envoyé" && d.date_devis && daysBetween(auDay(), addDays(String(d.date_devis).slice(0, 10), Number(d.validite_jours) || 30)) <= p.avant)
      .map((d) => { const fin = addDays(String(d.date_devis).slice(0, 10), Number(d.validite_jours) || 30); return { cle: `devis:${d.id}`, titre: fin < auDay() ? `Devis ${d.numero || ""} expiré` : `Devis ${d.numero || ""} bientôt expiré`, message: `${d.client_nom || ""} · validité jusqu'au ${D(fin)}`, lien: `devis/${d.id}`, cible_type: "devis", cible_id: d.id }; }) },
  { id: "facture_echeance", dom: "Facturation", nom: "Échéance de facture proche : rappel interne", mode: "notif", perm: "ventes",
    desc: "Rappel interne avant l'échéance d'une facture non réglée.",
    quand: "L'échéance d'une facture approche.", si: "Facture envoyée et non soldée, pas encore en retard.", alors: "Notification dans Pilot avec lien vers la facture.",
    params: { avant: 3 }, schema: [["avant", "Prévenir … jours avant l'échéance", ""]],
    scan: (p) => ouvertes().filter((f) => f.echeance && f.echeance >= auDay() && daysBetween(auDay(), f.echeance) <= p.avant)
      .map((f) => ({ cle: `facture:${f.id}`, titre: `Facture ${f.numero} à échéance le ${D(f.echeance)}`, message: `${f.client_nom || ""} · reste ${E(f.reste)}`, lien: `factures/${f.id}`, cible_type: "facture", cible_id: f.id })) },
  { id: "facture_relance", dom: "Facturation", nom: "Facture échue : proposer la relance client", mode: "proposition", sensible: true, perm: "ventes",
    desc: "Propose une relance client à plusieurs niveaux. Rien n'est envoyé : « Ouvrir la relance » ouvre le message à relire et à envoyer vous-même. Les propositions s'arrêtent dès que la facture est réglée.",
    quand: "Une facture devient échue et reste impayée.", si: "Reste à payer, pas de promesse de paiement en cours, niveau non encore proposé.", alors: "Propose la relance du niveau atteint (1, 2 puis 3), à valider.",
    params: { n1: 3, n2: 15, n3: 30 }, schema: [["n1", "Niveau 1 : jours après l'échéance", "Rappel amiable"], ["n2", "Niveau 2 : jours après l'échéance", "Relance ferme"], ["n3", "Niveau 3 : jours après l'échéance", "Mise en demeure"]],
    scan: (p) => enRetard().map((f) => {
      const d = daysBetween(f.echeance, auDay()), pm = db.v9 && typeof rgPromesse === "function" ? rgPromesse(f.id) : null;
      if (pm && pm.date_promesse >= auDay()) return null;
      const niv = d >= p.n3 ? 3 : d >= p.n2 ? 2 : d >= p.n1 ? 1 : 0;
      if (!niv) return null;
      return { cle: `facture:${f.id}:n${niv}`, titre: `Relance niveau ${niv} · ${f.numero}`, message: `${f.client_nom || ""} · ${E(f.reste)} en retard de ${d} j`, lien: `factures/${f.id}`, cible_type: "facture", cible_id: f.id, data: { niveau: niv } };
    }).filter(Boolean),
    obsolete: (row) => { const f = byId(db.factures, row.cible_id); return !f || !(f.reste > 0.005) || ["Payée", "Soldée", "Annulée"].includes(f.statut) ? "Facture réglée ou annulée : relance abandonnée." : ""; },
    apply: async (row) => {
      const { data: f } = await sb.from("v_factures").select("id,reste,statut").eq("id", row.cible_id).maybeSingle();
      if (!f || !(Number(f.reste) > 0.005)) throw new Error("Facture déjà réglée : aucune relance à envoyer.");
      setTimeout(() => ACT.factureRelance(row.cible_id), 50);
      return { detail: "Relance ouverte : à relire et à envoyer par vos soins.", lien: `factures/${row.cible_id}` };
    } },
  { id: "stock_seuil", dom: "Achats et stocks", nom: "Stock sous le seuil : alerte", mode: "notif", perm: "achats",
    desc: "Vous prévient quand un article passe sous son stock minimum. Aucune commande n'est créée.",
    quand: "Le stock d'un article passe sous son seuil minimum.", si: "Seuil minimum renseigné sur l'article.", alors: "Notification de réapprovisionnement (une par article et par mois).",
    params: {}, schema: [],
    scan: () => { if (!db.sar?.length) return []; const c = stkCompute(); const m = auDay().slice(0, 7); return db.sar.filter((a) => a.seuil_mini > 0 && c.total(a.id) < a.seuil_mini).map((a) => ({ cle: `article:${a.id}:${m}`, titre: `Stock bas : ${a.designation}`, message: `${c.total(a.id)} ${a.unite || ""} en stock, seuil ${a.seuil_mini}. Pensez à réapprovisionner.`, lien: "stocks", cible_type: "article", cible_id: a.id })); } },
  { id: "tache_retard", dom: "Chantiers", nom: "Tâche en retard : notification", mode: "notif",
    desc: "Notifie quand une tâche dépasse son échéance.", quand: "L'échéance d'une tâche est dépassée.", si: "La tâche n'est pas terminée.", alors: "Notification dans Pilot avec lien vers le planning.",
    params: {}, schema: [],
    scan: () => (db.taches || []).filter((t) => t.statut !== "Terminée" && t.echeance && t.echeance < auDay()).map((t) => ({ cle: `tache:${t.id}:${t.echeance}`, titre: `Tâche en retard : ${t.titre}`, message: `Échéance le ${D(t.echeance)}${t.assigne ? " · " + t.assigne : ""}`, lien: "planning", cible_type: "tache", cible_id: t.id })) },
  { id: "chantier_cloture", dom: "Chantiers", nom: "Chantier terminé : proposer la clôture", mode: "proposition", sensible: true,
    desc: "Propose des tâches de clôture (réception, réserves, facture finale, archivage). Le statut du chantier n'est jamais modifié automatiquement.",
    quand: "Un chantier passe au statut « Terminé ».", si: "Fin prévue récente.", alors: "Propose de créer les tâches de clôture (à valider).",
    params: { jours: 60 }, schema: [["jours", "Ne considérer que les chantiers terminés depuis … jours (date de fin)", ""]],
    scan: (p) => db.chantiers.filter((c) => c.statut === "Terminé" && c.date_fin && daysBetween(c.date_fin, auDay()) <= p.jours).map((c) => ({ cle: `chantier:${c.id}`, titre: `Clôturer le chantier ${c.nom}`, message: `${c.client_nom || ""} · tâches de clôture proposées`, lien: `chantiers/${c.id}`, cible_type: "chantier", cible_id: c.id })),
    obsolete: (row) => { const c = byId(db.chantiers, row.cible_id); return !c ? "Chantier introuvable." : c.statut !== "Terminé" ? "Le chantier n'est plus terminé." : ""; },
    apply: async (row) => {
      const c = byId(db.chantiers, row.cible_id);
      if (!c) throw new Error("Chantier introuvable.");
      const T = ["Organiser la réception des travaux (PV)", "Lever les réserves", "Préparer la facture finale", "Archiver les documents du chantier"];
      const ex = (db.taches || []).filter((t) => t.chantier_id === c.id).map((t) => t.titre);
      let n = 0;
      for (const t of T) { if (ex.includes(t)) continue; await auTache({ titre: t, chantier_id: c.id, echeance: addDays(auDay(), 14), priorite: "Normale", lien: `chantiers/${c.id}`, regle: "chantier_cloture", description: `Clôture du chantier ${c.nom}.` }); n++; }
      return { detail: `${n} tâche(s) de clôture créée(s).`, lien: "planning" };
    } },
  { id: "livraison_retard", dom: "Achats et stocks", nom: "Livraison en retard : notification", mode: "notif", perm: "ventes",
    desc: "Notifie quand un bon de livraison prévu n'est pas livré à la date prévue.", quand: "La date de livraison prévue est dépassée.", si: "Bon en préparation ou prêt.", alors: "Notification avec lien vers la livraison.",
    params: { jours: 0 }, schema: [["jours", "Tolérance (jours)", ""]],
    scan: (p) => (db.livr || []).filter((b) => ["En préparation", "Prête"].includes(b.statut) && b.date_prevue && daysBetween(b.date_prevue, auDay()) > p.jours).map((b) => ({ cle: `bl:${b.id}:${b.date_prevue}`, titre: `Livraison en retard : ${b.numero || ""}`, message: `Prévue le ${D(b.date_prevue)}`, lien: "livraisons", cible_type: "livraison", cible_id: b.id })) },
  { id: "absence_conflit", dom: "Ressources humaines", nom: "Absence et affectation en conflit : alerte", mode: "notif", perm: "rh",
    desc: "Signale une absence qui chevauche une affectation. Le planning n'est jamais modifié automatiquement ; seul le conflit est signalé.", quand: "Une absence chevauche une affectation.", si: "Absence à venir ou en cours.", alors: "Notification avec lien vers les affectations.",
    params: {}, schema: [],
    scan: () => { if (typeof afItems !== "function") return []; const it = afItems(), out = []; for (const a of it.filter((x) => x.kind === "abs" && x.to >= auDay())) for (const b of it.filter((x) => x.kind === "aff" && x.key === a.key && x.from <= a.to && x.to >= a.from)) out.push({ cle: `${a.src}:${b.src}`, titre: `Conflit : ${a.who} absent(e) et affecté(e)`, message: `${a.label || "Absence"} du ${D(a.from)} au ${D(a.to)} · affectation du ${D(b.from)}`, lien: "affectations", cible_type: "absence", cible_id: String(a.src).split(":")[1] }); return out; } },
  { id: "budget_seuil", dom: "Chantiers", nom: "Budget de chantier : seuil dépassé", mode: "notif", perm: "marges",
    desc: "Vous prévient quand les coûts et engagements d'un chantier en cours atteignent un pourcentage de son budget.",
    quand: "Les coûts engagés atteignent le seuil du budget du chantier.", si: "Chantier non terminé avec un budget renseigné.", alors: "Notification (une par chantier et par seuil).",
    params: { seuil: 80 }, schema: [["seuil", "Seuil d'alerte (% du budget)", ""]],
    scan: (p) => { const s = Math.max(1, p.seuil || 80); return db.chantiers.filter((c) => c.statut !== "Terminé").map((c) => ({ c, d: chDashData(c) })).filter((x) => x.d.budget > 0 && x.d.used >= (x.d.budget * s) / 100)
      .map(({ c, d }) => ({ cle: `chantier:${c.id}:${s}`, titre: `Budget à ${Math.round((d.used / d.budget) * 100)} % : ${c.nom}`, message: `${E(d.used)} engagés sur ${E(d.budget)} de budget (seuil ${s} %).`, lien: `chantiers/${c.id}`, cible_type: "chantier", cible_id: c.id })); } },
  { id: "chantier_statut_tache", dom: "Chantiers", nom: "Statut de chantier : créer une tâche", mode: "tache", perm: "ventes",
    desc: "Crée une tâche (une seule fois par chantier) quand un chantier est dans le statut choisi. Les chantiers déjà dans ce statut au moment de l'activation sont aussi concernés.",
    quand: "Un chantier est dans le statut choisi.", si: "Aucune tâche automatique déjà créée pour ce chantier et ce statut.", alors: "Crée la tâche avec le texte choisi, liée au chantier.",
    params: { statut: "À facturer", tache: "Préparer la facture du chantier" }, text: ["statut", "tache"],
    schema: [["statut", "Statut déclencheur (En cours, À surveiller, À facturer, Terminé)", ""], ["tache", "Texte de la tâche", ""]],
    scan: (p) => db.chantiers.filter((c) => c.statut === p.statut && p.tache).map((c) => ({ cle: `chantier:${c.id}:${p.statut}`, titre: `${p.tache} : ${c.nom}`, message: `Chantier passé en « ${p.statut} ».`, lien: `chantiers/${c.id}`, cible_type: "chantier", cible_id: c.id })),
    effect: (it) => auTache({ titre: it.titre, description: it.message, chantier_id: it.cible_id, echeance: addDays(auDay(), 7), priorite: "Normale", lien: it.lien, regle: "chantier_statut_tache" }) },
  { id: "rappel_recurrent", dom: "Chantiers", nom: "Rappel récurrent", mode: "tache",
    desc: "Crée une tâche de rappel à intervalle régulier (vérification des véhicules, assurance, entretien…). Laissez le texte vide pour ne rien créer.",
    quand: "Tous les N jours.", si: "Un texte de rappel est renseigné.", alors: "Crée une tâche à faire aujourd'hui (une par période).",
    params: { jours: 30, texte: "" }, text: ["texte"], schema: [["texte", "Texte du rappel", ""], ["jours", "Tous les … jours", ""]],
    scan: (p) => { if (!p.texte || !(p.jours > 0)) return []; const k = Math.floor(Date.parse(auDay() + "T12:00:00Z") / 864e5 / p.jours); return [{ cle: `rappel:${k}`, titre: p.texte, message: `Rappel tous les ${p.jours} jours.`, lien: "planning", cible_type: "rappel", cible_id: null }]; },
    effect: (it) => auTache({ titre: it.titre, description: it.message, echeance: auDay(), priorite: "Normale", lien: it.lien, regle: "rappel_recurrent" }) },
];
const auDef = (id) => AU_RULES.find((r) => r.id === id);

/* ---------- Configuration (par entreprise : table prefs) ---------- */
const auCfg = () => { const c = prefGet(AU_PREF, null) || {}; return { global: c.global !== false, regles: { ...(c.regles || {}) } }; };
function auRule(id) { const d = auDef(id), r = auCfg().regles[id] || {}; return { actif: !!r.actif, params: { ...d.params, ...(r.params || {}) }, par: r.par || "", at: r.at || "", dernier: r.dernier || null }; }
async function auSave(c) { await prefSet(AU_PREF, c); }
async function auSetRule(id, patch) { const c = auCfg(); c.regles[id] = { ...(c.regles[id] || {}), ...patch, par: email, at: new Date().toISOString() }; await auSave(c); }

/* ---------- Journal ---------- */
async function auV26() {
  if (AU.ok !== null) return AU.ok;
  try { const r = await sb.from("auto_journal").select("id").limit(1); AU.ok = !r.error; } catch (e) { AU.ok = false; }
  db.v26 = AU.ok;
  return AU.ok;
}
async function auLoad() {
  if (!(await auV26())) { AU.j = []; return; }
  const r = await sb.from("auto_journal").select("*").order("created_at", { ascending: false }).limit(600);
  AU.j = r.error ? [] : r.data || [];
}
const auSeen = (regle, cle) => AU.j.some((x) => x.regle === regle && x.cle === cle);
async function auClaim(regle, it, statut, detail = "") {
  if (auSeen(regle, it.cle)) return null;
  const row = { user_id: uid, regle, cle: it.cle, statut, titre: it.titre || "", detail: detail || it.message || "", lien: it.lien || null, cible_type: it.cible_type || null, cible_id: it.cible_id ? String(it.cible_id) : null, donnees: it.data || {}, par: "automatique", tentatives: 0 };
  const r = await sb.from("auto_journal").insert(row).select("*").single();
  if (r.error) { if (String(r.error.code) === "23505") { AU.j.push({ regle, cle: it.cle }); return null; } throw new Error(r.error.message); }
  AU.j.unshift(r.data);
  return r.data;
}
async function auUpd(row, patch) {
  const p = { ...patch, updated_at: new Date().toISOString() };
  const r = await sb.from("auto_journal").update(p).eq("id", row.id).select("*").single();
  if (r.error) throw new Error(r.error.message);
  Object.assign(row, r.data);
  return row;
}

/* ---------- Effets ---------- */
async function auNotif(titre, message, lien) {
  const r = await sb.from("notifications").insert({ user_id: uid, type: "auto", titre, message: message || null, lien: lien || null });
  if (r.error) throw new Error(r.error.message);
}
async function auTache(t) {
  const row = { titre: t.titre, chantier_id: t.chantier_id || null, priorite: t.priorite || "Normale", statut: "À faire", echeance: t.echeance || null, description: t.description || null };
  if (db.v26) { row.lien = t.lien || null; row.auto_regle = t.regle || null; }
  const r = await sb.from("taches").insert(row);
  if (r.error) throw new Error(r.error.message);
}

/* ---------- Moteur ---------- */
async function auExec(r, p, dry) {
  let items = [];
  try { items = r.scan(p) || []; } catch (e) {
    if (dry) throw e;
    const cle = `erreur:${auDay()}`;
    const row = await auClaim(r.id, { cle, titre: `Erreur d'analyse : ${r.nom}` }, "echec").catch(() => null);
    if (row) await auUpd(row, { erreur: e.message || String(e), tentatives: 1 });
    return { n: 0, err: 1 };
  }
  items = items.filter((it) => !auSeen(r.id, it.cle));
  if (dry) return { items };
  let n = 0, err = 0;
  for (const it of items) {
    try {
      if (it.incomplet) { await auClaim(r.id, it, "ignoree", it.incomplet); continue; }
      if (r.mode === "proposition") {
        const row = await auClaim(r.id, it, "attente");
        if (row) { n++; await auNotif(`À valider : ${it.titre}`, it.message, "automatisations").catch((e) => auUpd(row, { erreur: "Notification non créée : " + e.message })); }
      } else {
        const row = await auClaim(r.id, it, "encours");
        if (!row) continue;
        try {
          if (r.mode === "notif") await auNotif(it.titre, it.message, it.lien); else await r.effect(it);
          await auUpd(row, { statut: "succes", detail: it.message || "" }); n++;
        } catch (e) { await auUpd(row, { statut: "echec", erreur: e.message || String(e), tentatives: 1 }); err++; }
      }
    } catch (e) { err++; console.warn("auto", r.id, e); }
  }
  return { n, err };
}
// propositions devenues sans objet (facture réglée, devis déjà lié…) : abandonnées sans action
async function auSweep() {
  for (const row of AU.j.filter((x) => x.statut === "attente")) {
    const d = auDef(row.regle); if (!d?.obsolete) continue;
    const why = d.obsolete(row);
    if (why) { try { await auUpd(row, { statut: "ignoree", detail: why }); } catch (e) { console.warn(e); } }
  }
}
// reprises contrôlées : 3 tentatives maximum, espacées de 10 minutes
async function auRetries() {
  for (const row of AU.j.filter((x) => x.statut === "echec" && (x.tentatives || 0) < 3 && Date.now() - new Date(x.updated_at || x.created_at) > 600000)) {
    const d = auDef(row.regle); if (!d || !d.effect && d.mode !== "notif" || d.mode === "proposition" || !auPerm(d)) continue;
    try { await auUpd(row, { statut: "encours", tentatives: (row.tentatives || 0) + 1 }); if (d.mode === "notif") await auNotif(row.titre, row.detail, row.lien); else await d.effect({ cle: row.cle, titre: row.titre, message: row.detail, lien: row.lien, cible_id: row.cible_id, data: row.donnees }); await auUpd(row, { statut: "succes", erreur: null }); }
    catch (e) { await auUpd(row, { statut: "echec", erreur: e.message || String(e) }).catch(() => {}); }
  }
}
async function autoRun(o = {}) {
  if (!sb || !uid || ro || AU.busy) return { skipped: true };
  if (!o.force && Date.now() - AU.last < 120000) return { skipped: true };
  AU.busy = true; AU.last = Date.now();
  const sum = { n: 0, err: 0 };
  try {
    if (!(await auV26())) return sum;
    const cfg = auCfg();
    if (!cfg.global) return sum; // arrêt d'urgence
    await auLoad();
    let dirty = false;
    for (const r of AU_RULES) {
      const st = auRule(r.id);
      if (!st.actif || !auPerm(r)) continue; // droits revérifiés à chaque exécution
      const res = await auExec(r, st.params);
      sum.n += res.n || 0; sum.err += res.err || 0;
      const prev = st.dernier;
      if (res.n || res.err || !prev || Date.now() - new Date(prev.at) > 3600000) { cfg.regles[r.id] = { ...(cfg.regles[r.id] || {}), dernier: { at: new Date().toISOString(), res: res.err ? "echec" : "succes", n: res.n || 0 } }; dirty = true; }
    }
    await auSweep(); await auRetries();
    if (dirty) await auSave(cfg).catch((e) => console.warn(e));
  } catch (e) { console.warn("automatisations", e); sum.err++; }
  finally { AU.busy = false; }
  return sum;
}
function autoStart() {
  if (AU.timer) return;
  autoRun();
  AU.timer = setInterval(() => { if (!document.hidden) autoRun(); }, 300000);
}

/* ---------- Validation humaine ---------- */
async function auValider(id) {
  const row = AU.j.find((x) => x.id === id), d = row && auDef(row.regle);
  if (!row || !d) return;
  if (!guard()) return;
  if (!auPerm(d) || (typeof permWriteBlocked === "function" && permWriteBlocked())) return toast("Votre profil n'a pas le droit de valider cette action.", "dn");
  const why = d.obsolete ? d.obsolete(row) : "";
  if (why) { await auUpd(row, { statut: "ignoree", detail: why }); toast(why, "dn"); return render(true); }
  // réservation : une seule validation possible, même depuis deux onglets
  const c = await sb.from("auto_journal").update({ statut: "encours", par: email, updated_at: new Date().toISOString() }).eq("id", id).eq("statut", "attente").select("*");
  if (c.error || !c.data?.length) { toast("Cette proposition a déjà été traitée.", "dn"); await auLoad(); return render(true); }
  Object.assign(row, c.data[0]);
  try {
    const out = await d.apply(row);
    await auUpd(row, { statut: "succes", detail: out?.detail || "", lien: out?.lien || row.lien, erreur: null, par: email });
    toast(out?.detail || "Action effectuée.", "ok");
    await refresh();
  } catch (e) { await auUpd(row, { statut: "echec", erreur: e.message || String(e), par: email }); toast(friendly(e), "dn"); await auLoad(); render(true); }
}
async function auIgnorer(id) {
  const row = AU.j.find((x) => x.id === id); if (!row || !guard()) return;
  await auUpd(row, { statut: "ignoree", detail: "Ignorée par " + email, par: email });
  render(true);
}
async function auReessayer(id) {
  const row = AU.j.find((x) => x.id === id), d = row && auDef(row.regle); if (!d || !guard()) return;
  if (d.mode === "proposition") { await auUpd(row, { statut: "attente", erreur: null }); return render(true); }
  if (!auPerm(d)) return toast("Droits insuffisants pour cette règle.", "dn");
  try {
    await auUpd(row, { statut: "encours", tentatives: (row.tentatives || 0) + 1 });
    if (d.mode === "notif") await auNotif(row.titre, row.detail, row.lien); else await d.effect({ cle: row.cle, titre: row.titre, message: row.detail, lien: row.lien, cible_id: row.cible_id, data: row.donnees });
    await auUpd(row, { statut: "succes", erreur: null });
    toast("Réessai réussi.", "ok");
  } catch (e) { await auUpd(row, { statut: "echec", erreur: e.message || String(e) }); toast("Le réessai a échoué : " + friendly(e), "dn"); }
  render(true);
}

/* ---------- Interface ---------- */
const AU_ST = { attente: ["À valider", "wn"], succes: ["Réussie", "ok"], echec: ["Échec", "dn"], ignoree: ["Ignorée", "n"], encours: ["En cours", "ac"] };
const auChip = (s) => `<span class="chip ${(AU_ST[s] || ["", "n"])[1]}">${(AU_ST[s] || [s])[0]}</span>`;
const auAgo = (iso) => (iso ? ago(iso) : "jamais");
function auRuleCard(r) {
  const st = auRule(r.id), last = (st.dernier || null), lj = AU.j.find((x) => x.regle === r.id);
  const lastTxt = last ? `${auAgo(last.at)} · ${last.res === "echec" ? "échec" : last.n ? last.n + " élément(s) traité(s)" : "rien à faire"}` : "jamais";
  return `<article class="au-r${st.actif ? " on" : ""}" data-au="${r.id}">
    <div class="au-h"><div><h3>${esc(r.nom)}</h3><p>${esc(r.desc)}</p></div>
      <button type="button" class="au-sw" role="switch" aria-checked="${st.actif}" data-act="auToggle" data-id="${r.id}" aria-label="Activer ${esc(r.nom)}"><i></i></button></div>
    <dl class="au-q"><dt>Quand</dt><dd>${esc(r.quand)}</dd><dt>Si</dt><dd>${esc(r.si)}</dd><dt>Alors</dt><dd>${esc(r.alors)}</dd></dl>
    <div class="au-f"><span class="chip n">${esc(r.dom)}</span>${r.sensible ? `<span class="chip wn">Validation humaine requise</span>` : `<span class="chip ok">${r.mode === "tache" ? "Crée une tâche" : "Notification"}</span>`}
      <span class="mut">Dernière exécution : ${lastTxt}${st.at ? ` · réglée par ${esc(st.par || "?")}` : ""}${lj && lj.statut === "echec" ? ` · <b class="dn">dernier résultat : échec</b>` : ""}</span>
      <span class="au-b">${r.schema.length ? btn("Conditions", "auCfg", r.id, "", "o sm") : ""}${btn("Tester", "auTest", r.id, "", "o sm")}</span></div></article>`;
}
V.automatisations = async () => {
  if (!(await auV26())) return page("Automatisations", "Faire communiquer vos modules sans ressaisie.", "", card("", `<div class="empty" style="padding:24px"><h2>Une mise à jour de la base est nécessaire</h2><p class="mut">Exécutez le fichier <b>migration_v26.sql</b> dans Supabase (SQL Editor), puis rechargez Pilot.</p></div>`));
  await auLoad();
  const cfg = auCfg(), tab = ST.tab.automatisations || "regles";
  const pend = AU.j.filter((x) => x.statut === "attente"), fails = AU.j.filter((x) => x.statut === "echec");
  const T = tabs("automatisations", [["regles", "Règles"], ["valider", `À valider${pend.length ? ` (${pend.length})` : ""}`], ["histo", "Historique"], ["diag", `Diagnostic${fails.length ? ` (${fails.length})` : ""}`]], tab);
  const act = `${btn("Exécuter maintenant", "auRun", "", "", "o")}${btn(cfg.global ? "Arrêt d'urgence" : "Réactiver le moteur", "auKill", "", "", cfg.global ? "o w" : "")}`;
  const banner = cfg.global ? "" : `<div class="al lv-dn" style="margin-bottom:14px"><span class="ai">${svg(ic.bell)}</span><div><b>Moteur arrêté</b><span>Aucune règle ne s'exécute tant que vous ne l'avez pas réactivé. Les validations manuelles restent possibles.</span></div></div>`;
  let body = "";
  if (tab === "regles") {
    const doms = [...new Set(AU_RULES.map((r) => r.dom))];
    const rs = AU_RULES.filter((r) => (!AU.dom || r.dom === AU.dom) && (!AU.st || (AU.st === "on") === auRule(r.id).actif));
    body = `<div class="au-flt"><span class="chips">${[["", "Tous les domaines"], ...doms.map((d) => [d, d])].map(([k, l]) => `<button type="button" class="chip-b${AU.dom === k ? " on" : ""}" data-act="auFilter" data-id="dom" data-arg="${esc(k)}">${esc(l)}</button>`).join("")}</span>
      <span class="chips">${[["", "Toutes"], ["on", "Activées"], ["off", "Désactivées"]].map(([k, l]) => `<button type="button" class="chip-b${AU.st === k ? " on" : ""}" data-act="auFilter" data-id="st" data-arg="${k}">${l}</button>`).join("")}</span>
      ${btn("Activer les règles sans validation", "auEnableSafe", "", "", "o sm")}</div>
      <p class="mut" style="margin:0 0 12px">Les règles sont désactivées par défaut. Elles s'exécutent quand Pilot est ouvert (au chargement puis toutes les 5 minutes) et chaque action est tracée dans l'historique.</p>
      <div class="au-list">${rs.map(auRuleCard).join("") || `<p class="emp">Aucune règle pour ce filtre.</p>`}</div>`;
  } else if (tab === "valider") {
    body = card("Propositions en attente de validation", pend.length ? `<div class="au-p">${pend.map((x) => { const d = auDef(x.regle) || {}; return `<div class="au-pr"><div><b>${esc(x.titre)}</b><small>${esc(x.detail || "")} · ${esc(d.nom || x.regle)} · ${auAgo(x.created_at)}</small></div><span class="au-b">${x.lien ? `<button class="btn o sm" data-go="${esc(x.lien)}">Voir la fiche</button>` : ""}${btn(x.regle === "facture_relance" ? "Ouvrir la relance" : x.regle === "chantier_cloture" ? "Créer les tâches" : "Valider", "auValider", x.id, "", "sm")}${btn("Ignorer", "auIgnorer", x.id, "", "o sm")}</span></div>`; }).join("")}</div>` : `<p class="emp">Rien à valider pour le moment.</p>`);
  } else if (tab === "histo") {
    const f = AU.jf;
    const rows = AU.j.filter((x) => !f || x.statut === f).slice(0, 200).map((x) => ({ go: x.lien || "", t: `${x.titre} ${x.regle}`, c: [auAgo(x.created_at), esc((auDef(x.regle) || {}).nom || x.regle), `<strong>${esc(x.titre)}</strong>${x.detail ? `<small>${esc(x.detail)}</small>` : ""}`, auChip(x.statut), esc(x.par || "")] }));
    body = `<div class="au-flt"><span class="chips">${[["", "Tous"], ["succes", "Réussies"], ["attente", "À valider"], ["echec", "Échecs"], ["ignoree", "Ignorées"]].map(([k, l]) => `<button type="button" class="chip-b${AU.jf === k ? " on" : ""}" data-act="auFilter" data-id="jf" data-arg="${k}">${l}</button>`).join("")}</span></div>` + card("Journal des automatisations", tbl(["Quand", "Règle", "Détail", "Résultat", "Par"], rows, "Aucune exécution pour le moment."));
  } else {
    const rows = fails.map((x) => ({ t: x.titre, c: [auAgo(x.updated_at || x.created_at), esc((auDef(x.regle) || {}).nom || x.regle), `<strong>${esc(x.titre)}</strong><small class="dn">${esc(x.erreur || "Erreur inconnue")}</small>`, `${x.tentatives || 0} / 3`, btn("Réessayer", "auRetry", x.id, "", "o sm")] }));
    body = card("Erreurs à diagnostiquer", tbl(["Quand", "Règle", "Erreur", "Tentatives", ""], rows, "Aucune erreur : toutes les exécutions se sont bien passées."));
  }
  return page("Automatisations", "Faire communiquer vos modules sans ressaisie, avec validation humaine pour les actions sensibles.", act, banner + T + body);
};
const automationActions = {
  auRun: async () => { const t = toast("Exécution des règles activées…"); const r = await autoRun({ force: true }); toast(r.skipped ? "Déjà en cours." : `${r.n} élément(s) traité(s)${r.err ? `, ${r.err} erreur(s)` : ""}.`, r.err ? "dn" : "ok"); render(true); },
  auKill: async () => { const c = auCfg(); if (c.global && !confirm("Arrêter toutes les automatisations ?")) return; c.global = !c.global; await auSave(c); toast(c.global ? "Moteur réactivé." : "Moteur arrêté.", c.global ? "ok" : "dn"); render(true); },
  auToggle: async (id) => { if (!guard()) return; const d = auDef(id), st = auRule(id); await auSetRule(id, { actif: !st.actif, params: st.params }); toast(`« ${d.nom} » ${!st.actif ? "activée" : "désactivée"}.`, "ok"); if (!st.actif) autoRun({ force: true }).then(() => render(true)); else render(true); },
  auEnableSafe: async () => { if (!guard()) return; for (const r of AU_RULES.filter((x) => !x.sensible)) await auSetRule(r.id, { actif: true, params: auRule(r.id).params }); toast("Règles sans validation activées.", "ok"); render(true); },
  auFilter: (id, arg) => { AU[id] = arg; render(true); },
  auValider: (id) => auValider(id), auIgnorer: (id) => auIgnorer(id), auRetry: (id) => auReessayer(id),
  auCfg: (id) => {
    const r = auDef(id), st = auRule(id);
    modal(`Conditions : ${esc(r.nom)}`, `<div class="frm">${r.schema.map(([k, l, h]) => fld({ k, l, v: String(st.params[k]), hint: h || "", cls: "full" })).join("")}</div>`, { onSubmit: async (v, api) => {
      const params = {}; for (const [k] of r.schema) params[k] = (r.text || []).includes(k) ? String(v[k] ?? "").trim().slice(0, 120) : Math.max(0, Math.round(auNum(v[k], r.params[k])));
      if (id === "facture_relance" && !(params.n1 <= params.n2 && params.n2 <= params.n3)) throw new Error("Les délais doivent être croissants : niveau 1 ≤ niveau 2 ≤ niveau 3.");
      await auSetRule(id, { actif: st.actif, params }); api.close(); toast("Conditions enregistrées.", "ok"); render(true);
    } });
  },
  auTest: async (id) => {
    const r = auDef(id), st = auRule(id); await auLoad();
    let items = [], err = "";
    try { items = (await auExec(r, st.params, true)).items; } catch (e) { err = e.message; }
    modal(`Test : ${esc(r.nom)}`, err ? `<p class="er" style="display:block">${esc(err)}</p>` : `<p class="mut" style="margin:0 0 10px">Simulation : <b>aucune action réelle</b> n'est exécutée. ${items.length ? `${items.length} élément(s) seraient traités à la prochaine exécution :` : "Rien à traiter pour le moment."}</p>${items.length ? `<ul class="au-t">${items.slice(0, 30).map((it) => `<li><b>${esc(it.titre)}</b><small>${esc(it.incomplet || it.message || "")}</small></li>`).join("")}</ul>` : ""}`, { submit: false, cancel: "Fermer" });
  },
};

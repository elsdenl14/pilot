/* Cœur de l'application : Supabase, données, routage, composants d'interface, notifications */

/* ===================== Supabase ===================== */
const CFG = window.PILOT_CONFIG || {};
const configured = CFG.url && CFG.anonKey && !/VOTRE/.test(CFG.url + CFG.anonKey);
const sb = configured && window.supabase ? window.supabase.createClient(CFG.url, CFG.anonKey) : null;
const q = async (p) => {
  const r = await p;
  if (r.error) throw r.error;
  return r.data;
};
// Lecture de TOUTES les lignes : l'API renvoie 1000 lignes au maximum par requête, on lit donc par pages.
// `build` renvoie la requête (ex. () => sb.from("v_devis").select("*").order("created_at")) ; on ajoute "id" pour un ordre stable.
const PAGE = 1000;
async function qAll(build, maxPages = 100) {
  let all = [];
  for (let i = 0; i < maxPages; i++) {
    const rows = await q(build().order("id", { ascending: true }).range(i * PAGE, (i + 1) * PAGE - 1));
    all = all.concat(rows || []);
    if (!rows || rows.length < PAGE) return all;
  }
  console.warn("qAll : limite de pages atteinte", maxPages * PAGE);
  return all;
}
// true si la fonction SQL n'existe pas encore (migration non lancée)
const rpcAbsente = (e) => !!e && (e.code === "PGRST202" || e.code === "42883" || /could not find the function|does not exist/i.test(e.message || ""));
const friendly = (e) => {
  const m = (e && e.message) || String(e);
  if (e && e.code === "23503") return "Action impossible : cet élément est encore utilisé (devis, factures, paiements…).";
  if (e && e.code === "23505") return "Ce numéro existe déjà.";
  return m;
};

let uid = null, // utilisateur connecté
  ownerId = null, // propriétaire des données (= uid, sauf accès comptable)
  email = "",
  ro = false; // lecture seule (accès comptable)

const emptyDb = () => ({
  clients: [], chantiers: [], devis: [], factures: [], paiements: [], depenses: [],
  notifs: [], partages: [], docsCompta: [], acces: [], echeances: [], ent: {},
  fournisseurs: [], budgets: [], achats: [], v5: false,
  documents: [], comptes: [], bankTx: [], v6: false, bkSug: null,
  efact: [], sigs: [], connexions: [], cx: {}, nbOuvrages: 0, v7: false,
  fd: {}, v8: false,
  rg: { ribs: [], cribs: [], cheques: [], remises: [], credits: [], suivi: [], liens: [] }, v9: false,
  cf: { journal: [], clotures: [] }, ml: { modeles: [], gmail: null, mails: [] }, nt: [], pv: { list: [], reserves: [] }, v10: false, v11: false, v12: false, v12err: "", v13: false, v14: false, v28: false, v29: false, portails: [], cp: { trans: [], trait: [], dem: [], msg: [], val: [] }, v14err: "", mimp: [], axes: [], axv: [], pfs: [], mrev: [], ivals: [], aides: [], atts: [], dech: [], dgds: [], avn: {}, taches: [], evts: [], phases: [], sts: [], stm: [], mat: [], matA: [], matE: [], tps: [], obj: [], chg: [], cat: [], catPrix: [], bcs: [], bcl: [], bcr: [], lots: [], urs: [],
});
let db = emptyDb();

const nz = (o, keys) => keys.forEach((k) => { if (k in o) o[k] = Number(o[k]); });

async function load() {
  const [cl, ch, dv, fa, pa, de, no, pt, dc, ac, en] = await Promise.all([
    qAll(() => sb.from("v_clients_stats").select("*").order("nom")),
    qAll(() => sb.from("v_chantiers").select("*").order("created_at", { ascending: false })),
    qAll(() => sb.from("v_devis").select("*").order("created_at", { ascending: false })),
    qAll(() => sb.from("v_factures").select("*").order("created_at", { ascending: false })),
    qAll(() => sb.from("v_paiements").select("*").order("date_paiement", { ascending: false })),
    qAll(() => sb.from("v_depenses").select("*").order("date_depense", { ascending: false })),
    q(sb.from("notifications").select("*").order("created_at", { ascending: false }).limit(60)),
    q(sb.from("partages").select("token,type,doc_id,vu_at,accepte_at,accepte_par,refuse_at,created_at").order("created_at", { ascending: false })),
    qAll(() => sb.from("documents_compta").select("*").order("created_at", { ascending: false })),
    q(sb.from("acces_comptable").select("*").order("created_at")),
    q(sb.from("entreprise").select("*").eq("user_id", ownerId || uid).maybeSingle()),
  ]);
  cl.forEach((c) => nz(c, ["nb_chantiers", "ca", "a_encaisser"]));
  ch.forEach((c) => nz(c, ["montant_marche"]));
  dv.forEach((d) => nz(d, ["montant_ht", "montant_tva", "montant_ttc"]));
  fa.forEach((f) => nz(f, ["montant_ht", "montant_tva", "montant_ttc", "paye", "reste"]));
  pa.forEach((p) => nz(p, ["montant"]));
  de.forEach((d) => nz(d, ["montant_ht", "montant_tva", "montant_ttc"]));
  db.clients = cl; db.chantiers = ch; db.devis = dv; db.factures = fa; db.paiements = pa; db.depenses = de;
  db.notifs = no; db.partages = pt; db.docsCompta = dc; db.acces = ac;
  db.ent = en || { nom: "", pdf_reglages: {}, tva_regime: "encaissements", tresorerie_initiale: 0, delai_paiement_jours: 30 };
  db.ent.tresorerie_initiale = Number(db.ent.tresorerie_initiale || 0);
  db.ent.pdf_reglages ||= {};
  // Les blocs facultatifs sont indépendants : ils sont chargés en parallèle (au lieu d'une file d'attente de 20 requêtes les unes après les autres)
  const tasks = [];
  tasks.push((async () => {
  try {
    db.echeances = await q(sb.from("facture_echeances").select("*").order("position"));
    db.echeances.forEach((e) => nz(e, ["montant"]));
  } catch (e) { db.echeances = []; }
  })());
  tasks.push((async () => {
  // v5 : fournisseurs, budgets par chantier, achats (facultatif tant que migration_v5.sql n'est pas lancée)
  try {
    const [fo, bu, ac5] = await Promise.all([
      q(sb.from("fournisseurs").select("*").order("nom")),
      q(sb.from("chantier_budgets").select("*")),
      q(sb.from("achats_fournisseurs").select("*").order("date_doc", { ascending: false })),
    ]);
    fo.forEach((f) => nz(f, ["delai_paiement_jours"]));
    bu.forEach((b) => nz(b, ["materiaux", "main_oeuvre", "sous_traitance"]));
    ac5.forEach((a) => nz(a, ["montant_ht", "montant_tva"]));
    db.fournisseurs = fo; db.budgets = bu; db.achats = ac5; db.v5 = true; db.v5err = "";
  } catch (e) { db.fournisseurs = []; db.budgets = []; db.achats = []; db.v5 = false; db.v5err = e?.message || String(e); }
  })());
  tasks.push((async () => {
  // v6 : documents déposés, comptes et opérations bancaires (facultatif tant que migration_v6.sql n'est pas lancée)
  db.bkSug = null;
  try {
    const [dcs, cps] = await Promise.all([
      q(sb.from("documents").select("*").order("created_at", { ascending: false })),
      q(sb.from("banque_comptes").select("*").order("created_at")),
    ]);
    const tx = [];
    for (let i = 0; i < 25; i++) {
      const p = await q(sb.from("banque_transactions").select("*").order("date_op", { ascending: false }).order("id").range(i * 1000, i * 1000 + 999));
      tx.push(...p);
      if (p.length < 1000) break;
    }
    dcs.forEach((d) => nz(d, ["taille"]));
    cps.forEach((c) => nz(c, ["solde_initial"]));
    tx.forEach((t) => nz(t, ["montant"]));
    db.documents = dcs; db.comptes = cps; db.bankTx = tx; db.v6 = true; db.v6err = "";
  } catch (e) { db.documents = []; db.comptes = []; db.bankTx = []; db.v6 = false; db.v6err = e?.message || String(e); }
  })());
  tasks.push((async () => {
  // v7 : bibliothèque d'ouvrages, signatures, factures électroniques, connexions bancaires (facultatif tant que migration_v7.sql n'est pas lancée)
  try {
    const [fe, sg, bc, cxr, oc] = await Promise.all([
      q(sb.from("factures_electroniques").select("*").order("created_at", { ascending: false })),
      q(sb.from("signatures").select("id,partage_token,devis_id,nom,hash_pdf,signed_at,chemin_pdf,user_agent").order("signed_at", { ascending: false })),
      q(sb.from("banque_connexions").select("*").order("created_at")),
      q(sb.from("clients").select("id,siret,tva_intracom")),
      sb.from("ouvrages").select("id", { count: "exact", head: true }),
    ]);
    if (oc.error) throw oc.error;
    db.efact = fe; db.sigs = sg; db.connexions = bc;
    db.cx = Object.fromEntries(cxr.map((c) => [c.id, c]));
    db.nbOuvrages = oc.count || 0; db.v7 = true; db.v7err = "";
  } catch (e) { db.efact = []; db.sigs = []; db.connexions = []; db.cx = {}; db.nbOuvrages = 0; db.v7 = false; db.v7err = e?.message || String(e); }
  })());
  // v8 : facturation BTP (acomptes, situations, avoirs…), facultatif tant que migration_v8.sql n'est pas lancée
  tasks.push((async () => { try { await loadV8(); db.v8 = true; db.v8err = ""; } catch (e) { db.fd = {}; db.v8 = false; db.v8err = e?.message || String(e); } })());
  // v9 : règlements clients (RIB, chèques, crédits, relances), facultatif tant que migration_v9.sql n'est pas lancée
  tasks.push((async () => { try { if (typeof loadV11 === "function") await loadV11(); } catch (e) { db.v11 = false; console.warn(e); } })());
  tasks.push((async () => { try { if (typeof loadV12 === "function") await loadV12(); } catch (e) { db.v12 = false; console.warn(e); } })());
  tasks.push((async () => { try { if (typeof loadV13 === "function") await loadV13(); } catch (e) { db.v13 = false; console.warn(e); } })());
  tasks.push((async () => { try { if (typeof loadV14 === "function") await loadV14(); } catch (e) { db.v14 = false; db.v14err = e?.message || String(e); console.warn(e); } })());
  tasks.push((async () => { try { if (typeof loadV15 === "function") await loadV15(); } catch (e) { db.v15 = false; db.v15err = e?.message || String(e); console.warn(e); } })());
  tasks.push((async () => { try { if (typeof loadV16 === "function") await loadV16(); } catch (e) { db.v16 = false; db.v16err = e?.message || String(e); console.warn(e); } })());
  tasks.push((async () => { try { if (typeof loadV18 === "function") await loadV18(); } catch (e) { db.v18 = false; console.warn(e); } })());
  tasks.push((async () => { try { if (typeof loadV17 === "function") await loadV17(); } catch (e) { db.v17 = false; db.v17err = e?.message || String(e); console.warn(e); } })());
  tasks.push((async () => { try { if (typeof loadV10 === "function") await loadV10(); } catch (e) { db.v10 = false; console.warn(e); } })());
  tasks.push((async () => { try { if (typeof loadV21 === "function") await loadV21(); } catch (e) { db.v21 = false; db.v21err = e?.message || String(e); console.warn(e); } })());
  tasks.push((async () => { try { if (typeof loadV29 === "function") await loadV29(); } catch (e) { db.v29 = false; console.warn(e); } })());
  tasks.push((async () => { try { if (typeof loadV28 === "function") await loadV28(); } catch (e) { db.v28 = false; console.warn(e); } })());
  tasks.push((async () => { try { if (typeof loadV23 === "function") await loadV23(); } catch (e) { db.v23 = false; db.v23err = e?.message || String(e); console.warn(e); } })());
  tasks.push((async () => { try { await loadV9(); db.v9 = true; db.v9err = ""; } catch (e) { db.rg = rgEmpty(); db.v9 = false; db.v9err = e?.message || String(e); } })());
  await Promise.all(tasks);
  (db.budgets || []).forEach((b) => nz(b, ["heures_prevues"])); // loadV17 peut s'exécuter avant la fin du bloc v5
}
const setupV7 = (what = "cette fonction") =>
  `<p class="emp" style="padding:18px;margin:0;color:var(--mut)">Pour activer ${what}, exécutez <b>migration_v7.sql</b> dans Supabase (SQL Editor), puis rechargez la page.${db.v7err ? `<br><br>Erreur renvoyée par Supabase : <code>${esc(db.v7err)}</code>` : ""}</p>`;

/* ===================== Accès rapides aux données ===================== */
const byId = (arr, id) => arr.find((x) => x.id === id);
const clientOf = (id) => byId(db.clients, id);
const emises = () => db.factures.filter((f) => f.statut !== "Brouillon" && f.statut !== "Annulée");
const ouvertes = () => db.factures.filter((f) => (f.statut === "Envoyée" || f.statut === "Partiellement payée") && f.reste > 0.005);
const enRetard = () => ouvertes().filter((f) => f.statut_affiche === "En retard");
const devisFacture = (id) => db.factures.find((f) => f.devis_id === id && f.statut !== "Annulée");
const aFacturer = () => db.devis.filter((d) => d.statut === "Accepté" && (typeof fxResteDevis === "function" && db.v8 ? fxResteDevis(d) > 1 : !devisFacture(d.id)));
const depensesAPayer = () => db.depenses.filter((d) => d.statut === "À payer");
const partageOf = (id) => db.partages.find((p) => p.doc_id === id);
const encaisseTotal = () => sum(db.paiements, (p) => p.montant);
const decaisseTotal = () => sum(db.depenses.filter((d) => d.statut === "Payée"), (d) => d.montant_ttc);
const tresorerie = () => db.ent.tresorerie_initiale + encaisseTotal() - decaisseTotal() + (typeof rgCashAdj === "function" ? rgCashAdj() : 0);

/* ===================== Icônes ===================== */
const ic = {
  mails: "M3 6h18v12H3z M3 7l9 6 9-6",
  notes: "M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h4",
  pv: "M6 3h9l4 4v14H6z M9 15l2 2 4-4",
  home: "M3 11l9-7 9 7 M5 10v10h14V10 M10 20v-6h4v6",
  chantiers: "M3 8h18v12H3z M8 8V4h8v4 M3 13h18",
  clients: "M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7z M2.5 20c0-3.5 3-6 6.5-6s6.5 2.5 6.5 6 M16 4.5a3.5 3.5 0 010 6.5 M18 14.5c2 .8 3.5 2.6 3.5 5.5",
  devis: "M6 3h9l4 4v14H6z M9 13h7 M9 17h7",
  factures: "M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z M9 8h6 M9 12h6",
  paiements: "M3 6h18v12H3z M3 10h18 M7 15h3",
  compta: "M5 3h14v18H5z M8 7h8 M8 11h3 M13 11h3 M8 15h3 M13 15h3",
  fournisseurs: "M3 7l9-4 9 4v13H3z M9 20v-6h6v6",
  planning: "M4 5h16v15H4z M4 10h16 M9 3v4 M15 3v4",
  temps: "M12 21a9 9 0 100-18 9 9 0 000 18z M12 7v5l3 2",
  soustraitants: "M16 11a3 3 0 100-6 3 3 0 000 6z M8 12a3 3 0 100-6 3 3 0 000 6z M2 20c0-3 3-5 6-5s6 2 6 5 M14 15c3 0 8 1 8 5",
  materiel: "M14 6l4 4-9 9H5v-4z M13 7l4 4",
  rentabilite: "M4 19V9 M10 19V5 M16 19v-7 M22 19H2",
  objectifs: "M12 21a9 9 0 100-18 9 9 0 000 18z M12 16a4 4 0 100-8 4 4 0 000 8z M12 12h.01",
  tresorerie: "M3 17l6-6 4 4 8-8 M15 7h6v6",
  marches: "M4 4h16v16H4z M4 9h16 M9 9v11 M13 13h4 M13 16h4",
  achats: "M3 4h2l2.5 11h10L20 7H6 M9 20a1 1 0 100-2 1 1 0 000 2z M17 20a1 1 0 100-2 1 1 0 000 2z",
  analyses: "M4 20v-9 M10 20V4 M16 20v-7 M22 20H2",
  params: "M4 7h10 M18 7h2 M4 17h2 M10 17h10 M14 5v4 M6 15v4",
  bell: "M6 16v-5a6 6 0 0112 0v5l2 2H4z M10 21h4",
  moon: "M20 14A8 8 0 1110 4a6.5 6.5 0 0010 10z",
  out: "M9 4H5v16h4 M16 8l4 4-4 4 M20 12H9",
  ar: "M5 12h14 M13 6l6 6-6 6",
  plus: "M12 5v14 M5 12h14",
  x: "M6 6l12 12 M18 6L6 18",
  file: "M6 3h9l4 4v14H6z",
  efacture: "M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h4 M15 15l2 2 3-3",
  ouvrages: "M4 5h6v14H4z M14 5h6v14h-6z M6 9h2 M16 9h2",
  documents: "M3 6a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z",
  equipes: "M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7z M2.5 20c0-3.5 3-6 6.5-6s6.5 2.5 6.5 6 M17 8h4 M19 6v4",
  pointages: "M12 21a9 9 0 100-18 9 9 0 000 18z M12 7v5l3 2 M8 3L5 5 M16 3l3 2",
  affectations: "M4 5h16v15H4z M4 10h16 M8 14h4 M14 14h2 M8 17h2",
  rapports: "M6 3h9l4 4v14H6z M9 12h7 M9 16h5 M9 8h3",
  stocks: "M3 8l9-5 9 5v8l-9 5-9-5z M3 8l9 5 9-5 M12 13v8",
  dispo: "M14 6l4 4-9 9H5v-4z M3 21h18",
  rapprochement: "M5 4h9l3 3v13H5z M8 10h6 M8 14h6 M17 17l2 2 3-3",
};
const svg = (p, c = "") =>
  `<svg class="${c}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${p}"/></svg>`;

/* ===================== Routage (#/page/id) ===================== */
const V = {}; // vues : V.nom({arg, qs}) -> html | { html, after }
const ST = { tab: {}, period: "12", year: new Date().getFullYear(), editing: false };
const parseHash = () => {
  const [p, qs] = location.hash.replace(/^#\/?/, "").split("?");
  const seg = p.split("/").filter(Boolean);
  return { name: seg[0] || "home", arg: seg[1] || null, qs: new URLSearchParams(qs || "") };
};
const go = (path) => {
  const h = "#/" + String(path).replace(/^#?\/?/, "");
  if (location.hash === h) render();
  else location.hash = h;
};
let rid = 0,
  lastKey = "";
async function render(keepScroll = false) {
  if (!uid) return;
  const my = ++rid;
  const r = parseHash();
  if (!V[r.name]) r.name = "home";
  navMark();
  ST.editing = false;
  let out;
  try {
    out = typeof permBlocked === "function" && permBlocked(r.name) ? permDenied() : await V[r.name](r);
  } catch (e) {
    console.error(e);
    out = `<div class="empty"><h2>Une erreur est survenue</h2><p>${esc(friendly(e))}</p><button class="btn" data-go="home">Retour à l'accueil</button></div>`;
  }
  if (my !== rid) return;
  $("#v").innerHTML = (r.name === "home" ? "" : navSubbar(r.name)) + (out.html ?? out);
  const key = location.hash;
  if (!keepScroll && key !== lastKey) window.scrollTo(0, 0);
  lastKey = key;
  const s = $("#q");
  if (s) s.oninput = () => {
    const t = s.value.toLowerCase().trim();
    $$("tbody tr[data-t]").forEach((r) => (r.hidden = !r.dataset.t.includes(t)));
  };
  out.after?.();
  try { if (typeof tabsAfterRender === "function") tabsAfterRender(); } catch (e) { console.warn(e); }
  try { if (typeof aiMount === "function") aiMount(); } catch (e) { console.warn(e); }
  try { if (typeof pilotAfterRender === "function") pilotAfterRender(r); } catch (e) { console.warn(e); }
}
// Recharge les données puis redessine (sans perdre le défilement)
let _refP = null, _refAgain = false;
async function refresh() {
  // Plusieurs actions de suite ne lancent qu'un seul rechargement à la fois : le suivant repart une fois le premier terminé
  if (_refP) { _refAgain = true; return _refP; }
  _refP = (async () => {
    try {
      do { _refAgain = false; await load(); renderBell(); await render(true); } while (_refAgain);
    } finally { _refP = null; }
    afterLoadV7();
  })();
  return _refP;
}
// Tâches de fond après chargement : archivage des devis signés, synchronisation bancaire
let _bgLast = 0;
function afterLoadV7() {
  // tâches de fond : au plus une fois par minute (elles interrogent le serveur)
  if (Date.now() - _bgLast < 60000) return;
  _bgLast = Date.now();
  setTimeout(() => {
    try { if (typeof autoStart === "function") autoStart(); } catch (e) { console.warn(e); }
    try { if (typeof sigAutoArchive === "function") sigAutoArchive(); } catch (e) { console.warn(e); }
    try { if (typeof cxAutoSync === "function") cxAutoSync(); } catch (e) { console.warn(e); }
    try { if (typeof pvAutoArchive === "function") pvAutoArchive(); } catch (e) { console.warn(e); }
    try { if (typeof gmAutoSync === "function") gmAutoSync(); } catch (e) { console.warn(e); }
  }, 1200);
}

/* ===================== Composants ===================== */
const CHIP = {
  "En cours": "ok", Accepté: "ok", Payée: "ok", Terminé: "ok",
  "À surveiller": "wn", Envoyé: "wn", Envoyée: "wn", "Partiellement payée": "wn", "À payer": "wn",
  "À facturer": "ac", "En retard": "dn", Refusé: "dn",
  Avoir: "n", Soldée: "ok", "En attente": "wn", Commandée: "ac", Livrée: "ok", Facturée: "n", Annulée: "n",
};
const trAttrs = (r) => {
  const cls = [r.go || r.act ? "lnk" : "", r.cls || ""].filter(Boolean).join(" ");
  return (r.go ? ` data-go="${r.go}"` : "") + (r.act ? ` data-act="${r.act}" data-id="${esc(r.id ?? "")}"` : "") + (cls ? ` class="${cls}"` : "");
};
const chip = (s) => `<span class="chip ${CHIP[s] || "n"}">${esc(s)}</span>`;
const page = (title, sub, actions, body, crumb = "") =>
  `${crumb}<div class="ph"><div><h1>${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ""}</div><div class="pa">${actions || ""}</div></div>${body}`;
const strip = (items) =>
  `<div class="strip">${items.map(([l, v, s, c = ""]) => `<div class="st"><small>${l}</small><b class="num ${c}">${v}</b><span>${s || ""}</span></div>`).join("")}</div>`;
const card = (title, body, right = "", cls = "") =>
  `<section class="card ${cls}">${title ? `<div class="ch"><h2>${title}</h2>${right}</div>` : ""}${body}</section>`;
const crumbs = (...p) => `<nav class="bc">${p.map(([l, h]) => (h ? `<a href="#/${h}">${esc(l)}</a>` : `<span>${esc(l)}</span>`)).join(`<i>/</i>`)}</nav>`;
const tbl = (cols, rows, empty = "Rien à afficher pour le moment.") =>
  `<div class="tw"><table><thead><tr>${cols.map((c) => `<th${c.r ? ' class="r"' : ""}>${c.h ?? c}</th>`).join("")}</tr></thead><tbody>${
    rows.length
      ? rows.map((r) => `<tr${trAttrs(r)} data-t="${esc((r.t || "").toLowerCase())}">${r.c.map((x, i) => `<td${cols[i]?.r ? ' class="r"' : ""}>${x}</td>`).join("")}</tr>`).join("")
      : `<tr><td colspan="${cols.length}" class="emp">${empty}</td></tr>`
  }</tbody></table></div>`;
const searchBar = (ph, meta) =>
  `<div class="sr"><input id="q" type="search" placeholder="${ph}" aria-label="${ph}"><span class="cnt">${meta || ""}</span></div>`;
const tabs = (key, items, cur) =>
  `<div class="tabs" role="tablist">${items.map(([k, l]) => `<button role="tab" aria-selected="${cur === k}" data-act="tab" data-id="${key}" data-arg="${k}">${l}</button>`).join("")}</div>`;
const btn = (label, act, id = "", arg = "", cls = "") =>
  `<button class="btn ${cls}" data-act="${act}" data-id="${esc(id)}" data-arg="${esc(arg)}">${label}</button>`;
const parseNum = (v) => {
  const n = parseFloat(String(v ?? "").replace(/\s/g, "").replace(",", "."));
  return isFinite(n) ? n : 0;
};

// Champ de formulaire. f = { k, l, t, v, o:[texte|{v,l}], r:0 (facultatif), ph, hint, cls }
const fld = (f) => {
  const opt = (o) => {
    const v = typeof o === "object" ? o.v : o, l = typeof o === "object" ? o.l : o;
    return `<option value="${esc(v)}"${String(v) === String(f.v ?? "") ? " selected" : ""}>${esc(l)}</option>`;
  };
  const req = f.r === 0 ? "" : " required";
  const attrs = `name="${f.k}" id="f_${f.k}"${f.ph ? ` placeholder="${esc(f.ph)}"` : ""}${f.dis ? " disabled" : ""}`;
  const input =
    f.t === "select" ? `<select ${attrs}>${f.o.map(opt).join("")}</select>`
    : f.t === "textarea" ? `<textarea ${attrs} rows="${f.rows || 3}">${esc(f.v ?? "")}</textarea>`
    : f.t === "number" ? `<input ${attrs} type="text" inputmode="decimal"${req} value="${esc(f.v ?? "")}">`
    : `<input ${attrs} type="${f.t || "text"}"${req} value="${esc(f.v ?? "")}">`;
  return `<label class="fl ${f.cls || ""}"><span>${f.l}${f.r === 0 ? "" : ' <em>*</em>'}</span>${input}${f.hint ? `<small>${f.hint}</small>` : ""}</label>`;
};

// Fenêtre modale. opts = { wide, submit, cancel, onSubmit(values, form), onMount(el, api) }
function modal(title, body, opts = {}) {
  const m = document.createElement("div");
  m.className = "md";
  m.innerHTML = `<form class="mc${opts.wide ? " wide" : ""}" novalidate><div class="mh"><h2>${title}</h2><button type="button" class="ib" data-x aria-label="Fermer">${svg(ic.x)}</button></div><div class="mb">${body}</div><p class="er" role="alert"></p>${
    opts.submit === false ? "" : `<div class="fa">${opts.extra ? `<span style="margin-right:auto">${opts.extra}</span>` : ""}<button type="button" class="btn o" data-x>${opts.cancel || "Annuler"}</button><button class="btn" type="submit">${opts.submit || "Enregistrer"}</button></div>`
  }</form>`;
  document.body.appendChild(m);
  const form = $("form", m);
  const api = {
    el: m, form,
    close: () => { m.remove(); document.removeEventListener("keydown", esck); },
    error: (t) => { $(".er", m).textContent = t || ""; },
  };
  const esck = (e) => { if (e.key === "Escape") api.close(); };
  document.addEventListener("keydown", esck);
  $$("[data-x]", m).forEach((b) => (b.onclick = api.close));
  m.addEventListener("mousedown", (e) => { if (e.target === m) api.close(); });
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (!opts.onSubmit) return;
    if (!form.reportValidity()) return;
    const b = $('button[type="submit"]', form);
    b.disabled = true;
    api.error("");
    try {
      await opts.onSubmit(Object.fromEntries(new FormData(form)), api);
    } catch (err) {
      api.error(friendly(err));
    }
    b.disabled = false;
  };
  opts.onMount?.(m, api);
  const first = $("input:not([type=hidden]),select,textarea", m);
  if (first && !opts.noFocus) first.focus();
  return api;
}

function toast(msg, type = "") {
  let box = $("#toasts");
  if (!box) { box = document.createElement("div"); box.id = "toasts"; document.body.appendChild(box); }
  const t = document.createElement("div");
  t.className = "toast " + type;
  t.innerHTML = msg;
  box.appendChild(t);
  setTimeout(() => t.remove(), type === "dn" ? 7000 : 4500);
}
const guard = () => {
  if (ro) { toast("Accès en lecture seule.", "dn"); return false; }
  return true;
};

/* ===================== Notifications ===================== */
const nonLues = () => db.notifs.filter((n) => !n.lu);
function renderBell() {
  const n = nonLues().length;
  const b = $("#bdg");
  if (b) { b.textContent = n > 9 ? "9+" : n; b.hidden = !n; }
  const pop = $("#notifpop");
  if (!pop || pop.hidden) return;
  pop.innerHTML = notifPanel();
}
const ago = (iso) => {
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  return m < 1 ? "à l'instant" : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`;
};
const NOTIF_ICON = { paiement: "paiements", devis_accepte: "devis", devis_refuse: "devis", consultation: "file" };
function notifPanel() {
  const l = db.notifs.slice(0, 15);
  return `<div class="pop-h"><b>Notifications</b>${nonLues().length ? `<button class="lk" data-act="notifAll">Tout marquer comme lu</button>` : ""}</div>${
    l.length
      ? l.map((n) => `<button class="nt ${n.lu ? "" : "new"}" data-act="notif" data-id="${n.id}">${svg(ic[NOTIF_ICON[n.type]] || ic.bell)}<span><b>${esc(n.titre)}</b><small>${esc(n.message || "")}</small><em>${ago(n.created_at)}</em></span></button>`).join("")
      : `<p class="emp">Aucune notification. Vous serez prévenu ici quand un client ouvre ou accepte un devis, ou qu'un paiement arrive.</p>`
  }`;
}
let channel = null;
function subscribeNotifs() {
  if (!sb || channel || ro) return;
  try {
    channel = sb
      .channel("notifs-" + uid)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${uid}` }, async (p) => {
        toast(`<b>${esc(p.new.titre)}</b><br>${esc(p.new.message || "")}`, "ok");
        if (ST.editing) { await load(); renderBell(); } else await refresh();
      })
      .subscribe();
  } catch (e) { console.warn("Temps réel indisponible", e); }
  // filet de sécurité si le temps réel est coupé : vérification toutes les 90 s
  setInterval(async () => {
    if (document.hidden || !uid) return;
    const before = db.notifs.length ? db.notifs[0].id : null;
    try {
      const n = await q(sb.from("notifications").select("*").order("created_at", { ascending: false }).limit(60));
      if (n.length && n[0].id !== before) { await (ST.editing ? load() : refresh()); renderBell(); toast(`<b>${esc(n[0].titre)}</b>`, "ok"); }
    } catch (e) {}
  }, 90000);
}

/* ===================== Connexion ===================== */
const authBox = (html) => {
  let a = $("#au");
  if (!a) { a = document.createElement("div"); a.id = "au"; a.className = "au"; document.body.appendChild(a); }
  a.innerHTML = html;
  return a;
};
function showSetup() {
  authBox(`<div class="box"><div class="logo"><i>P</i>Pilot</div><h2>Configuration requise</h2><p class="sub">Ouvrez <b>config.js</b> et collez l'URL de votre projet Supabase ainsi que la clé « anon / publishable » (Project Settings → API). Rechargez ensuite cette page.</p></div>`);
}
function showLogin(msg = "") {
  const a = authBox(`<form class="box"><div class="logo"><i>P</i>Pilot</div><h2>Connexion</h2><label class="fl"><span>Email</span><input name="e" type="email" autocomplete="username" required></label><label class="fl"><span>Mot de passe</span><input name="p" type="password" autocomplete="current-password" minlength="6" required></label><p class="er" role="alert">${esc(msg)}</p><div class="row2"><button class="btn" data-m="in">Se connecter</button><button type="button" class="btn o" data-m="up">Créer le compte</button></div></form>`);
  const f = $("form", a), er = $(".er", a);
  const run = async (mode) => {
    if (!f.reportValidity()) return;
    er.textContent = "";
    const c = { email: f.e.value, password: f.p.value };
    const { data, error } = mode === "up" ? await sb.auth.signUp(c) : await sb.auth.signInWithPassword(c);
    if (error) er.textContent = error.message;
    else if (mode === "up" && !data.session) er.textContent = "Compte créé. Confirmez votre email puis connectez-vous.";
  };
  f.onsubmit = (e) => { e.preventDefault(); run("in"); };
  $('[data-m="up"]', f).onclick = () => run("up");
}
/* Un compte client (sans entreprise, rattaché à un espace partagé) est envoyé vers le site « Espace client » avec sa session. */
async function pilotRedirectClient(session) {
  const url = (window.PILOT_CONFIG || {}).clientUrl;
  if (!url) return false;
  try {
    const { data } = await sb.rpc("est_compte_client");
    if (data !== true) return false;
    location.replace(url.replace(/#.*$/, "") + "#access_token=" + encodeURIComponent(session.access_token) + "&refresh_token=" + encodeURIComponent(session.refresh_token) + "&type=handoff");
    return true;
  } catch (e) { return false; }
}
async function start(session) {
  if (await pilotRedirectClient(session)) return;
  uid = session.user.id;
  email = session.user.email || "";
  $("#av").textContent = email.slice(0, 2).toUpperCase();
  authBox(`<div class="box"><div class="logo"><i>P</i>Pilot</div><p class="sub">Chargement…</p></div>`);
  try {
    // Accès comptable ? (invité sur le compte d'un autre, sans compte entreprise propre)
    ownerId = uid;
    ro = false;
    const mine = await q(sb.from("entreprise").select("user_id").eq("user_id", uid).maybeSingle());
    if (!mine) {
      const inv = await q(sb.from("acces_comptable").select("owner_id,email"));
      const o = inv.find((i) => i.owner_id !== uid);
      if (o) { ownerId = o.owner_id; ro = true; }
    }
    document.body.classList.toggle("ro", ro);
    $("#robadge").hidden = !ro;
    if (!ro) { try { await sb.rpc("generer_alertes"); } catch (e) { console.warn("alertes", e); } }
    await load();
    try { if (typeof gmHandleReturn === "function") await gmHandleReturn(); } catch (e) { console.warn("retour gmail", e); }
    try { if (typeof cxHandleReturn === "function") await cxHandleReturn(); } catch (e) { console.warn("retour banque", e); }
    $("#au")?.remove();
    renderBell();
    try { if (typeof applyRole === "function") applyRole(); } catch (e) { console.warn(e); }
    buildSide();
    if (!location.hash) location.hash = "#/";
    await render();
    subscribeNotifs();
    afterLoadV7();
  } catch (err) {
    console.error(err);
    authBox(`<div class="box"><div class="logo"><i>P</i>Pilot</div><h2>Erreur de chargement</h2><p class="er">${esc(friendly(err))}</p><p class="sub">Avez-vous exécuté <b>supabase/schema.sql</b> (version 2) dans le SQL Editor ?</p><button class="btn o" onclick="location.reload()">Réessayer</button></div>`);
  }
}

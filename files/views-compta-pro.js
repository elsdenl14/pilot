/* Espace comptable (v28) : dossier par période, contrôles avant transmission, transmission guidée, demandes et commentaires.
   Tout est branché sur l'onglet existant Comptabilité > Espace comptable (comptableTab). Aucun nouvel onglet, aucun second stockage :
   les pièces restent dans les tables et le stockage existants, ce module les liste, les contrôle et mémorise ce qui a été préparé.
   Honnêteté : Pilot ne dépose pas lui-même le dossier chez le cabinet. « Préparée » = ZIP généré ; « Remise confirmée » = déclarée par l'utilisateur ;
   « Acceptée » / « À corriger » = uniquement décidées par le cabinet. Tables : migration_v28.sql (facultative : sans elle, mémoire locale au navigateur, sauf les demandes). */

const CP = { from: "", to: "", types: "", statut: "", only: true, content: { factures: 1, paiements: 1, depenses: 1, justifs: 1, docs: 1 }, busy: false, last: null };
const CP_TVA = [0, 2.1, 5.5, 8.5, 10, 20];

function loadV28() { return cpLoad(); }
async function cpLoad() {
  const loc = (k) => { try { return JSON.parse(localStorage.getItem(`pilot-cp-${k}-${uid}`) || "[]"); } catch (e) { return []; } };
  db.cp = { trans: loc("trans"), trait: loc("trait"), dem: [], msg: [], val: [] };
  try {
    const [tr, tt, dm, ms, va] = await Promise.all(["compta_transmissions", "compta_traitees", "compta_demandes", "compta_messages", "compta_validations"].map((t) =>
      q(sb.from(t).select("*").order("created_at", { ascending: false }))));
    db.cp = { trans: tr, trait: tt, dem: dm, msg: ms, val: va }; db.v28 = true;
  } catch (e) { db.v28 = false; db.v28err = e?.message || String(e); }
}
const cpOwner = () => ownerId || uid;
async function cpSave(table, row) {
  const k = { compta_transmissions: "trans", compta_traitees: "trait" }[table];
  if (db.v28) { await q(sb.from(table).insert({ user_id: cpOwner(), ...row })); await cpLoad(); return; }
  const arr = db.cp[k]; arr.unshift({ id: "l" + Date.now() + Math.random().toString(36).slice(2, 6), created_at: new Date().toISOString(), ...row });
  try { localStorage.setItem(`pilot-cp-${k}-${uid}`, JSON.stringify(arr)); } catch (e) { toast("Mémoire locale pleine : l'historique ne sera pas conservé.", "dn"); }
}
async function cpUpdateTrans(id, patch) {
  if (db.v28) { await q(sb.from("compta_transmissions").update(patch).eq("id", id)); await cpLoad(); return; }
  const t = db.cp.trans.find((x) => x.id === id); if (t) Object.assign(t, patch);
  try { localStorage.setItem(`pilot-cp-trans-${uid}`, JSON.stringify(db.cp.trans)); } catch (e) { /* ignoré */ }
}

/* ---------- Période ---------- */
const cpPad = (n) => String(n).padStart(2, "0");
const cpIso = (d) => `${d.getFullYear()}-${cpPad(d.getMonth() + 1)}-${cpPad(d.getDate())}`;
function cpPreset(p) {
  const n = new Date(), y = n.getFullYear(), m = n.getMonth();
  if (p === "m-1") { CP.from = cpIso(new Date(y, m - 1, 1)); CP.to = cpIso(new Date(y, m, 0)); }
  else if (p === "m") { CP.from = cpIso(new Date(y, m, 1)); CP.to = cpIso(new Date(y, m + 1, 0)); }
  else if (p === "t-1") { const q0 = Math.floor(m / 3) * 3 - 3; CP.from = cpIso(new Date(y, q0, 1)); CP.to = cpIso(new Date(y, q0 + 3, 0)); }
  else if (p === "y-1") { CP.from = `${ST.year - 1}-01-01`; CP.to = `${ST.year - 1}-12-31`; }
  else { CP.from = `${ST.year}-01-01`; CP.to = `${ST.year}-12-31`; }
}
const cpIn = (d) => !!d && String(d).slice(0, 10) >= CP.from && String(d).slice(0, 10) <= CP.to;
const cpFrom = () => { if (!CP.from) cpPreset("y"); };

/* ---------- Pièces du dossier ---------- */
const cpTransKeys = () => {
  const m = {};
  for (const t of db.cp.trans) for (const k of t.items || []) { const c = m[k]; if (!c || (c !== "Remise confirmée" && t.statut === "Remise confirmée")) m[k] = t.statut; }
  return m;
};
function cpPieces() {
  cpFrom();
  const out = [];
  const cl = (id) => byId(db.clients, id);
  for (const f of emises()) if (cpIn(f.date_emission)) out.push({ key: "facture:" + f.id, kind: f.nature === "avoir" ? "Avoir" : "Facture client", date: f.date_emission, num: f.numero, tiers: f.client_nom, ht: f.montant_ht, tva: f.montant_tva, ttc: f.montant_ttc, ech: f.echeance, regl: f.statut, cat: "", href: `#/factures/${f.id}`, kindKey: "facturesC", pdf: f.id, raw: f });
  for (const d of db.depenses) if (cpIn(d.date_depense)) out.push({ key: "depense:" + d.id, kind: d.type === "Achat" ? "Achat" : "Dépense", date: d.date_depense, num: d.reference || "", tiers: d.fournisseur, ht: d.montant_ht, tva: d.montant_tva, ttc: d.montant_ttc, ech: d.echeance, regl: d.statut, cat: d.categorie || "", file: d.justificatif, act: ["depEdit", d.id], kindKey: "depenses", raw: d });
  for (const p of db.paiements) if (cpIn(p.date_paiement)) out.push({ key: "paiement:" + p.id, kind: "Paiement", date: p.date_paiement, num: p.facture_numero || "", tiers: p.client_nom, ht: null, tva: null, ttc: p.montant, ech: "", regl: p.mode || "", cat: "", href: "#/paiements", kindKey: "paiements", raw: p });
  for (const x of db.docsCompta) { const d = x.periode || String(x.created_at || "").slice(0, 10); if (cpIn(d)) out.push({ key: "doc:" + x.id, kind: "Document", date: d, num: "", tiers: x.libelle, ht: null, tva: null, ttc: null, ech: "", regl: "", cat: x.type, file: x.chemin, kindKey: "docs", raw: x }); }
  const tk = cpTransKeys(), val = Object.fromEntries(db.cp.val.map((v) => [v.cle, v]));
  const open = cpAnomalies(true), anoBy = {};
  for (const a of open) (anoBy[a.piece] ||= []).push(a);
  for (const p of out) {
    const v = val[p.key], miss = p.kind === "Achat" || p.kind === "Dépense" ? !p.file : false;
    p.nAno = (anoBy[p.key] || []).length;
    p.statut = v ? v.statut : tk[p.key] === "Remise confirmée" ? "Transmise" : tk[p.key] ? "Préparée" : miss ? "À compléter" : p.nAno ? "À vérifier" : "Disponible";
    p.valCom = v?.commentaire || "";
  }
  return out.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

/* ---------- Contrôles de cohérence ---------- */
const cpTr = () => new Set(db.cp.trait.map((t) => t.cle));
function cpAnomalies(onlyOpen = false) {
  cpFrom();
  const out = [], tr = cpTr(), ok = (a) => (a.cle = a.type + "|" + a.piece, out.push(a));
  const lk = (label, href, act, id) => ({ label, href, act, id });
  const tvaOk = (ht, tva) => !(ht > 0) || CP_TVA.some((r) => Math.abs((tva / ht) * 100 - r) <= 0.35);
  const franch = db.ent.tva_regime === "franchise";
  for (const f of emises().filter((x) => cpIn(x.date_emission))) {
    const k = "facture:" + f.id, nom = `Facture ${f.numero || "sans numéro"}`, l = lk("Ouvrir la facture", `#/factures/${f.id}`);
    if (!f.numero) ok({ piece: k, type: "numéro manquant", gravite: "e", titre: nom, detail: "Cette facture n'a pas de numéro.", lien: l });
    if (Math.abs(r2(f.montant_ht + f.montant_tva) - r2(f.montant_ttc)) > 0.02) ok({ piece: k, type: "montants incohérents", gravite: "e", titre: nom, detail: `HT ${E2(f.montant_ht)} + TVA ${E2(f.montant_tva)} ne donne pas TTC ${E2(f.montant_ttc)}.`, lien: l });
    if (franch && f.montant_tva > 0) ok({ piece: k, type: "TVA incohérente", gravite: "w", titre: nom, detail: "TVA facturée alors que le régime est « franchise en base » dans Paramètres.", lien: l });
    else if (!franch && !tvaOk(f.montant_ht, f.montant_tva)) ok({ piece: k, type: "TVA incohérente", gravite: "w", titre: nom, detail: `Taux apparent ${(f.montant_tva / f.montant_ht * 100).toFixed(1).replace(".", ",")} % : ce n'est pas un taux usuel (vérifiez, plusieurs taux possibles).`, lien: l });
    const c = byId(db.clients, f.client_id);
    if (c && !c.adresse) ok({ piece: k, type: "client incomplet", gravite: "w", titre: nom, detail: `Le client ${f.client_nom} n'a pas d'adresse enregistrée.`, lien: lk("Ouvrir le client", `#/clients/${c.id}`) });
    if (f.statut === "Payée" && !db.paiements.some((p) => p.facture_id === f.id)) ok({ piece: k, type: "réglée sans paiement", gravite: "e", titre: nom, detail: "Facture marquée payée sans paiement enregistré.", lien: l });
    const ef = (db.efact || []).find((e) => e.facture_id === f.id);
    if (ef && /rejet|refus/i.test(ef.statut || "")) ok({ piece: k, type: "facture électronique rejetée", gravite: "e", titre: nom, detail: `Statut de la facture électronique : ${ef.statut}.`, lien: lk("Voir les factures électroniques", "#/efacture") });
  }
  const seen = {};
  for (const d of db.depenses.filter((x) => cpIn(x.date_depense))) {
    const k = "depense:" + d.id, nom = `${d.fournisseur || "Fournisseur ?"}${d.reference ? " · " + d.reference : ""}`, l = lk("Corriger la dépense", "", "depEdit", d.id);
    if (!d.justificatif) ok({ piece: k, type: "justificatif manquant", gravite: "e", titre: nom, detail: `Aucun justificatif joint (${E2(d.montant_ttc)} TTC).`, lien: l });
    if (!d.reference) ok({ piece: k, type: "numéro manquant", gravite: "w", titre: nom, detail: "Numéro de facture fournisseur non renseigné.", lien: l });
    if (!d.fournisseur) ok({ piece: k, type: "fournisseur incomplet", gravite: "e", titre: "Dépense sans fournisseur", detail: "Le nom du fournisseur est vide.", lien: l });
    if (Math.abs(r2(d.montant_ht + d.montant_tva) - r2(d.montant_ttc)) > 0.02) ok({ piece: k, type: "montants incohérents", gravite: "e", titre: nom, detail: `HT ${E2(d.montant_ht)} + TVA ${E2(d.montant_tva)} ne donne pas TTC ${E2(d.montant_ttc)}.`, lien: l });
    else if (!franch && !tvaOk(d.montant_ht, d.montant_tva)) ok({ piece: k, type: "TVA incohérente", gravite: "w", titre: nom, detail: `Taux apparent ${(d.montant_tva / d.montant_ht * 100).toFixed(1).replace(".", ",")} % : à vérifier.`, lien: l });
    if (!d.categorie || d.categorie === "Autre") ok({ piece: k, type: "catégorie", gravite: "i", titre: nom, detail: "Dépense sans catégorie précise (« Autre »).", lien: l });
    const dk = `${String(d.fournisseur).toLowerCase()}|${d.reference || d.date_depense}|${r2(d.montant_ttc)}`;
    if (seen[dk]) ok({ piece: k, type: "doublon", gravite: "w", titre: nom, detail: "Une autre dépense a le même fournisseur, la même référence (ou date) et le même montant.", lien: l }); else seen[dk] = 1;
  }
  if (db.v6 && db.bankTx.length) {
    const n = db.bankTx.filter((t) => t.statut === "À rapprocher" && cpIn(t.date_op)).length;
    if (n) ok({ piece: "banque:" + CP.from + CP.to, type: "opérations bancaires non identifiées", gravite: "w", titre: `${n} opération${n > 1 ? "s" : ""} bancaire${n > 1 ? "s" : ""} à rapprocher`, detail: "Ces mouvements ne sont reliés à aucune facture ni dépense. Pilot ne devine pas leur nature.", lien: lk("Ouvrir la banque", "#/compta?tab=banque") });
    const lies = new Set(db.bankTx.map((t) => t.paiement_id).filter(Boolean));
    const nn = db.paiements.filter((p) => cpIn(p.date_paiement) && !/esp|chèque|cheque/i.test(p.mode || "") && !lies.has(p.id)).length;
    if (nn) ok({ piece: "paiements:" + CP.from + CP.to, type: "paiements non rapprochés", gravite: "i", titre: `${nn} paiement${nn > 1 ? "s" : ""} sans opération bancaire`, detail: "Paiements (hors espèces et chèques) qui ne correspondent encore à aucun mouvement de relevé.", lien: lk("Ouvrir la banque", "#/compta?tab=banque") });
  }
  return out.map((a) => ({ ...a, traitee: tr.has(a.cle) })).filter((a) => !onlyOpen || !a.traitee);
}
const cpBlocking = (list) => list.filter((a) => a.gravite === "e" && !a.traitee);

/* ---------- Affichage ---------- */
const CP_CH = { "À compléter": "dn", "À vérifier": "wn", Disponible: "n", Préparée: "n", Transmise: "ok", Acceptée: "ok", "À corriger": "dn" };
const cpLink = (l) => l.href ? `<a class="lk" href="${l.href}">${l.label}</a>` : `<button class="lk" data-act="${l.act}" data-id="${esc(l.id)}">${l.label}</button>`;
const cpOptions = (arr, cur) => arr.map(([v, l]) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(l)}</option>`).join("");

function cpBlocks() {
  cpFrom();
  const pieces = cpPieces(), ano = cpAnomalies(), open = ano.filter((a) => !a.traitee), block = cpBlocking(ano);
  const last = db.cp.trans[0], dem = db.cp.dem.filter((d) => d.statut === "Ouverte" || d.statut === "Répondue");
  const etat = CP.busy ? ["Transmission en cours", "wn"] : block.length || pieces.some((p) => p.statut === "À compléter") ? ["Quelques éléments à compléter", "wn"] : ["Dossier prêt à transmettre", "ok"];
  const filt = pieces.filter((p) => (!CP.types || p.kind === CP.types) && (!CP.statut || p.statut === CP.statut));
  const bar = `<div class="cb" style="display:flex;gap:8px;flex-wrap:wrap;align-items:end">
    ${[["m-1", "Mois dernier"], ["t-1", "Trimestre dernier"], ["y", "Année " + ST.year], ["y-1", "Année " + (ST.year - 1)]].map(([k, l]) => `<button class="btn o sm" data-act="cpPreset" data-arg="${k}">${l}</button>`).join("")}
    <label class="fl" style="min-width:140px"><span>Du</span><input type="date" value="${CP.from}" data-chg="cpFromSet"></label>
    <label class="fl" style="min-width:140px"><span>Au</span><input type="date" value="${CP.to}" data-chg="cpToSet"></label></div>`;
  const head = card(`Dossier du ${D(CP.from)} au ${D(CP.to)}`, `${bar}<div class="cb" style="border-top:1px solid var(--line2)"><span class="chip ${etat[1]}">${etat[0]}</span>
    <span class="mut" style="margin-left:10px">${pieces.length} pièce${pieces.length > 1 ? "s" : ""} · ${open.length} anomalie${open.length > 1 ? "s" : ""} à traiter · ${dem.length} demande${dem.length > 1 ? "s" : ""} en cours${last ? ` · dernière préparation le ${D(last.created_at)}` : ""}</span></div>`);
  const anoCard = card("Contrôles avant transmission", ano.length ? `<div>${ano.sort((a, b) => a.traitee - b.traitee || "ewi".indexOf(a.gravite) - "ewi".indexOf(b.gravite)).slice(0, 60).map((a) => `<div class="row" style="${a.traitee ? "opacity:.6" : ""}"><div><b>${esc(a.titre)}</b> <span class="chip ${a.gravite === "e" ? "dn" : a.gravite === "w" ? "wn" : "n"}">${esc(a.type)}</span><small>${esc(a.detail)}</small></div><span style="display:flex;gap:12px;align-items:center">${a.lien ? cpLink(a.lien) : ""}${a.traitee ? `<span class="mut">Traitée</span>` : ro ? "" : `<button class="lk" data-act="cpTraitee" data-id="${esc(a.cle)}">Marquer traitée</button>`}</span></div>`).join("")}${ano.length > 60 ? `<p class="note">${ano.length - 60} autres anomalies non affichées.</p>` : ""}</div>
    <p class="note">Pilot ne modifie jamais une donnée à votre place. « Marquer traitée » garde la trace de votre décision sans changer la pièce.</p>` : `<p class="mut" style="margin:0;padding:16px 18px">Aucune anomalie détectée sur cette période. Les contrôles portent sur les montants, la TVA, les numéros, les justificatifs et le rapprochement ; la lisibilité des fichiers n'est pas analysée.</p>`);
  const rows = filt.slice(0, 300).map((p) => ({ t: `${p.num} ${p.tiers} ${p.kind}`, c: [D(p.date), esc(p.kind), `<strong>${esc(p.tiers || "")}</strong><small>${esc(p.num)}${p.cat ? " · " + esc(p.cat) : ""}</small>`,
    `<span class="num">${p.ht == null ? "" : E2(p.ht)}</span>`, `<span class="num">${p.tva == null ? "" : E2(p.tva)}</span>`, `<span class="num">${p.ttc == null ? "" : E2(p.ttc)}</span>`,
    `<span class="chip ${CP_CH[p.statut] || "n"}">${p.statut}</span>${p.valCom ? `<small>${esc(p.valCom)}</small>` : ""}`,
    `<span class="r" style="white-space:nowrap">${p.href ? `<a class="lk" href="${p.href}">Ouvrir</a>` : p.file ? `<button class="lk" data-act="cpOpen" data-arg="${esc(p.file)}">Ouvrir</button>` : p.act ? `<button class="lk" data-act="${p.act[0]}" data-id="${p.act[1]}">Compléter</button>` : ""} <button class="lk" data-act="cpDemNew" data-id="${esc(p.key)}">Demander / commenter</button>${ro ? ` <button class="lk" data-act="cpVal" data-id="${esc(p.key)}" data-arg="Acceptée">Accepter</button> <button class="lk w" data-act="cpVal" data-id="${esc(p.key)}" data-arg="À corriger">À corriger</button>` : ""}</span>`] }));
  const sel = `<div class="cb" style="display:flex;gap:8px;flex-wrap:wrap"><select data-chg="cpType" aria-label="Type de pièce"><option value="">Tous les types</option>${cpOptions([...new Set(pieces.map((p) => p.kind))].map((k) => [k, k]), CP.types)}</select><select data-chg="cpStat" aria-label="Statut"><option value="">Tous les statuts</option>${cpOptions(["À compléter", "À vérifier", "Disponible", "Préparée", "Transmise", "Acceptée", "À corriger"].map((k) => [k, k]), CP.statut)}</select></div>`;
  const dossier = card("Pièces du dossier", sel + tbl(["Date", "Type", "Pièce", { h: "HT", r: 1 }, { h: "TVA", r: 1 }, { h: "TTC", r: 1 }, "Statut", ""], rows, "Aucune pièce sur cette période.") + (filt.length > 300 ? `<p class="note">${filt.length - 300} lignes de plus : affinez la période ou les filtres.</p>` : "") +
    `<p class="note">Les pièces sont celles déjà enregistrées dans Pilot (factures, dépenses, justificatifs, documents) : rien n'est dupliqué. « Préparée » : le ZIP a été généré ; « Transmise » : vous avez confirmé la remise ; « Acceptée » ou « À corriger » : décision du cabinet.</p>`);
  return head + anoCard + dossier + (ro ? "" : cpTransCard(block)) + cpDemCard();
}
function cpTransCard(block) {
  const ck = (k, l) => `<label class="chk" style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-chg="cpContent" data-id="${k}" ${CP.content[k] ? "checked" : ""}>${l}</label>`;
  const hist = db.cp.trans.slice(0, 8).map((t) => `<div class="row"><div><b>${D(t.periode_debut)} au ${D(t.periode_fin)}</b> <span class="chip ${t.statut === "Remise confirmée" ? "ok" : t.nb_erreurs ? "wn" : "n"}">${esc(t.statut)}</span><small>${t.nb_pieces} pièce${t.nb_pieces > 1 ? "s" : ""} préparée${t.nb_pieces > 1 ? "s" : ""}${t.nb_erreurs ? `, ${t.nb_erreurs} en erreur` : ""} · le ${D(t.created_at)}${t.confirmee_le ? ` · remise confirmée le ${D(t.confirmee_le)}` : ""}</small></div>
    <span style="display:flex;gap:12px"><button class="lk" data-act="cpReport" data-id="${t.id}">Compte rendu</button>${t.nb_erreurs ? `<button class="lk w" data-act="cpRetry" data-id="${t.id}">Relancer les erreurs</button>` : ""}${t.statut === "Préparée" && !t.nb_erreurs ? `<button class="lk" data-act="cpConfirm" data-id="${t.id}">Confirmer la remise</button>` : ""}</span></div>`).join("");
  return card("Transmettre au cabinet", `<div class="cb"><p class="mut" style="margin:0 0 10px">Pilot prépare un dossier (ZIP : exports CSV, PDF des factures, justificatifs, index des pièces et compte rendu) pour la période choisie ci-dessus. Votre cabinet peut aussi consulter cet espace en lecture seule. Pilot ne dépose pas le dossier à votre place : la remise n'est « confirmée » que lorsque vous le déclarez.</p>
    <div style="display:flex;gap:14px;flex-wrap:wrap;margin-bottom:10px">${ck("factures", "Factures et avoirs")}${ck("paiements", "Paiements")}${ck("depenses", "Achats et dépenses")}${ck("justifs", "Justificatifs")}${ck("docs", "Documents déposés")}${`<label class="chk" style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-chg="cpOnly" ${CP.only ? "checked" : ""}>Exclure ce qui a déjà été préparé</label>`}</div>
    ${btn(CP.busy ? "Préparation…" : "Préparer la transmission", "cpPrepare", "", "", CP.busy ? "w" : "")}${block.length ? `<span class="mut" style="margin-left:10px">${block.length} anomalie${block.length > 1 ? "s" : ""} bloquante${block.length > 1 ? "s" : ""} à traiter ou à marquer traitée</span>` : ""}</div>${hist ? `<div style="border-top:1px solid var(--line2)">${hist}</div>` : ""}
    ${db.v28 ? "" : `<p class="note">Historique conservé uniquement dans ce navigateur. Pour le garder dans Pilot et le partager avec le cabinet, exécutez <b>migration_v28.sql</b> dans Supabase.</p>`}`);
}
function cpDemCard() {
  if (!db.v28) return card("Demandes et commentaires", `<p class="emp" style="padding:18px;margin:0;color:var(--mut)">Pour demander une pièce au cabinet ou répondre à ses demandes, exécutez <b>migration_v28.sql</b> dans Supabase (SQL Editor), puis rechargez Pilot.</p>`);
  const rows = db.cp.dem.map((d) => ({ t: `${d.objet} ${d.statut}`, c: [D(d.updated_at || d.created_at), `<strong>${esc(d.objet)}</strong><small>${d.kind === "commentaire" ? "Commentaire" : "Demande de pièce"} · ${esc(d.auteur_email || "")}${d.ref_cle ? " · " + esc(cpRefLabel(d.ref_cle)) : ""}</small>`, `<span class="chip ${d.statut === "Validée" ? "ok" : d.statut === "Ouverte" ? "wn" : "n"}">${esc(d.statut)}</span>`, `<span class="r"><button class="lk" data-act="cpDemOpen" data-id="${d.id}">Ouvrir</button></span>`] }));
  return card("Demandes et commentaires", tbl(["Activité", "Objet", "Statut", ""], rows, "Aucune demande pour le moment."), `<button class="btn o sm" data-act="cpDemNew" data-id="">Nouvelle demande</button>`);
}
function cpRefLabel(cle) {
  const [t, id] = String(cle).split(":");
  if (t === "facture") { const f = byId(db.factures, id); return f ? "Facture " + (f.numero || "") : "Facture"; }
  if (t === "depense") { const d = byId(db.depenses, id); return d ? "Dépense " + (d.fournisseur || "") : "Dépense"; }
  if (t === "paiement") return "Paiement"; if (t === "doc") return "Document";
  return "";
}

/* ---------- Demandes et commentaires ---------- */
function cpDemNew(ref) {
  if (!db.v28) return toast("Exécutez d'abord migration_v28.sql dans Supabase.", "dn");
  const ps = cpPieces().slice(0, 300);
  const refSel = `<label class="fl full"><span>Pièce concernée</span><select name="ref_cle"><option value="">Aucune (demande générale)</option>${ps.map((p) => `<option value="${esc(p.key)}"${p.key === ref ? " selected" : ""}>${D(p.date)} · ${esc(p.kind)} · ${esc(p.tiers || "")} ${esc(p.num || "")}</option>`).join("")}</select></label>`;
  modal(ro ? "Demander une pièce ou commenter" : "Commenter ou demander", `<div class="frm"><label class="fl full"><span>Nature</span><select name="kind"><option value="demande">Demande de pièce</option><option value="commentaire">Commentaire</option></select></label>${refSel}
    <label class="fl full"><span>Objet <em>*</em></span><input name="objet" required maxlength="140" placeholder="Facture manquante, précision TVA…"></label>
    <label class="fl full"><span>Détail</span><textarea name="detail" rows="3" maxlength="2000"></textarea></label></div>`, {
    submit: "Envoyer",
    onSubmit: async (v, api) => {
      const row = { user_id: cpOwner(), objet: v.objet.trim(), detail: v.detail || null, kind: v.kind, ref_cle: v.ref_cle || null, statut: "Ouverte", auteur_email: email };
      const [d] = await q(sb.from("compta_demandes").insert(row).select());
      if (v.detail) await q(sb.from("compta_messages").insert({ user_id: cpOwner(), demande_id: d.id, auteur_email: email, auteur_role: ro ? "cabinet" : "entreprise", texte: v.detail }));
      if (ro) cpNotify("Nouvelle demande de votre comptable", row.objet);
      api.close(); toast("Demande envoyée.", "ok"); await cpLoad(); render(true);
    },
  });
}
async function cpNotify(titre, message) { try { await q(sb.from("notifications").insert({ user_id: cpOwner(), type: "auto", titre, message, lien: "compta" })); } catch (e) { console.warn("Notification non envoyée", e); } }
function cpDemOpen(id) {
  const d = db.cp.dem.find((x) => x.id === id); if (!d) return;
  const msgs = db.cp.msg.filter((m) => m.demande_id === id).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const docs = ro ? [] : (db.documents || []).slice(0, 100);
  const body = `<p class="mut" style="margin:0 0 8px">${esc(d.kind === "commentaire" ? "Commentaire" : "Demande de pièce")} · ${esc(d.auteur_email || "")}${d.ref_cle ? " · " + esc(cpRefLabel(d.ref_cle)) : ""} · <span class="chip n">${esc(d.statut)}</span></p>
    <div style="max-height:260px;overflow:auto;margin-bottom:10px">${msgs.map((m) => `<div class="row"><div><b>${m.auteur_role === "cabinet" ? "Cabinet" : "Entreprise"}</b> <small>${D(m.created_at)} · ${esc(m.auteur_email || "")}</small><div style="white-space:pre-wrap">${esc(m.texte || "")}</div>${m.doc_chemin ? `<button type="button" class="lk" data-act="cpOpen" data-arg="${esc(m.doc_chemin)}">Pièce jointe : ${esc(m.doc_nom || "document")}</button>` : ""}</div></div>`).join("") || `<p class="mut">Aucun message.</p>`}</div>
    <div class="frm"><label class="fl full"><span>Votre réponse</span><textarea name="texte" rows="3" maxlength="2000"></textarea></label>
    ${docs.length ? `<label class="fl full"><span>Joindre un document du centre documentaire</span><select name="doc"><option value="">Aucun</option>${docs.map((x) => `<option value="${esc(x.id)}">${esc(x.nom)}</option>`).join("")}</select></label>` : ""}</div>`;
  modal("Échange", body, {
    submit: "Répondre", cancel: "Fermer",
    extra: ro ? `<button type="button" class="btn o sm" data-st="Validée">Valider et clore</button>` : "",
    onMount: (m, api) => { const b = m.querySelector("[data-st]"); if (b) b.onclick = async () => { await q(sb.from("compta_demandes").update({ statut: "Validée", updated_at: new Date().toISOString() }).eq("id", id)); api.close(); await cpLoad(); render(true); toast("Demande validée.", "ok"); }; },
    onSubmit: async (v, api) => {
      const x = (db.documents || []).find((z) => z.id === v.doc);
      if (!v.texte?.trim() && !x) throw new Error("Écrivez un message ou joignez un document.");
      await q(sb.from("compta_messages").insert({ user_id: cpOwner(), demande_id: id, auteur_email: email, auteur_role: ro ? "cabinet" : "entreprise", texte: (v.texte || "").trim() || null, doc_chemin: x?.chemin || null, doc_nom: x?.nom || null }));
      await q(sb.from("compta_demandes").update({ statut: ro ? "Ouverte" : "Répondue", updated_at: new Date().toISOString() }).eq("id", id));
      if (ro) cpNotify("Réponse de votre comptable", d.objet);
      api.close(); await cpLoad(); render(true); toast("Réponse envoyée.", "ok");
    },
  });
}
async function cpValidate(key, st) {
  if (!ro) return;
  if (!db.v28) return toast("Exécutez d'abord migration_v28.sql dans Supabase.", "dn");
  const c = st === "À corriger" ? prompt("Que faut-il corriger ?") : "";
  if (st === "À corriger" && c === null) return;
  await q(sb.from("compta_validations").upsert({ user_id: cpOwner(), cle: key, statut: st, commentaire: c || null, auteur_email: email, updated_at: new Date().toISOString() }, { onConflict: "user_id,cle" }));
  await cpLoad(); render(true); toast("Enregistré.", "ok");
}

/* ---------- Transmission ---------- */
async function cpPrepare(onlyKeys, parent) {
  if (!guard()) return;
  cpFrom();
  const all = cpPieces(), tk = cpTransKeys(), C = CP.content;
  const wanted = (p) => onlyKeys ? onlyKeys.includes(p.key) : ((p.kindKey === "facturesC" && C.factures) || (p.kindKey === "paiements" && C.paiements) || (p.kindKey === "depenses" && C.depenses) || (p.kindKey === "docs" && C.docs)) && !(CP.only && tk[p.key]);
  const sel = all.filter(wanted);
  if (!sel.length) return toast("Rien de nouveau à préparer sur cette période.", "dn");
  const blk = cpBlocking(cpAnomalies());
  if (!onlyKeys && blk.length && !confirm(`${blk.length} anomalie(s) bloquante(s) n'ont pas été traitées (par exemple : ${blk.slice(0, 3).map((a) => a.type).join(", ")}).\n\nPréparer quand même le dossier ?`)) return;
  CP.busy = true; render(true);
  const ok = [], err = [], idx = [];
  try {
    await loadScript(LIBS.jszip);
    const z = new JSZip();
    for (const p of sel) {
      let fichier = "";
      try {
        if (p.kindKey === "facturesC") { fichier = `factures/${slug(p.num || p.pdf)}.pdf`; z.file(fichier, await docPdfBytes("facture", p.pdf)); }
        else if (p.kindKey === "depenses" && C.justifs !== 0 && p.file) { fichier = `justificatifs/${p.date}_${slug(p.tiers)}_${slug(p.file.split("/").pop().replace(/^\d+-/, ""))}`; z.file(fichier, await getAsset(p.file)); }
        else if (p.kindKey === "docs") { fichier = `pieces/${slug(p.tiers)}_${slug(p.file.split("/").pop().replace(/^\d+-/, ""))}`; z.file(fichier, await getAsset(p.file)); }
        ok.push(p.key); idx.push([p.key, p.kind, p.date, p.num, p.tiers, p.ht ?? "", p.tva ?? "", p.ttc ?? "", p.ech || "", p.regl || "", p.cat || "", fichier, p.statut]);
      } catch (e) { err.push({ key: p.key, raison: e?.message || "fichier introuvable", libelle: `${p.kind} ${p.tiers || ""} ${p.num || ""}`.trim() }); }
    }
    const sp = sel.filter((p) => ok.includes(p.key));
    const by = (k) => sp.filter((p) => p.kindKey === k);
    z.file("index-pieces.csv", toCsv(["Clé Pilot", "Type", "Date", "N° pièce", "Tiers", "HT", "TVA", "TTC", "Échéance", "Règlement", "Catégorie", "Fichier", "Statut"], idx));
    z.file("factures-et-avoirs.csv", toCsv(["Numéro", "Date émission", "Échéance", "Client", "Statut", "HT", "TVA", "TTC", "Reste dû"], by("facturesC").map((p) => [p.raw.numero, p.raw.date_emission, p.raw.echeance, p.raw.client_nom, p.raw.statut, p.raw.montant_ht, p.raw.montant_tva, p.raw.montant_ttc, p.raw.reste])));
    z.file("paiements.csv", toCsv(["Date", "Facture", "Client", "Mode", "Montant TTC"], by("paiements").map((p) => [p.raw.date_paiement, p.raw.facture_numero, p.raw.client_nom, p.raw.mode, p.raw.montant])));
    z.file("achats-depenses.csv", toCsv(["Date", "Fournisseur", "N° facture", "Nature", "Catégorie", "HT", "TVA", "TTC", "Statut", "Date paiement", "Mode"], by("depenses").map((p) => [p.raw.date_depense, p.raw.fournisseur, p.raw.reference || "", p.raw.type, p.raw.categorie || "", p.raw.montant_ht, p.raw.montant_tva, p.raw.montant_ttc, p.raw.statut, p.raw.date_paiement || "", p.raw.mode || ""])));
    const rep = cpReportText({ periode_debut: CP.from, periode_fin: CP.to, nb_pieces: ok.length, nb_erreurs: err.length, erreurs: err, statut: "Préparée", created_at: new Date().toISOString() }, blk.length);
    z.file("compte-rendu.txt", rep);
    downloadBlob(`dossier-comptable-${CP.from}_${CP.to}.zip`, await z.generateAsync({ type: "blob" }));
    await cpSave("compta_transmissions", { periode_debut: CP.from, periode_fin: CP.to, nb_pieces: ok.length, nb_erreurs: err.length, items: ok, erreurs: err, statut: "Préparée", parent_id: parent || null, note: blk.length ? `${blk.length} anomalie(s) bloquante(s) non traitée(s) au moment de la préparation` : null });
    if (parent) { const pt = db.cp.trans.find((x) => x.id === parent); if (pt) { const rest = (pt.erreurs || []).filter((e) => !ok.includes(e.key)); await cpUpdateTrans(parent, { erreurs: rest, nb_erreurs: rest.length }); } }
    toast(err.length ? `Dossier préparé : ${ok.length} pièce(s), ${err.length} en erreur (voir le compte rendu).` : `Dossier préparé : ${ok.length} pièce(s). Remise au cabinet à confirmer.`, err.length ? "dn" : "ok");
  } catch (e) { toast("Préparation impossible : " + friendly(e), "dn"); }
  CP.busy = false; render(true);
}
function cpReportText(t, nbBlk) {
  const L = [`COMPTE RENDU DE PRÉPARATION · Pilot`, `Entreprise : ${db.ent.nom || ""}`, `Période : ${D(t.periode_debut)} au ${D(t.periode_fin)}`, `Préparé le : ${D(t.created_at)} · statut : ${t.statut}${t.confirmee_le ? " · remise confirmée le " + D(t.confirmee_le) : ""}`, `Pièces préparées : ${t.nb_pieces}`, `Pièces en erreur : ${t.nb_erreurs}`];
  if (nbBlk) L.push(`Anomalies bloquantes non traitées : ${nbBlk}`);
  for (const e of t.erreurs || []) L.push(` - ${e.libelle || e.key} : ${e.raison}`);
  L.push("", "« Préparée » signifie que le dossier a été généré par Pilot. Cela ne prouve ni sa réception ni son acceptation par le cabinet.", "Les chiffres sont issus des données saisies dans Pilot et restent à valider par le cabinet.");
  return L.join("\n");
}
const cpActions = {
  cpPreset: (_i, a) => { cpPreset(a); render(true); },
  cpFromSet: (v) => { CP.from = v || CP.from; render(true); }, cpToSet: (v) => { CP.to = v || CP.to; render(true); },
  cpType: (v) => { CP.types = v; render(true); }, cpStat: (v) => { CP.statut = v; render(true); },
  cpContent: (_v, _a, el) => { CP.content[el.dataset.id] = el.checked ? 1 : 0; }, cpOnly: (_v, _a, el) => { CP.only = el.checked; },
  cpOpen: (_i, a) => openFile(a),
  cpTraitee: async (id) => { if (!guard()) return; await cpSave("compta_traitees", { cle: id, auteur_email: email }); render(true); },
  cpPrepare: () => (CP.busy ? null : cpPrepare()),
  cpRetry: (id) => { const t = db.cp.trans.find((x) => x.id === id); if (t) return cpPrepare((t.erreurs || []).map((e) => e.key), id); },
  cpConfirm: async (id) => { if (!guard()) return; if (!confirm("Confirmez-vous avoir remis ce dossier au cabinet ? Pilot ne peut pas le vérifier à votre place.")) return; await cpUpdateTrans(id, { statut: "Remise confirmée", confirmee_le: new Date().toISOString() }); render(true); },
  cpReport: (id) => { const t = db.cp.trans.find((x) => x.id === id); if (t) downloadBlob(`compte-rendu-${t.periode_debut}_${t.periode_fin}.txt`, new Blob([cpReportText(t, 0)], { type: "text/plain;charset=utf-8" })); },
  cpDemNew: (id) => cpDemNew(id), cpDemOpen: (id) => cpDemOpen(id), cpVal: (id, a) => cpValidate(id, a),
};

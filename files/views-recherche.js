/* Recherche globale (Ctrl+K / Cmd+K, bouton de l'en-tête)
   - ne cherche que dans les données déjà chargées pour l'utilisateur (donc ses droits et son entreprise) ;
   - une catégorie n'est indexée que si le profil a accès à la page correspondante ;
   - lignes de devis/facture : requête serveur (RLS) après un court délai ;
   - aucun secret / jeton / salaire n'est indexé ; l'historique des recherches reste sur l'appareil. */

const GS_CATS = ["Pages", "Clients", "Devis", "Factures", "Chantiers", "Contrats", "Interventions", "Tâches", "Réserves", "Fournisseurs", "Sous-traitants", "Commandes", "Livraisons", "Salariés", "Articles", "Matériel", "Documents", "Lignes de devis", "Lignes de facture"];
const GS = { q: "", f: { cat: "", statut: "", periode: "", client: "", chantier: "" }, sort: "pertinence", more: {}, items: [], sel: 0, all: [], remote: [], rtok: 0 };
const GS_REC = "pilot-recherches";
const gsRecent = () => { try { return JSON.parse(localStorage.getItem(GS_REC) || "[]").filter((x) => typeof x === "string").slice(0, 6); } catch (e) { return []; } };
const gsRemember = (q) => { q = String(q || "").trim().slice(0, 60); if (q.length < 2 || /\S+@\S+|\d{9,}/.test(q)) return; try { localStorage.setItem(GS_REC, JSON.stringify([q, ...gsRecent().filter((x) => x !== q)].slice(0, 6))); } catch (e) {} };
const gsForget = () => { try { localStorage.removeItem(GS_REC); } catch (e) {} };

/* ---------- Index ---------- */
function gsIndex() {
  const out = [], cap = 3000;
  const add = (cat, o) => out.push(o);
  const mk = (cat, ico, x, o) => {
    const fields = (o.fields || []).filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== "").map(([n, v]) => [n, String(v)]);
    const all = [o.l, o.ref, o.sub, o.statut, ...fields.map((f) => f[1])].filter(Boolean).join(" ");
    const txt = nrm(all);
    add(cat, { cat, ico: ic[ico] || ic.file, l: o.l || "", ref: o.ref || "", sub: o.sub || "", statut: o.statut || "", date: String(o.date || "").slice(0, 10), go: o.go, client_id: o.client_id || "", chantier_id: o.chantier_id || "", fields, ln: nrm(o.l), rc: nrm(o.ref).replace(/[^a-z0-9]/g, ""), words: [...new Set(txt.split(/[^a-z0-9]+/).filter(Boolean))], txt, tc: txt.replace(/[^a-z0-9]/g, "") });
  };
  const arr = (a) => (a || []).slice(0, cap);
  const cn = (id) => byId(db.clients, id)?.nom || "", hn = (id) => byId(db.chantiers, id)?.nom || "";
  DOMAINS.forEach((d) => d.items.forEach(([k, l, kw]) => { if (navOk(k)) mk("Pages", ic[k] ? k : d.icon, null, { l, sub: d.label, go: k, fields: [["", kw]] }); }));
  if (navOk("clients")) arr(db.clients).forEach((c) => mk("Clients", "clients", c, { l: c.nom || "Client", ref: c.numero || c.code || "", sub: [c.ville, c.email].filter(Boolean).join(" · "), go: `clients/${c.id}`, date: c.created_at, client_id: c.id, fields: [["e-mail", c.email], ["téléphone", c.telephone], ["adresse", c.adresse], ["ville", c.ville], ["code postal", c.code_postal], ["SIRET", c.siret], ["contact", c.contact]] }));
  arr(db.devis).forEach((d) => navOk("devis") && mk("Devis", "devis", d, { l: `${d.numero || "Brouillon"} · ${d.client_nom || cn(d.client_id)}`, ref: d.numero, sub: d.objet || "", statut: d.statut, date: d.date_devis, go: `devis/${d.id}`, client_id: d.client_id, chantier_id: d.chantier_id, fields: [["objet", d.objet], ["chantier", hn(d.chantier_id)], ["notes", d.notes]] }));
  arr(db.factures).forEach((f) => navOk("factures") && mk("Factures", "factures", f, { l: `${f.numero || "Brouillon"} · ${f.client_nom || cn(f.client_id)}`, ref: f.numero, sub: f.objet || "", statut: f.statut_affiche || f.statut, date: f.date_emission || f.created_at, go: `factures/${f.id}`, client_id: f.client_id, chantier_id: f.chantier_id, fields: [["objet", f.objet], ["chantier", hn(f.chantier_id)], ["notes", f.notes]] }));
  arr(db.chantiers).forEach((c) => mk("Chantiers", "chantiers", c, { l: c.nom || "Chantier", sub: [c.client_nom || cn(c.client_id), c.ville].filter(Boolean).join(" · "), statut: c.statut, date: c.date_debut, go: `chantiers/${c.id}`, client_id: c.client_id, chantier_id: c.id, fields: [["adresse", c.adresse], ["ville", c.ville], ["client", c.client_nom || cn(c.client_id)], ["notes", c.notes]] }));
  if (navOk("contrats")) arr(db.contrats).forEach((c) => mk("Contrats", "contrats", c, { l: `${c.numero || "Contrat"} · ${c.libelle || c.objet || ""}`.trim(), ref: c.numero, sub: cn(c.client_id), statut: c.statut, date: c.date_debut, go: "contrats", client_id: c.client_id, fields: [["objet", c.objet], ["libellé", c.libelle]] }));
  if (navOk("interventions")) arr(db.interv).forEach((i) => mk("Interventions", "interventions", i, { l: `${i.numero || "Intervention"} · ${i.motif || i.objet || ""}`.trim(), ref: i.numero, sub: cn(i.client_id), statut: i.statut, date: i.date_prevue || i.date_intervention || i.created_at, go: "interventions", client_id: i.client_id, chantier_id: i.chantier_id, fields: [["motif", i.motif], ["objet", i.objet], ["adresse", i.adresse]] }));
  if (navOk("planning")) arr(db.taches).forEach((t) => mk("Tâches", "planning", t, { l: t.titre || "Tâche", sub: [hn(t.chantier_id), t.assigne].filter(Boolean).join(" · "), statut: t.statut, date: t.echeance, go: "planning", chantier_id: t.chantier_id, fields: [["description", t.description], ["responsable", t.assigne]] }));
  if (navOk("pv")) arr(db.pv?.reserves).forEach((r) => mk("Réserves", "pv", r, { l: r.description || "Réserve", sub: r.localisation || "", statut: r.levee ? "Levée" : "À lever", date: r.date_levee || r.created_at, go: "pv", fields: [["localisation", r.localisation]] }));
  if (navOk("fournisseurs")) arr(db.fournisseurs).forEach((f) => mk("Fournisseurs", "fournisseurs", f, { l: f.nom || "Fournisseur", sub: f.email || "", go: `fournisseurs/${f.id}`, fields: [["e-mail", f.email], ["téléphone", f.telephone], ["adresse", f.adresse], ["SIRET", f.siret]] }));
  if (navOk("soustraitants")) arr(db.sts).forEach((f) => mk("Sous-traitants", "soustraitants", f, { l: f.nom || "Sous-traitant", sub: f.email || f.metier || "", go: "soustraitants", fields: [["e-mail", f.email], ["téléphone", f.telephone], ["métier", f.metier], ["SIRET", f.siret]] }));
  if (navOk("achats")) arr(db.bcs).forEach((b) => mk("Commandes", "achats", b, { l: `${b.numero || "Commande"} · ${byId(db.fournisseurs, b.fournisseur_id)?.nom || ""}`.trim(), ref: b.numero, sub: hn(b.chantier_id), statut: b.statut, date: b.date_commande || b.created_at, go: "achats", chantier_id: b.chantier_id, fields: [["chantier", hn(b.chantier_id)]] }));
  if (navOk("livraisons")) arr(db.livr).forEach((b) => mk("Livraisons", "livraisons", b, { l: `${b.numero || "Livraison"}`, ref: b.numero, sub: hn(b.chantier_id), statut: b.statut, date: b.date_prevue, go: "livraisons", client_id: b.client_id, chantier_id: b.chantier_id, fields: [["adresse", b.adresse]] }));
  if (navOk("equipes")) arr(db.sal).forEach((s) => mk("Salariés", "equipes", s, { l: s.nom || "Salarié", sub: s.poste || "", statut: s.actif === false ? "Inactif" : "", go: "equipes", fields: [["poste", s.poste]] }));
  if (navOk("stocks")) arr(db.sar).forEach((a) => mk("Articles", "stocks", a, { l: a.designation || "Article", ref: a.reference, sub: a.unite || "", go: "stocks", fields: [["référence", a.reference]] }));
  if (navOk("ouvrages")) arr(db.cat).forEach((a) => mk("Articles", "ouvrages", a, { l: a.designation || a.nom || "Ouvrage", ref: a.reference, sub: "Bibliothèque", go: "ouvrages", fields: [["référence", a.reference]] }));
  if (navOk("materiel")) arr(db.mat).forEach((m) => mk("Matériel", "materiel", m, { l: m.nom || "Matériel", ref: m.reference || m.immatriculation, sub: m.marque || "", statut: m.statut, go: "materiel", fields: [["marque", m.marque], ["référence", m.reference]] }));
  if (navOk("documents") && typeof dcAll === "function") { try { dcAll().filter((x) => x.src === "file" || x.src === "compta").slice(0, cap).forEach((x) => mk("Documents", "documents", x, { l: x.nom || "Document", sub: [x.cat, byId(db.chantiers, x.chantier_id)?.nom || byId(db.clients, x.client_id)?.nom].filter(Boolean).join(" · "), date: x.date, go: "documents", client_id: x.client_id, chantier_id: x.chantier_id, fields: [["détail", x.detail]] })); } catch (e) {} }
  return out;
}

/* ---------- Appariement : exact > début > mot > contient > faute de frappe ---------- */
function gsLev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const c = [i]; let m = i;
    for (let j = 1; j <= b.length; j++) { c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (c[j] < m) m = c[j]; }
    if (m > max) return max + 1;
    p = c;
  }
  return p[b.length];
}
function gsScoreTok(e, t, fuzzy) {
  const tc = t.replace(/[^a-z0-9]/g, "");
  let s = 0;
  if (e.rc && tc && e.rc === tc) s = 120;
  else if (e.ln.startsWith(t)) s = 80;
  else if (e.words.some((w) => w.startsWith(t))) s = e.ln.includes(t) ? 60 : 40;
  else if (e.ln.includes(t)) s = 35;
  else if (tc.length >= 3 && e.rc.includes(tc)) s = 50;
  else if (e.txt.includes(t)) s = 20;
  else if (tc.length >= 3 && e.tc.includes(tc)) s = 15;
  else if (fuzzy && t.length >= 4) { const max = t.length >= 8 ? 2 : 1; if (e.words.some((w) => w.length >= 3 && gsLev(t, w.slice(0, t.length + 1), max) <= max || gsLev(t, w, max) <= max)) s = 8; }
  return s;
}
function gsSearch(query) {
  const toks = nrm(query).trim().split(/\s+/).filter(Boolean);
  if (!toks.length) return [];
  const run = (fuzzy) => { const r = []; for (const e of GS.all) { let tot = 0, ok = true; for (const t of toks) { const s = gsScoreTok(e, t, fuzzy); if (!s) { ok = false; break; } tot += s; } if (ok) r.push({ e, s: tot - (e.cat === "Pages" ? 0 : 0) }); } return r; };
  let r = run(false);
  if (r.length < 5 && toks.some((t) => t.length >= 4)) { const seen = new Set(r.map((x) => x.e)); run(true).forEach((x) => { if (!seen.has(x.e)) r.push({ ...x, s: Math.min(x.s, 30) }); }); }
  return r;
}

/* ---------- Affichage ---------- */
const gsMark = (txt, toks) => {
  let h = esc(txt);
  const ts = [...new Set(toks)].filter((t) => t.length >= 1).sort((a, b) => b.length - a.length);
  if (!ts.length) return h;
  const plain = String(txt), f = nrm(plain);
  if (f.length !== plain.length) return h; // accents composés : on n'ose pas décaler les index
  const ranges = [];
  ts.forEach((t) => { let i = f.indexOf(t); while (i >= 0) { ranges.push([i, i + t.length]); i = f.indexOf(t, i + t.length); } });
  if (!ranges.length) return h;
  ranges.sort((a, b) => a[0] - b[0]);
  const m = []; ranges.forEach((r) => { const l = m[m.length - 1]; if (l && r[0] <= l[1]) l[1] = Math.max(l[1], r[1]); else m.push([...r]); });
  let o = "", p = 0; m.forEach(([a, b]) => { o += esc(plain.slice(p, a)) + "<mark>" + esc(plain.slice(a, b)) + "</mark>"; p = b; });
  return o + esc(plain.slice(p));
};
function gsSnippet(e, toks) {
  const hit = e.fields.find(([n, v]) => n && toks.some((t) => nrm(v).includes(t)) && !nrm(e.l).includes(toks[0]));
  if (!hit) return "";
  const v = hit[1], f = nrm(v), i = Math.max(0, f.indexOf(toks.find((t) => f.includes(t))));
  const a = Math.max(0, i - 25), cut = v.slice(a, a + 80);
  return `${esc(hit[0])} : ${a ? "…" : ""}${gsMark(cut, toks)}${a + 80 < v.length ? "…" : ""}`;
}
function gsFiltered(base) {
  const f = GS.f, lim = f.periode ? addDays(today(), -Number(f.periode)) : "";
  return base.filter(({ e }) => (!f.cat || e.cat === f.cat) && (!f.statut || e.statut === f.statut) && (!lim || (e.date && e.date >= lim)) && (!f.client || e.client_id === f.client) && (!f.chantier || e.chantier_id === f.chantier));
}
function gsDraw() {
  const box = $("#cmdl"); if (!box) return;
  const q = GS.q, toks = nrm(q).trim().split(/\s+/).filter(Boolean);
  const bar = $("#cmdf");
  let html = "", items = [];
  if (!toks.length) {
    const rec = gsRecent();
    if (bar) bar.innerHTML = "";
    if (rec.length) html += `<div class="cmd-g">Recherches récentes <button type="button" class="gs-clr" data-gsclr>Effacer</button></div><div class="gs-rec">${rec.map((r) => `<button type="button" class="chip-b" data-gsrec="${esc(r)}">${esc(r)}</button>`).join("")}</div>`;
    const pages = GS.all.filter((x) => x.cat === "Pages").slice(0, 8).map((e) => ({ e, s: 0 }));
    items = pages; html += `<div class="cmd-g">Pages</div>` + pages.map((x, i) => gsRow(x.e, i, toks)).join("");
    box.innerHTML = html; GS.items = items.map((x) => x.e); GS.sel = 0; return;
  }
  const base = gsSearch(q).concat(GS.remote.filter((e) => toks.every((t) => nrm(e.l + " " + e.sub).includes(t))).map((e) => ({ e, s: 15 })));
  // filtres : les listes de choix reflètent les résultats trouvés (hors filtre propre)
  const f = GS.f, opts = (key) => { const sv = f[key]; f[key] = ""; const r = gsFiltered(base); f[key] = sv; return r; };
  const catCount = {}; opts("cat").forEach(({ e }) => (catCount[e.cat] = (catCount[e.cat] || 0) + 1));
  const statuts = [...new Set(opts("statut").map((x) => x.e.statut).filter(Boolean))].sort();
  const cls = [...new Set(opts("client").map((x) => x.e.client_id).filter(Boolean))].map((id) => [id, byId(db.clients, id)?.nom || ""]).filter((x) => x[1]).sort((a, b) => a[1].localeCompare(b[1]));
  const chs = [...new Set(opts("chantier").map((x) => x.e.chantier_id).filter(Boolean))].map((id) => [id, byId(db.chantiers, id)?.nom || ""]).filter((x) => x[1]).sort((a, b) => a[1].localeCompare(b[1]));
  const sel = (k, l, o) => `<select data-gsf="${k}" aria-label="${l}"><option value="">${l}</option>${o.map(([v, n]) => `<option value="${esc(v)}"${f[k] === v ? " selected" : ""}>${esc(n)}</option>`).join("")}</select>`;
  const act = Object.values(f).some(Boolean);
  if (bar) bar.innerHTML = `<div class="gs-cats">${[["", "Tout", Object.values(catCount).reduce((a, b) => a + b, 0)], ...GS_CATS.filter((c) => catCount[c]).map((c) => [c, c, catCount[c]])].map(([k, l, n]) => `<button type="button" class="chip-b${f.cat === k ? " on" : ""}" data-gscat="${esc(k)}">${esc(l)} <small>${n}</small></button>`).join("")}</div>
    <div class="gs-sel">${sel("statut", "Statut", statuts.map((s) => [s, s]))}${sel("periode", "Période", [["7", "7 derniers jours"], ["30", "30 derniers jours"], ["365", "12 derniers mois"]])}${cls.length ? sel("client", "Client", cls) : ""}${chs.length ? sel("chantier", "Chantier", chs) : ""}
      <select data-gsort aria-label="Trier"><option value="pertinence"${GS.sort === "pertinence" ? " selected" : ""}>Pertinence</option><option value="recent"${GS.sort === "recent" ? " selected" : ""}>Plus récent</option><option value="az"${GS.sort === "az" ? " selected" : ""}>A → Z</option></select>
      ${act ? `<button type="button" class="chip-b" data-gsreset>Effacer les filtres</button>` : ""}</div>`;
  let r = gsFiltered(base);
  const sorter = GS.sort === "recent" ? (a, b) => String(b.e.date).localeCompare(String(a.e.date)) : GS.sort === "az" ? (a, b) => a.e.l.localeCompare(b.e.l) : (a, b) => b.s - a.s || GS_CATS.indexOf(a.e.cat) - GS_CATS.indexOf(b.e.cat);
  r.sort(sorter);
  if (!r.length) {
    const alt = act ? "Essayez d'effacer les filtres." : "Essayez moins de lettres, sans accent, ou un numéro de devis, de facture ou de chantier.";
    box.innerHTML = `<p class="cmd-e">Aucun résultat pour « ${esc(q)} ».<br><small>${alt}</small></p>${GS.pending ? `<p class="cmd-e"><small>Recherche dans les lignes en cours…</small></p>` : ""}`;
    GS.items = []; return;
  }
  const cats = GS.sort === "pertinence" && !f.cat ? GS_CATS.filter((c) => r.some((x) => x.e.cat === c)) : [f.cat || "Résultats"];
  // groupes : par catégorie, la catégorie la plus pertinente en premier
  if (GS.sort === "pertinence" && !f.cat) cats.sort((a, b) => Math.max(...r.filter((x) => x.e.cat === a).map((x) => x.s)) - Math.max(...r.filter((x) => x.e.cat === b).map((x) => x.s)) || GS_CATS.indexOf(a) - GS_CATS.indexOf(b)).reverse();
  cats.forEach((c) => {
    const list = GS.sort === "pertinence" && !f.cat ? r.filter((x) => x.e.cat === c) : r;
    const lim = GS.more[c] ? 40 : f.cat ? 15 : 4, shown = list.slice(0, lim);
    html += `<div class="cmd-g">${esc(c)} <small>${list.length}</small></div>`;
    shown.forEach((x) => { html += gsRow(x.e, items.length, toks); items.push(x); });
    if (list.length > shown.length) html += `<button type="button" class="gs-more" data-gsmore="${esc(c)}">Voir tout (${list.length})</button>`;
  });
  if (GS.pending) html += `<p class="cmd-e"><small>Recherche dans les lignes…</small></p>`;
  else if (GS.partial) html += `<p class="cmd-e"><small>Recherche dans les lignes : résultats partiels (30 premiers par type). Précisez votre recherche pour affiner.</small></p>`;
  box.innerHTML = html; GS.items = items.map((x) => x.e); GS.sel = 0;
}
function gsRow(e, i, toks) {
  const sn = toks.length ? gsSnippet(e, toks) : "";
  const meta = [e.cat === "Pages" ? e.sub : e.cat, e.ref && !nrm(e.l).includes(nrm(e.ref)) ? e.ref : "", e.cat !== "Pages" ? e.sub : "", e.date ? D(e.date) : ""].filter(Boolean).map(esc).join(" · ");
  return `<button class="cmd-i" role="option" data-ci="${i}" aria-selected="${i === 0}">${svg(e.ico)}<span><b>${gsMark(e.l, toks)}</b><small>${meta}${e.statut ? ` · ${chip(e.statut)}` : ""}</small>${sn ? `<small class="gs-sn">${sn}</small>` : ""}</span></button>`;
}
let gsTimer = 0, gsRTimer = 0;
async function gsRemoteLines(q, tok) {
  const toks = nrm(q).trim().split(/\s+/).filter(Boolean);
  const key = [...toks].sort((x, y) => y.length - x.length)[0] || "";
  if (key.length < 3 || !(navOk("devis") || navOk("factures"))) { GS.pending = false; GS.partial = false; return; }
  // le serveur filtre sur le mot le plus long (brut et sans accents) ; tous les mots sont revérifiés ici
  const raw = q.trim().split(/\s+/).sort((x, y) => y.length - x.length)[0].replace(/[,()%*\\]/g, " ").trim();
  const pat = [...new Set([raw, key])].filter((x) => x.length >= 3).map((x) => `designation.ilike.%${x}%`).join(",");
  const LIM = 30; let partial = false;
  const get = async (tbl, fk, parentTbl, cat, route, parent, nav) => {
    if (!navOk(nav)) return [];
    // le document parent est joint côté serveur : une ligne est retrouvée même si son document n'est pas chargé dans le navigateur
    let r = await sb.from(tbl).select(`${fk},designation,${parentTbl}(id,numero,statut,client_id,chantier_id,date_${nav === "devis" ? "devis" : "emission"})`).or(pat).limit(LIM);
    if (r.error) r = await sb.from(tbl).select(`${fk},designation`).or(pat).limit(LIM);
    if (r.error) return [];
    if ((r.data || []).length >= LIM) partial = true;
    return (r.data || []).filter((l) => { const t = nrm(l.designation); return toks.every((w) => t.includes(w)); }).map((l) => {
      const d = (l[parentTbl] && l[parentTbl].id ? l[parentTbl] : null) || byId(parent, l[fk]);
      if (!d) return null;
      const dl = byId(parent, l[fk]) || {}, cl = d.client_nom || dl.client_nom || byId(db.clients, d.client_id)?.nom || "";
      return { cat, ico: ic[nav] || ic.file, l: l.designation || "", ref: d.numero || "", sub: `${d.numero || "Brouillon"}${cl ? " · " + cl : ""}`, statut: dl.statut_affiche || d.statut || "", date: String(d.date_devis || d.date_emission || dl.date_devis || dl.date_emission || "").slice(0, 10), go: `${route}/${d.id}`, client_id: d.client_id || "", chantier_id: d.chantier_id || "", fields: [], ln: nrm(l.designation), rc: "", words: [], txt: nrm(l.designation), tc: "" };
    }).filter(Boolean);
  };
  try {
    const res = [...(await get("devis_lignes", "devis_id", "devis", "Lignes de devis", "devis", db.devis, "devis")), ...(await get("factures_lignes", "facture_id", "factures", "Lignes de facture", "factures", db.factures, "factures"))];
    if (tok === GS.rtok) { GS.remote = res; GS.partial = partial; }
  } catch (e) { /* recherche dans les lignes indisponible : le reste fonctionne */ }
  if (tok === GS.rtok) { GS.pending = false; $("#cmdspin")?.setAttribute("hidden", ""); gsDraw(); }
}
function gsOnInput() {
  const q = $("#cmdq").value; GS.q = q;
  clearTimeout(gsTimer); clearTimeout(gsRTimer);
  GS.remote = []; GS.partial = false; GS.rtok++; GS.more = {};
  gsTimer = setTimeout(gsDraw, 120);
  if (nrm(q).trim().length >= 3) { GS.pending = true; $("#cmdspin")?.removeAttribute("hidden"); const tok = GS.rtok; gsRTimer = setTimeout(() => gsRemoteLines(q, tok), 350); } else { GS.pending = false; $("#cmdspin")?.setAttribute("hidden", ""); }
}

/* ---------- Palette ---------- */
function navSearchOpen() {
  if ($("#cmdk")) return navSearchClose();
  const el = document.createElement("div");
  el.id = "cmdk"; el.className = "cmdk";
  el.innerHTML = `<div class="cmd-box gs" role="dialog" aria-modal="true" aria-label="Recherche"><div class="cmd-in">${svg(ic.search)}<input id="cmdq" type="search" autocomplete="off" spellcheck="false" placeholder="Rechercher un client, un devis, une facture, un chantier, un document…" aria-label="Recherche globale"><span id="cmdspin" class="gs-spin" hidden aria-label="Chargement"></span><button type="button" class="ib gs-x" data-gsx aria-label="Fermer">${svg(ic.x)}</button></div><div id="cmdf" class="gs-f"></div><div class="cmd-l" id="cmdl" role="listbox"></div><div class="cmd-f">↑↓ naviguer · Entrée ouvrir · Échap fermer</div></div>`;
  document.body.appendChild(el);
  el.addEventListener("mousedown", (e) => { if (e.target === el) navSearchClose(); });
  const inp = $("#cmdq");
  GS.all = gsIndex(); GS.remote = []; GS.pending = false;
  inp.value = GS.q || "";
  const pick = (i) => { const x = GS.items[i]; if (!x) return; gsRemember(GS.q); navSearchClose(); go(x.go); };
  const mark = () => $$("#cmdl .cmd-i").forEach((b, i) => { b.setAttribute("aria-selected", String(i === GS.sel)); if (i === GS.sel) b.scrollIntoView({ block: "nearest" }); });
  inp.addEventListener("input", gsOnInput);
  inp.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); GS.sel = Math.min(GS.items.length - 1, GS.sel + 1); mark(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); GS.sel = Math.max(0, GS.sel - 1); mark(); }
    else if (e.key === "Enter") { e.preventDefault(); pick(GS.sel); }
    else if (e.key === "Escape") { e.preventDefault(); navSearchClose(); }
  });
  GS.escFn = (e) => { if (e.key === "Escape") { e.preventDefault(); navSearchClose(); } }; // Échap ferme même si le focus a quitté le champ
  document.addEventListener("keydown", GS.escFn);
  el.addEventListener("click", (e) => {
    const t = e.target;
    const b = t.closest("[data-ci]"); if (b) return pick(+b.dataset.ci);
    if (t.closest("[data-gsx]")) return navSearchClose();
    const c = t.closest("[data-gscat]"); if (c) { GS.f.cat = c.dataset.gscat; return gsDraw(); }
    const m = t.closest("[data-gsmore]"); if (m) { GS.more[m.dataset.gsmore] = true; return gsDraw(); }
    if (t.closest("[data-gsreset]")) { GS.f = { cat: "", statut: "", periode: "", client: "", chantier: "" }; return gsDraw(); }
    if (t.closest("[data-gsclr]")) { gsForget(); return gsDraw(); }
    const r = t.closest("[data-gsrec]"); if (r) { inp.value = r.dataset.gsrec; return gsOnInput(); }
  });
  el.addEventListener("change", (e) => {
    const s = e.target.closest("[data-gsf]"); if (s) { GS.f[s.dataset.gsf] = s.value; return gsDraw(); }
    if (e.target.closest("[data-gsort]")) { GS.sort = e.target.value; gsDraw(); }
  });
  gsDraw(); inp.focus(); inp.select();
  if (nrm(GS.q).trim().length >= 3) gsOnInput();
}
function navSearchClose() { if (GS.escFn) { document.removeEventListener("keydown", GS.escFn); GS.escFn = null; } clearTimeout(gsTimer); clearTimeout(gsRTimer); GS.rtok++; $("#cmdk")?.remove(); } // la recherche (texte + filtres) est conservée pour la réouverture

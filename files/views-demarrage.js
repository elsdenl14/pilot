/* Prise en main : checklist « Premiers pas », visite guidée, menu simplifié, écrans vides avec bouton, raccourcis « et maintenant ? ».
   Module additif : il n'écrase aucune fonction existante (il enveloppe V.home). Les préférences sont gardées dans la table prefs
   (si elle existe) et, de toute façon, dans le navigateur (localStorage). */

const DEM_LS = "pilot-dem-";
const demLsGet = (k) => { try { return JSON.parse(localStorage.getItem(DEM_LS + k) || "null"); } catch (e) { return null; } };
const demLsSet = (k, v) => { try { localStorage.setItem(DEM_LS + k, JSON.stringify(v)); } catch (e) {} };
const DEM_C = {}; // valeurs choisies pendant cette session : prioritaires (la sauvegarde distante est asynchrone)
function demGet(k, def) {
  if (k in DEM_C) return DEM_C[k];
  let v;
  try { v = typeof prefGet === "function" ? prefGet("dem_" + k, undefined) : undefined; } catch (e) {}
  if (v === undefined || v === null) v = demLsGet(k);
  return v === undefined || v === null ? def : v;
}
function demSet(k, v) {
  DEM_C[k] = v;
  demLsSet(k, v);
  try { if (typeof prefSet === "function") Promise.resolve(prefSet("dem_" + k, v)).catch(() => {}); } catch (e) {}
}

/* ---------- Étapes de la checklist (cochées automatiquement d'après les données) ---------- */
const demSteps = () => [
  { id: "ent", t: "Renseigner votre entreprise", d: "Nom, SIRET, adresse : ils apparaissent sur vos devis et factures.", ok: !!(db.ent && db.ent.nom && (db.ent.siret || db.ent.adresse)), btn: "Compléter", go: "params" },
  { id: "cli", t: "Ajouter un client", d: "Une fiche suffit pour commencer : un nom et un e-mail.", ok: db.clients.length > 0, btn: "Ajouter un client", act: "clientNew" },
  { id: "dev", t: "Créer un devis", d: "L'éditeur ressemble à un vrai document : remplissez-le comme sur papier.", ok: db.devis.length > 0, btn: "Créer un devis", act: "devisNew" },
  { id: "env", t: "Envoyer un devis au client", d: "Par lien ou par e-mail, depuis la fiche du devis.", ok: db.devis.some((d) => d.statut && d.statut !== "Brouillon") || (db.partages || []).length > 0, btn: "Voir mes devis", go: "devis" },
  { id: "cha", t: "Créer un chantier", d: "Il regroupe devis, factures, dépenses et planning.", ok: db.chantiers.length > 0, btn: "Créer un chantier", act: "chantierNew" },
  { id: "fac", t: "Émettre une facture", d: "Depuis un devis accepté, en un clic.", ok: emises().length > 0, btn: "Voir la facturation", go: "factures" },
  { id: "pai", t: "Enregistrer un paiement", d: "Pour suivre ce qui est encaissé et ce qu'il reste à recevoir.", ok: (db.paiements || []).length > 0, btn: "Voir la facturation", go: "factures" },
];
const demEmpty = () => ["clients", "devis", "factures", "chantiers"].every((k) => !(db[k] || []).length);
const demRO = () => typeof ro !== "undefined" && ro;

function demChecklist() {
  if (demRO()) return "";
  const st = demSteps(), n = st.filter((s) => s.ok).length, tot = st.length, hidden = demGet("hidden", false);
  if (hidden) return "";
  const done = n === tot;
  const next = st.find((s) => !s.ok);
  const rows = st.map((s) => {
    const act = s.act ? `data-act="${s.act}"` : `data-go="${s.go}"`;
    const isNext = next && next.id === s.id;
    return `<li class="${s.ok ? "ok" : ""}${isNext ? " nx" : ""}"><span class="ck" aria-hidden="true">${s.ok ? "✓" : ""}</span>
      <div class="tx"><b>${esc(s.t)}</b>${s.ok ? "" : `<small>${esc(s.d)}</small>`}</div>
      ${s.ok ? "" : `<button type="button" class="btn sm ${isNext ? "" : "o"}" ${act}>${esc(s.btn)}</button>`}</li>`;
  }).join("");
  return `<section class="dem" aria-label="Premiers pas">
    <div class="dh2"><div><h2>${done ? "Bravo, vous avez fait le tour" : "Premiers pas avec Pilot"}</h2>
      <p>${done ? "Votre compte est prêt. Vous pouvez masquer ce bloc, il restera accessible depuis le menu du compte." : `${n} étape${n > 1 ? "s" : ""} sur ${tot} terminée${n > 1 ? "s" : ""}. Chaque étape se coche toute seule.`}</p></div>
      <button type="button" class="btn sm o" data-act="demHide">${done ? "Masquer" : "Plus tard"}</button></div>
    <div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${tot}" aria-valuenow="${n}"><i style="width:${Math.round((n / tot) * 100)}%"></i></div>
    <ol>${rows}</ol></section>`;
}

/* ---------- Menu simplifié ---------- */
const DEM_SIMPLE = ["home", "clients", "devis", "factures", "chantiers", "tresorerie", "params", "support"];
function navSimple() { return demGet("nav", "full") === "simple"; }
function demNavKeep(key) {
  if (!navSimple()) return true;
  const cur = parseHash().name;
  return DEM_SIMPLE.includes(key) || key === cur;
}
function demNavToggleHtml() {
  const s = navSimple();
  return `<button type="button" class="nav demtg" data-act="navMode" title="${s ? "Afficher tous les modules" : "Revenir au menu simplifié"}"><span class="t">${s ? "Afficher tous les modules" : "Menu simplifié"}</span></button>`;
}

/* ---------- Visite guidée ---------- */
const DEM_TOUR = [
  { sel: "#newbtn", t: "Tout se crée ici", d: "Devis, facture, client, chantier… le bouton « + Nouveau » est le raccourci pour créer n'importe quoi." },
  { sel: "#cmdbtn", t: "Tout retrouver en quelques lettres", d: "Tapez un nom de client, un numéro de devis ou une page. Raccourci clavier : Ctrl + K." },
  { sel: "#side", t: "Votre menu", d: "Les modules sont rangés par métier. En bas du menu, vous pouvez afficher ou masquer les modules avancés." },
  { sel: "#av", t: "Votre compte", d: "Retrouvez ici les « Premiers pas » et cette visite guidée quand vous voulez." },
];
let DEM_T = null;
function demTourVisible(s) {
  const el = $(s.sel);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 4 && r.height > 4 ? el : null;
}
function demTourStop(done) {
  if (!DEM_T) return;
  DEM_T.root.remove();
  window.removeEventListener("resize", DEM_T.onr);
  document.removeEventListener("keydown", DEM_T.onk, true);
  DEM_T = null;
  if (done) demSet("tour", true);
}
function demTourShow(i) {
  const steps = DEM_TOUR.filter(demTourVisible);
  if (!steps.length) return demTourStop(true);
  if (i >= steps.length) return demTourStop(true);
  DEM_T.i = i; DEM_T.steps = steps;
  const s = steps[i], el = demTourVisible(s), r = el.getBoundingClientRect(), pad = 4;
  const sp = DEM_T.root.querySelector(".spot"), pop = DEM_T.root.querySelector(".pop");
  Object.assign(sp.style, { left: r.left - pad + "px", top: r.top - pad + "px", width: r.width + pad * 2 + "px", height: r.height + pad * 2 + "px" });
  pop.innerHTML = `<small>${i + 1} / ${steps.length}</small><b>${esc(s.t)}</b><p>${esc(s.d)}</p>
    <div class="ft"><button type="button" class="btn sm o" data-tk="skip">Passer</button><button type="button" class="btn sm" data-tk="next">${i + 1 === steps.length ? "Terminer" : "Suivant"}</button></div>`;
  const pw = Math.min(300, window.innerWidth - 24);
  pop.style.width = pw + "px";
  const ph = pop.offsetHeight || 150;
  let left = r.left, top = r.bottom + 14;
  if (r.width > window.innerWidth * 0.5 || r.height > window.innerHeight * 0.5) { left = r.right + 14; top = r.top + 24; } // grand élément (menu) : à côté
  if (left + pw > window.innerWidth - 12) left = window.innerWidth - pw - 12;
  if (left < 12) left = 12;
  if (top + ph > window.innerHeight - 12) top = Math.max(12, r.top - ph - 14);
  pop.style.left = left + "px"; pop.style.top = top + "px";
  const b = pop.querySelector('[data-tk="next"]'); if (b) b.focus();
}
function demTourStart() {
  if (DEM_T) return;
  const root = document.createElement("div");
  root.className = "demtour"; root.setAttribute("role", "dialog"); root.setAttribute("aria-label", "Visite guidée");
  root.innerHTML = `<div class="spot"></div><div class="pop"></div>`;
  document.body.appendChild(root);
  const onr = () => demTourShow(DEM_T ? DEM_T.i : 0);
  const onk = (e) => { if (e.key === "Escape") { e.stopPropagation(); demTourStop(true); } };
  DEM_T = { root, i: 0, steps: [], onr, onk };
  window.addEventListener("resize", onr);
  document.addEventListener("keydown", onk, true);
  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-tk]");
    if (b) { e.stopPropagation(); b.dataset.tk === "skip" ? demTourStop(true) : demTourShow(DEM_T.i + 1); }
    else if (e.target === root || e.target.classList.contains("spot")) demTourStop(true);
  });
  demTourShow(0);
}

/* ---------- Raccourci « et maintenant ? » après une création ---------- */
function demSuite(kind, id) {
  if (demRO()) return;
  const defs = {
    client: [["Créer un devis pour ce client", "devisNew", "client:" + id], ["Créer un chantier", "chantierNew", "client:" + id]],
    chantier: [["Créer un devis pour ce chantier", "devisNew", "chantier:" + id]],
  }[kind];
  if (!defs) return;
  $("#demsuite")?.remove();
  const el = document.createElement("div");
  el.id = "demsuite"; el.setAttribute("role", "status");
  el.innerHTML = `<span>Et maintenant ?</span>${defs.map((d, i) => `<button type="button" class="btn sm ${i ? "o" : ""}" data-i="${i}">${esc(d[0])}</button>`).join("")}<button type="button" class="x" aria-label="Fermer">×</button>`;
  document.body.appendChild(el);
  const kill = () => el.remove();
  const t = setTimeout(kill, 14000);
  el.addEventListener("click", (e) => {
    clearTimeout(t);
    const b = e.target.closest("button[data-i]");
    kill();
    if (b) { const d = defs[+b.dataset.i]; try { ACT[d[1]]("", d[2]); } catch (err) { console.warn(err); } }
  });
}

/* ---------- Accueil : injection de la checklist + démarrage automatique ---------- */
(function () {
  const base = V.home;
  V.home = function () {
    let h = base.apply(this, arguments);
    try {
      const c = demChecklist();
      if (c && typeof h === "string") {
        const i = h.indexOf('<div class="acc-full">');
        h = i >= 0 ? h.slice(0, i) + c + h.slice(i) : h + c;
      }
      setTimeout(demInit, 0);
    } catch (e) { console.warn(e); }
    return h;
  };
})();
let DEM_INITED = false;
function demInit() {
  if (DEM_INITED || typeof db === "undefined" || !db.clients) return;
  DEM_INITED = true;
  const fresh = demEmpty() && !demRO();
  // Compte neuf : menu simplifié par défaut, une seule fois (le choix de la personne prime ensuite)
  if (fresh && demGet("nav", null) === null) { demSet("nav", "simple"); if (typeof buildSide === "function") buildSide(); }
  if (fresh && !demGet("tour", false) && window.innerWidth >= 700) setTimeout(() => { if (parseHash().name === "home") demTourStart(); }, 600);
}

/* ---------- Écrans vides : un bouton plutôt qu'une phrase ---------- */
const DEM_CTA = {
  clients: ["Ajouter mon premier client", "clientNew"],
  devis: ["Créer mon premier devis", "devisNew"],
  factures: ["Créer ma première facture", "factureNew"],
  chantiers: ["Créer mon premier chantier", "chantierNew"],
  fournisseurs: ["Ajouter un fournisseur", "fournisseurNew"],
};
function demEmptyCtas() {
  if (demRO()) return;
  const cta = DEM_CTA[parseHash().name];
  if (!cta) return;
  $$("#v td.emp:not([data-cta])").forEach((td) => {
    td.dataset.cta = "1";
    if (td.querySelector("button") || /résultat|filtre|recherche|correspond/i.test(td.textContent)) return;
    td.insertAdjacentHTML("beforeend", `<div class="demcta"><button type="button" class="btn" data-act="${cta[1]}">${esc(cta[0])}</button></div>`);
  });
}
(function () {
  const v = document.getElementById("v");
  if (!v || typeof MutationObserver === "undefined") return;
  new MutationObserver(() => { try { demEmptyCtas(); } catch (e) {} }).observe(v, { childList: true, subtree: true });
})();

/* ---------- Actions ---------- */
const demarrageActions = {
  demHide: () => { demSet("hidden", true); render(true); },
  demShow: () => { demSet("hidden", false); if (parseHash().name !== "home") go("home"); else render(true); closePops && closePops(); },
  navMode: () => { demSet("nav", navSimple() ? "full" : "simple"); buildSide(); },
  tourStart: () => { closePops && closePops(); demTourStart(); },
};

/* Envois clients : envoyer des devis, factures et documents dans l'espace du client (un par un ou en lot), avec historique.
   Le client les reçoit dans sa boîte de réception (site « Espace client »). Tables et fonctions : migration_v32.sql.
   Rien n'est dupliqué : les liens et PDF sont ceux de « Envoyer au client » (partages), les fichiers viennent du Centre documentaire. */

const EV = { rows: [], evts: {}, loaded: false, ok: true, sel: new Set(), f: { type: "tout", client: "", etat: "nouveaux", group: "client" } };
const EV_PL = { devis: "Devis", facture: "Factures", document: "Documents" };
const EV_K = { devis: "Devis", facture: "Facture", document: "Document" };

async function evLoad(force) {
  if (EV.loaded && !force) return;
  try {
    EV.rows = await q(sb.from("envois").select("*").order("envoye_at", { ascending: false }).limit(1000));
    const ev = await q(sb.from("envois_evenements").select("envoi_id,kind,at").order("at", { ascending: true }).limit(5000));
    EV.evts = {};
    ev.forEach((x) => (EV.evts[x.envoi_id] ||= []).push(x));
    EV.ok = true;
  } catch (e) { EV.rows = []; EV.evts = {}; EV.ok = false; }
  EV.loaded = true;
}
const evLast = (type, id) => EV.rows.find((r) => r.type === type && r.doc_id === id);
const evStatut = (r) => {
  const e = EV.evts[r.id] || [], has = (k) => e.some((x) => x.kind === k), at = (k) => (e.filter((x) => x.kind === k).pop() || {}).at;
  if (has("telecharge")) return ["Téléchargé", "ok", at("telecharge")];
  if (has("ouvert")) return ["Ouvert", "ok", at("ouvert")];
  if (has("lu")) return ["Lu", "ok", at("lu")];
  return ["Envoyé", "wn", r.envoye_at];
};
const evDT = (d) => (d ? `${D(d)} ${String(d).slice(11, 16)}`.replace(/T/, " ") : "");

/* Tout ce qui peut être envoyé, sous une même forme */
function evCandidates() {
  const out = [], cl = (id) => clientOf(id) || {};
  const push = (o) => { const c = cl(o.client_id); out.push({ ...o, client_nom: c.nom || "", mail: (c.email || "").trim(), last: evLast(o.type, o.id) }); };
  for (const d of db.devis) if (d.client_id && ["Brouillon", "Envoyé", "Accepté"].includes(d.statut)) push({ key: "devis:" + d.id, type: "devis", id: d.id, titre: "Devis " + (d.numero || "(brouillon)"), detail: d.statut, date: d.date_devis, montant: d.montant_ttc, client_id: d.client_id });
  for (const f of db.factures) if (f.client_id && !["Brouillon", "Annulée"].includes(f.statut)) push({ key: "facture:" + f.id, type: "facture", id: f.id, titre: "Facture " + (f.numero || ""), detail: f.statut_affiche || f.statut, date: f.date_emission, montant: f.montant_ttc, client_id: f.client_id });
  for (const x of db.documents || []) if (x.client_id) push({ key: "document:" + x.id, type: "document", id: x.id, titre: x.nom, detail: x.categorie || "Document", date: String(x.created_at || "").slice(0, 10), montant: null, client_id: x.client_id });
  return out.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
}
const evVisible = () => {
  const f = EV.f;
  return evCandidates().filter((c) => (f.type === "tout" || c.type === f.type) && (!f.client || c.client_id === f.client) && (f.etat === "tous" || (f.etat === "nouveaux" ? !c.last : !!c.last)));
};

V.envois = async () => {
  await evLoad();
  const tab = ST.tab.envois || "envoyer";
  const head = (body) => page("Envois clients", "Envoyez vos devis, factures et documents dans l'espace de vos clients, un par un ou en lot, et suivez s'ils les ont lus.", "", tabs("envois", [["envoyer", "À envoyer"], ["historique", "Historique"]], tab) + body);
  if (!EV.ok) return head(card("", `<p class="emp" style="padding:18px;margin:0;color:var(--mut)">Pour activer les envois dans l'espace client, exécutez <b>migration_v32.sql</b> dans Supabase (SQL Editor), puis rechargez la page.</p>`));
  return tab === "historique" ? head(evHistoryHtml()) : head(evSendHtml());
};

const evGK = (c) => (EV.f.group === "client" ? c.client_nom || "Sans client" : EV.f.group === "type" ? (c.type === "document" ? c.detail || "Documents" : EV_PL[c.type]) : "");
const evGKh = (r) => (EV.f.group === "client" ? (clientOf(r.client_id) || {}).nom || "Sans client" : EV.f.group === "type" ? EV_PL[r.type] : "");
/* Un tableau par groupe (client ou type), ou un seul tableau en liste simple */
function evTables(items, headers, empty, withSel) {
  if (EV.f.group === "aucun" || !items.length) return card("", tbl(headers, items.map((x) => x.row), empty));
  const g = {}; items.forEach((x) => (g[x.g] ||= []).push(x));
  const order = EV.f.group === "type" ? ["Devis", "Factures"] : [];
  const keys = Object.keys(g).sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b));
  return keys.map((k) => card(`${esc(k)} <span class="mut" style="font-weight:400">· ${g[k].length}</span>`, tbl(headers, g[k].map((x) => x.row), ""), withSel ? btn("Tout cocher", "evGrp", encodeURIComponent(k), "", "o sm") : "")).join("");
}
function evFilterBar(withEtat) {
  const f = EV.f, chip1 = (k, v, l) => `<button type="button" class="fchip" data-act="evF" data-id="${k}" data-arg="${v}" aria-pressed="${f[k] === v}">${l}</button>`;
  const clients = [...db.clients].sort((a, b) => String(a.nom).localeCompare(String(b.nom)));
  return `<div class="cb" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
    ${chip1("type", "tout", "Tout")}${chip1("type", "devis", "Devis")}${chip1("type", "facture", "Factures")}${chip1("type", "document", "Documents")}
    ${withEtat ? `<span class="mut" style="margin-left:6px">|</span>${chip1("etat", "nouveaux", "Jamais envoyés")}${chip1("etat", "envoyes", "Déjà envoyés")}${chip1("etat", "tous", "Tous")}` : ""}
    <span class="mut" style="margin-left:6px">Classer par</span>${chip1("group", "client", "Client")}${chip1("group", "type", "Type de document")}${chip1("group", "aucun", "Liste simple")}
    <select data-chg="evFClient" aria-label="Client" style="margin-left:auto;max-width:220px"><option value="">Tous les clients</option>${clients.map((c) => `<option value="${esc(c.id)}"${f.client === c.id ? " selected" : ""}>${esc(c.nom)}</option>`).join("")}</select></div>`;
}

function evSendHtml() {
  const list = evVisible(), all = evCandidates();
  const prets = all.filter((c) => !c.last && c.mail).length, sansMail = new Set(all.filter((c) => !c.mail).map((c) => c.client_id)).size;
  const rows = list.map((c) => {
    const st = c.last ? `<span class="chip ok">${evStatut(c.last)[0]}</span><small>${D(c.last.envoye_at)}</small>` : `<span class="chip n">Jamais envoyé</span>`;
    const cb = c.mail ? `<input type="checkbox" data-chg="evTog" value="${esc(c.key)}" ${EV.sel.has(c.key) ? "checked" : ""} aria-label="Sélectionner ${esc(c.titre)}">` : `<span class="chip wn" title="Ajoutez l'e-mail dans la fiche client">E-mail manquant</span>`;
    return { t: `${c.titre} ${c.client_nom}`, c: [cb, `<strong>${esc(c.titre)}</strong><small>${esc(c.detail)}</small>`, esc(c.client_nom), D(c.date), c.montant != null ? `<span class="num">${E2(c.montant)}</span>` : "", st] };
  });
  const n = EV.sel.size;
  const items = list.map((c, i) => ({ g: evGK(c), row: rows[i] }));
  return strip([["Prêts à envoyer", prets, "jamais envoyés, client avec e-mail"], ["Clients sans e-mail", sansMail, sansMail ? "à compléter dans la fiche" : "", sansMail ? "wn" : ""], ["Envois au total", EV.rows.length, ""]])
    + card("", evFilterBar(true) + searchBar("Rechercher un document ou un client…", `${list.length}`)
      + `<div class="cb" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;border-top:1px solid var(--line2)">${btn("Tout sélectionner", "evAll", "", "", "o sm")}${btn("Désélectionner", "evNone", "", "", "o sm")}<span class="mut" id="evCount" style="margin-left:6px">${n} sélectionné${n > 1 ? "s" : ""}</span><span style="margin-left:auto">${btn(n ? `Envoyer (${n})` : "Envoyer", "evSendSel", "", "", "")}</span></div>`)
    + evTables(items, ["", "Document", "Client", "Date", { h: "Montant TTC", r: 1 }, "Dans l'espace client"], "Rien à envoyer avec ces filtres. Les devis, factures émises et fichiers rattachés à un client apparaissent ici.", true)
    + `<p class="note">Le client reçoit le document dans son compte (même adresse e-mail que dans sa fiche) et peut le lire, le classer et l'archiver. Son espace est ouvert automatiquement au premier envoi.</p>`;
}

function evHistoryHtml() {
  const f = EV.f;
  const list = EV.rows.filter((r) => (f.type === "tout" || r.type === f.type) && (!f.client || r.client_id === f.client));
  const lus = list.filter((r) => evStatut(r)[0] !== "Envoyé").length, now = Date.now();
  const lents = list.filter((r) => evStatut(r)[0] === "Envoyé" && now - new Date(r.envoye_at).getTime() > 7 * 864e5).length;
  const rows = list.map((r) => { const [s, k, at] = evStatut(r), c = clientOf(r.client_id) || {};
    return { act: "evOpen", id: r.id, t: `${r.titre} ${c.nom || ""}`, c: [evDT(r.envoye_at), `<strong>${esc(r.titre)}</strong><small>${EV_K[r.type]}${r.message ? " · avec message" : ""}</small>`, esc(c.nom || ""), r.montant_ttc != null ? `<span class="num">${E2(r.montant_ttc)}</span>` : "", `<span class="chip ${k}">${s}</span>${s !== "Envoyé" ? `<small>${evDT(at)}</small>` : ""}`] }; });
  const items = list.map((r, i) => ({ g: evGKh(r), row: rows[i] }));
  return strip([["Envois", list.length, ""], ["Lus ou ouverts", lus, list.length ? Math.round((lus / list.length) * 100) + " %" : ""], ["Sans réaction > 7 j", lents, lents ? "à relancer" : "", lents ? "wn" : ""]])
    + card("", evFilterBar(false) + searchBar("Rechercher un envoi ou un client…", `${list.length}`))
    + evTables(items, ["Envoyé le", "Document", "Client", { h: "Montant TTC", r: 1 }, "Statut"], "Aucun envoi pour le moment. Utilisez l'onglet « À envoyer ».", false);
}

/* ---------- Envoi ---------- */
async function evEnsureLink(K, id) {
  let p = partageOf(id);
  if (p && !p.revoque_at && p.pdf_path) return p.token;
  const bytes = await docPdfBytes(K, id);
  if (p && p.revoque_at) await q(sb.from("partages").update({ revoque_at: null }).eq("token", p.token));
  if (!p) p = await q(sb.from("partages").insert({ type: K, doc_id: id }).select("token").single());
  const path = `${uid}/${p.token}.pdf`;
  const up = await sb.storage.from("partages").upload(path, new Blob([bytes], { type: "application/pdf" }), { upsert: true, contentType: "application/pdf" });
  if (up.error) throw up.error;
  await q(sb.from("partages").update({ pdf_path: path }).eq("token", p.token));
  return p.token;
}
function evConfirm(keys, title) {
  if (!guard() || !keys.length) return;
  const items = evCandidates().filter((c) => keys.includes(c.key)), noMail = items.filter((c) => !c.mail), ok = items.filter((c) => c.mail);
  const clients = new Set(ok.map((c) => c.client_id)).size, deja = ok.filter((c) => c.last).length;
  modal(title || "Envoyer dans l'espace client", `<p style="margin:0 0 8px"><b>${ok.length}</b> document${ok.length > 1 ? "s" : ""} pour <b>${clients}</b> client${clients > 1 ? "s" : ""}. Chacun le recevra dans son espace, sur son adresse e-mail enregistrée.</p>
    ${deja ? `<p class="badge-warn" style="margin:0 0 8px">${deja} document${deja > 1 ? "s ont" : " a"} déjà été envoyé${deja > 1 ? "s" : ""} : le client recevra un nouvel envoi.</p>` : ""}
    ${noMail.length ? `<p class="badge-warn" style="margin:0 0 8px">${noMail.length} ignoré${noMail.length > 1 ? "s" : ""} : client sans e-mail.</p>` : ""}
    ${fld({ k: "message", l: "Message pour le client (facultatif)", t: "textarea", rows: 3, r: 0, ph: "Bonjour, voici votre document…" })}`, {
    submit: `Envoyer (${ok.length})`,
    onSubmit: async (v, api) => { if (!ok.length) return api.error("Aucun document à envoyer."); await evDo(ok, v.message, api); },
  });
}
async function evDo(items, message, api) {
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const c = items[i]; api.error(`Préparation ${i + 1} / ${items.length}…`);
    out.push({ type: c.type, id: c.id, token: c.type === "document" ? null : await evEnsureLink(c.type, c.id) });
  }
  api.error("Envoi…");
  const { data, error } = await sb.rpc("envoyer_au_client", { p_items: out, p_message: message || null });
  if (error) throw error;
  for (const c of items) if (c.type === "devis" && c.detail === "Brouillon") { try { await q(sb.from("devis").update({ statut: "Envoyé" }).eq("id", c.id)); } catch (e) { /* statut inchangé */ } }
  api.close(); EV.sel.clear(); EV.loaded = false;
  const sk = (data && data.ignores) || [];
  toast(`${data.envoyes} document${data.envoyes > 1 ? "s" : ""} envoyé${data.envoyes > 1 ? "s" : ""} dans l'espace client.${sk.length ? ` ${sk.length} ignoré${sk.length > 1 ? "s" : ""} (${esc(sk[0].raison)}).` : ""}`, sk.length ? "dn" : "ok");
  await refresh();
}

/* ---------- Détail d'un envoi ---------- */
async function evOpenRow(id) {
  const r = EV.rows.find((x) => x.id === id); if (!r) return;
  const c = clientOf(r.client_id) || {}, ev = EV.evts[id] || [], L = { envoye: "Envoyé dans l'espace client", lu: "Lu par le client", ouvert: "Document ouvert", telecharge: "Fichier téléchargé" };
  const p = r.token ? db.partages.find((x) => x.token === r.token) : null;
  modal(esc(r.titre), `<dl class="kv"><dt>Client</dt><dd>${esc(c.nom || "")}${c.email ? ` · ${esc(c.email)}` : ""}</dd><dt>Envoyé le</dt><dd>${evDT(r.envoye_at)}</dd>${r.montant_ttc != null ? `<dt>Montant</dt><dd>${E2(r.montant_ttc)} TTC</dd>` : ""}${p ? `<dt>Consultations en ligne</dt><dd>${p.nb_vues || 0}${p.derniere_vue_at ? " · dernière le " + evDT(p.derniere_vue_at) : ""}</dd>` : ""}</dl>
    ${r.message ? `<p class="note" style="margin:8px 0">Message : ${esc(r.message)}</p>` : ""}
    <div class="sect-t" style="margin-top:12px">Historique</div>${ev.map((x) => `<div class="row"><div><b>${L[x.kind] || esc(x.kind)}</b><small>${evDT(x.at)}</small></div></div>`).join("") || `<p class="mut">Aucun événement.</p>`}`, { submit: false, wide: true,
    onMount: (m, api) => { $(".mc", m).insertAdjacentHTML("beforeend", `<div class="fa"><button type="button" class="btn o" id="evRe">Renvoyer</button></div>`); $("#evRe", m).onclick = () => { api.close(); evConfirm([r.type + ":" + r.doc_id], "Renvoyer dans l'espace client"); }; } });
}

const evActions = {
  evF: (k, v) => { EV.f[k] = v; return render(true); },
  evFClient: (v) => { EV.f.client = v; return render(true); },
  evTog: (v, _, el) => { if (el.checked) EV.sel.add(v); else EV.sel.delete(v); const n = EV.sel.size, c = document.getElementById("evCount"); if (c) c.textContent = `${n} sélectionné${n > 1 ? "s" : ""}`; const b = document.querySelector('[data-act="evSendSel"]'); if (b) b.textContent = n ? `Envoyer (${n})` : "Envoyer"; },
  evAll: () => { evVisible().filter((c) => c.mail).forEach((c) => EV.sel.add(c.key)); return render(true); },
  evNone: () => { EV.sel.clear(); return render(true); },
  evSendSel: () => { if (!EV.sel.size) return toast("Cochez au moins un document.", "dn"); evConfirm([...EV.sel]); },
  evSendOne: (id, K) => evConfirm([K + ":" + id]),
  evGrp: (g) => { const k = decodeURIComponent(g); evVisible().filter((c) => c.mail && evGK(c) === k).forEach((c) => EV.sel.add(c.key)); return render(true); },
  evSendChoice: (id, K) => {
    if (!guard()) return;
    const d = byId(K === "devis" ? db.devis : db.factures, id); if (!d) return;
    const c = clientOf(d.client_id) || {}, mail = (c.email || "").trim(), linkOk = K === "facture" || ["Brouillon", "Envoyé"].includes(d.statut);
    modal(`Envoyer ${K === "devis" ? "le devis" : "la facture"} ${esc(d.numero || "")}`, `<div class="evch">
      <button type="button" class="evopt" data-m="espace"${mail ? "" : " disabled"}><b>Dans l'espace client</b><span>${mail ? `Le document arrive dans le compte de ${esc(c.nom)} (${esc(mail)}), avec suivi : envoyé, lu, ouvert.` : "Ajoutez d'abord l'adresse e-mail du client dans sa fiche."}</span></button>
      ${linkOk ? `<button type="button" class="evopt" data-m="lien"><b>Par lien ou e-mail</b><span>Crée une page sécurisée à copier ou à envoyer par e-mail. Le client n'a pas besoin de compte.</span></button>` : ""}</div>`, {
      submit: false, cancel: "Fermer",
      onMount: (m, api) => { m.querySelectorAll(".evopt").forEach((b) => (b.onclick = () => { api.close(); if (b.dataset.m === "espace") evConfirm([K + ":" + id]); else ACT[K === "devis" ? "devisSend" : "factureSend"](id); })); } });
  },
  evOpen: (id) => evOpenRow(id),
  evForClient: (cid) => { EV.f = { type: "tout", client: cid, etat: "tous" }; ST.tab.envois = "envoyer"; go("envois"); },
};

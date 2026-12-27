/* Accueil dynamique : « Risques et problèmes » (ce qui peut mal tourner) et « Actualité » (ce qui vient de se passer).
   Ne lit que les données déjà chargées dans Pilot. Les deux blocs s'ajoutent à l'accueil et se masquent via « Personnaliser ». */
function acdAgo(iso) {
  const t = new Date(iso).getTime(); if (!t) return "";
  const m = Math.round((Date.now() - t) / 6e4);
  if (m < 1) return "à l'instant"; if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60); if (h < 24) return `il y a ${h} h`;
  const d = Math.round(h / 24); return d < 30 ? `il y a ${d} j` : D(String(iso).slice(0, 10));
}
function homeRisques(c) {
  const t = today(), out = [], add = (lv, titre, detail, go, montant) => out.push({ lv, titre, detail, go, montant: montant || 0, score: { u: 3, i: 2, s: 1 }[lv] });
  if (permOk("ventes")) {
    const late = enRetard().filter((f) => daysBetween(f.echeance, t) > 30);
    if (late.length) add("u", `${late.length} facture${late.length > 1 ? "s" : ""} impayée${late.length > 1 ? "s" : ""} depuis plus de 30 jours`, "Relancez ou proposez un échéancier avant que la créance ne vieillisse.", "factures", sum(late, (f) => f.reste));
    const old = db.devis.filter((d) => d.statut === "Envoyé" && d.date_devis && daysBetween(d.date_devis, t) > 15);
    if (old.length) add("i", `${old.length} devis sans réponse depuis plus de 15 jours`, "Un appel de relance double souvent les chances de signature.", "devis", sum(old, (d) => d.montant_ttc));
    const nomail = new Set(ouvertes().filter((f) => { const cl = clientOf(f.client_id); return cl && !(cl.email || "").trim(); }).map((f) => f.client_id)).size;
    if (nomail) add("s", `${nomail} client${nomail > 1 ? "s" : ""} sans e-mail`, "Impossible de leur envoyer une facture dans leur espace tant que l'adresse manque.", "clients");
  }
  if (permOk("banque") && tresorerie() < 0) add("u", "Trésorerie estimée négative", "Les décaissements dépassent les encaissements : vérifiez les échéances à venir.", "tresorerie", tresorerie());
  if (permOk("achats")) { const lt = c.aPayer.filter((x) => x.echeance && x.echeance < t); if (lt.length) add("i", `${lt.length} facture${lt.length > 1 ? "s" : ""} fournisseur en retard de paiement`, "Risque de blocage de livraison ou de pénalités.", "depenses", -sum(lt, (x) => x.montant_ttc)); }
  if (typeof chDashData === "function") db.chantiers.filter((x) => x.statut !== "Terminé").forEach((ch) => {
    let d; try { d = chDashData(ch); } catch (e) { return; }
    const top = d.alerts.filter((a) => a.lv !== "n")[0]; if (d.rank >= 2 && top) add(d.rank === 3 ? "u" : "i", `Chantier ${ch.nom}`, `${top.t} · ${top.d}`, `chantiers/${ch.id}`);
  });
  if (typeof EV !== "undefined" && EV.loaded && EV.ok) {
    const lim = Date.now() - 7 * 864e5, nl = EV.rows.filter((r) => new Date(r.envoye_at).getTime() < lim && !(EV.evts[r.id] || []).some((e) => e.kind !== "envoye")).length;
    if (nl) add("s", `${nl} document${nl > 1 ? "s" : ""} envoyé${nl > 1 ? "s" : ""} au client jamais ouvert${nl > 1 ? "s" : ""}`, "Envoyés il y a plus de 7 jours : une relance par téléphone peut aider.", "envois");
  }
  out.sort((a, b) => b.score - a.score);
  const n = { u: out.filter((x) => x.lv === "u").length, i: out.filter((x) => x.lv === "i").length, s: out.filter((x) => x.lv === "s").length };
  return card("Risques et problèmes", out.length ? out.slice(0, 7).map(prioRow).join("") : `<div class="allgood"><b>Aucun risque détecté.</b>Trésorerie, créances, chantiers et fournisseurs sont dans les clous.</div>`,
    out.length ? `<div class="sum-lv"><span><b>${n.u}</b> urgent${n.u > 1 ? "s" : ""}</span><span><b>${n.i}</b> important${n.i > 1 ? "s" : ""}</span><span><b>${n.s}</b> à suivre</span></div>` : "");
}
function homeActu() {
  if (typeof evLoad === "function" && typeof EV !== "undefined" && !EV.loaded && !EV.tried) { EV.tried = true; evLoad().then(() => { if (location.hash === "" || location.hash === "#/" || location.hash.startsWith("#/home")) render(true); }); }
  const lim = Date.now() - 30 * 864e5, it = [], add = (at, k, t, s, go) => { if (at && new Date(at).getTime() > lim) it.push({ at, k, t, s, go }); };
  const ventes = permOk("ventes");
  if (ventes) {
    db.partages.forEach((p) => { const d = linkDoc(p), go = (p.type === "devis" ? "devis/" : "factures/") + p.doc_id;
      if (p.accepte_at) add(p.accepte_at, "ok", `${d.label} accepté`, `${d.client}${p.accepte_par ? " · par " + p.accepte_par : ""}`, go);
      if (p.refuse_at) add(p.refuse_at, "dn", `${d.label} refusé`, d.client, go);
      const vu = p.derniere_vue_at || p.vu_at; if (vu && !p.accepte_at && !p.refuse_at) add(vu, "ac", `${d.label} consulté par le client`, d.client, go); });
    db.paiements.forEach((x) => { const f = byId(db.factures, x.facture_id); add(x.created_at || x.date_paiement + "T12:00:00", "ok", `Paiement reçu · ${E2(x.montant)}`, f ? `${f.numero} · ${f.client_nom}` : "", f ? "factures/" + f.id : ""); });
    emises().forEach((f) => add(f.created_at, "ac", `Facture ${f.numero} émise`, `${f.client_nom} · ${E2(f.montant_ttc)}`, "factures/" + f.id));
    if (typeof EV !== "undefined" && EV.loaded && EV.ok) EV.rows.forEach((r) => { const ev = (EV.evts[r.id] || []).filter((e) => e.kind !== "envoye").pop(); if (ev) add(ev.at, "ok", `${r.titre} ${ev.kind === "telecharge" ? "téléchargé" : ev.kind === "ouvert" ? "ouvert" : "lu"} par le client`, (clientOf(r.client_id) || {}).nom || "", "envois"); });
    db.clients.forEach((c) => add(c.created_at, "ac", "Nouveau client", c.nom, "clients/" + c.id));
  }
  db.chantiers.forEach((c) => add(c.created_at, "ac", "Nouveau chantier", `${c.nom} · ${c.client_nom || ""}`, "chantiers/" + c.id));
  it.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const rows = it.slice(0, 8).map((x) => `<div class="row${x.go ? " lnk" : ""}"${x.go ? ` data-go="${x.go}" style="cursor:pointer"` : ""}><div><b>${esc(x.t)}</b><small>${esc(x.s || "")}${x.s ? " · " : ""}${acdAgo(x.at)}</small></div><span class="chip ${x.k}">${{ ok: "Bonne nouvelle", dn: "À noter", ac: "Info" }[x.k]}</span></div>`).join("");
  return card("Actualité", rows || `<p class="emp" style="padding:16px 18px;margin:0;color:var(--mut)">Rien de nouveau ces 30 derniers jours. Les acceptations de devis, paiements et documents lus par vos clients apparaîtront ici.</p>`);
}

/* « Nouveautés » : encart unique, masquable, qui présente les ajouts récents. Une fois fermé, il ne revient que pour une nouvelle version (NOUV.v). */
const NOUV = { v: "2026-12", items: [
  ["Envoi par SMS et WhatsApp", "Dans « Envoyer au client », deux boutons préparent le message avec le lien de la page client."],
  ["Marge expliquée", "Sur chaque chantier, « Comment la marge est calculée » détaille le calcul brute et nette."],
  ["Import de bordereaux", "DPGF, DQE et BPU s'importent depuis Marchés ; la dictée de devis est dans l'éditeur de devis."],
] };
function homeNouveautes() {
  if (prefGet("nouv:seen", "") === NOUV.v) return "";
  return `<div class="acc-full">${card("Nouveautés", `<ul style="margin:0;padding:12px 18px 14px 34px;line-height:1.6">${NOUV.items.map((i) => `<li><b>${esc(i[0])}</b> : ${esc(i[1])}</li>`).join("")}</ul>`, btn("Masquer", "nouvClose", "", "", "o"))}</div>`;
}
const acdActions = { nouvClose: async () => { try { await prefSet("nouv:seen", NOUV.v); } catch (e) {} render(true); } };

/* Analyse d'un design de devis / facture importé (PDF, PNG ou JPG, une page A4).
   On en tire un « profil de design » : couleurs (accent, texte, titres, en-tête de tableau, totaux), police (famille, gras), tailles de texte,
   marges, disposition (titre, coordonnées de l'entreprise, client, dates, totaux), colonnes du tableau (ordre, largeurs, intitulés)
   et style du tableau (remplissage, filets, quadrillage, lignes alternées, angles arrondis).
   Un PDF avec du texte donne tout. Une image (PNG, JPG) ne donne que ce que l'on voit : couleurs, bandeaux, remplissage et forme du tableau.
   Le contenu (textes, lignes, montants) n'est jamais repris : Pilot le remplace par celui de chaque document. */
const PilotDesign = (() => {
  const A4W = 595.28, A4H = 841.89;
  const hx = (c) => "#" + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
  const dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  const isWhite = (c) => c[0] > 235 && c[1] > 235 && c[2] > 235;
  const sat = (c) => { const mx = Math.max(...c), mn = Math.min(...c); return mx ? (mx - mn) / mx : 0; };
  const lum = (c) => c[0] + c[1] + c[2];
  const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
  const medColor = (cs) => [med(cs.map((c) => c[0])), med(cs.map((c) => c[1])), med(cs.map((c) => c[2]))];
  const round1 = (v) => Math.round(v * 10) / 10;

  const KEYS = [
    ["des", /^(d[ée]signations?|descriptions?|libell[ée]s?|prestations?|intitul[ée]s?|travaux|objet|article)(?![\wà-ÿ])/i],
    ["qte", /^(qt[ée]s?|quantit[ée]s?|nb|nombre)(?![\wà-ÿ])\.?/i],
    ["unite", /^(unit[ée]s?|u\.?)$/i],
    ["pu", /(p\.?\s?u\.?\b|prix\s*(unit|u\b)|tarif)/i],
    ["tva", /^(t\.?\s?v\.?\s?a\.?|taux)/i],
    ["tot", /(total|montant)/i],
  ];
  const keyOf = (s) => { const t = s.trim(); for (const [k, re] of KEYS) if (re.test(t)) return k; return null; };
  const famOf = (name, css) => {
    const n = String(name || ""), c = String(css || "");
    if (/courier|mono|consolas|typewriter|lucida console/i.test(n) || /monospace/i.test(c)) return "mono";
    if (/times|serif|georgia|garamond|cambria|palatino|minion|bookman|century|baskerville|didot|caslon|libre\s*baskerville|merriweather|playfair|lora/i.test(n) && !/sans/i.test(n)) return "serif";
    if (/serif/i.test(c) && !/sans/i.test(c) && !/arial|helvet|calibri|verdana|roboto|open|lato|montserrat|inter|segoe|source sans|poppins/i.test(n)) return "serif";
    return "sans";
  };

  async function load(bytes) {
    const t = sniff(bytes), cv = document.createElement("canvas");
    const g = () => cv.getContext("2d", { willReadFrequently: true });
    let items = null, n = 1, sc = 1, fontsInfo = {};
    if (t === "pdf") {
      const pdfjs = await import(LIBS.pdfjs); pdfjs.GlobalWorkerOptions.workerSrc = LIBS.pdfjsWorker;
      const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes) }).promise, pg = await doc.getPage(1), v0 = pg.getViewport({ scale: 1 });
      sc = 900 / v0.width; n = A4W / v0.width;
      const vp = pg.getViewport({ scale: sc });
      cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height); g().fillStyle = "#fff"; g().fillRect(0, 0, cv.width, cv.height);
      await pg.render({ canvasContext: g(), viewport: vp }).promise;
      let tc = { items: [], styles: {} };
      try { tc = await pg.getTextContent(); } catch (e) { /* pas de texte lisible */ }
      for (const k of Object.keys(tc.styles || {})) {
        let name = ""; try { if (pg.commonObjs.has(k)) { const o = pg.commonObjs.get(k); name = o.name || o.fallbackName || ""; } } catch (e) { /* police non résolue */ }
        fontsInfo[k] = { name, css: tc.styles[k].fontFamily };
      }
      items = tc.items.filter((i) => i.str && i.str.trim()).map((i) => {
        const tr = i.transform, size = Math.hypot(tr[0], tr[1]) * n, fi = fontsInfo[i.fontName] || {};
        return { s: i.str, x: tr[4] * n, y: (v0.height - tr[5]) * n, w: i.width * n, size, name: fi.name || "", fam: famOf(fi.name, fi.css), bold: /bold|black|heavy|semibold|demi|extrabold/i.test(fi.name || "") };
      });
      n = A4W / v0.width;
    } else {
      const bmp = await createImageBitmap(new Blob([bytes])); cv.width = 900; cv.height = Math.round((bmp.height * 900) / bmp.width);
      g().fillStyle = "#fff"; g().fillRect(0, 0, cv.width, cv.height); g().drawImage(bmp, 0, 0, cv.width, cv.height);
      n = A4W / cv.width; sc = 1;
    }
    const w = cv.width, h = cv.height, d = g().getImageData(0, 0, w, h).data;
    // px par point A4
    const k = t === "pdf" ? sc / n : w / A4W;
    return { w, h, d, k, items, isPdf: t === "pdf" };
  }

  // ----- Outils pixel (coordonnées en points A4) -----
  function tools(S) {
    const { w, h, d, k } = S;
    const px = (x, y) => { const X = Math.max(0, Math.min(w - 1, Math.round(x * k))), Y = Math.max(0, Math.min(h - 1, Math.round(y * k))), i = (Y * w + X) * 4; return [d[i], d[i + 1], d[i + 2]]; };
    // couleur du texte et du fond dans un rectangle
    const inkIn = (x0, y0, x1, y1) => {
      const cnt = new Map(), all = [];
      for (let Y = Math.max(0, Math.round(y0 * k)); Y < Math.min(h, Math.round(y1 * k)); Y++) for (let X = Math.max(0, Math.round(x0 * k)); X < Math.min(w, Math.round(x1 * k)); X++) {
        const i = (Y * w + X) * 4, c = [d[i], d[i + 1], d[i + 2]], key = (c[0] >> 4) + "," + (c[1] >> 4) + "," + (c[2] >> 4);
        const o = cnt.get(key) || { n: 0, c }; o.n++; cnt.set(key, o); all.push(c);
      }
      if (!all.length) return null;
      const bg = [...cnt.values()].sort((a, b) => b.n - a.n)[0].c;
      const far = all.map((c) => ({ c, v: dist(c, bg) })).filter((o) => o.v > 110).sort((a, b) => b.v - a.v);
      if (far.length < 4) return { bg, ink: null };
      const top = far.slice(0, Math.max(4, Math.round(far.length * 0.25))).map((o) => o.c);
      return { bg, ink: medColor(top) };
    };
    // plus longue plage horizontale de même couleur (hors blanc) sur la ligne y (pts)
    const runAt = (y, minX = 0, maxX = A4W, tol = 40) => {
      let best = null, cur = null;
      const Y = Math.round(y * k);
      for (let X = Math.round(minX * k); X < Math.min(w, Math.round(maxX * k)); X++) {
        const i = (Y * w + X) * 4, c = [d[i], d[i + 1], d[i + 2]];
        if (!isWhite(c) && (!cur || dist(c, cur.ref) < tol)) { if (!cur) cur = { a: X, b: X, ref: c, cs: [c] }; else { cur.b = X; if (cur.cs.length < 400) cur.cs.push(c); } }
        else { if (cur && (!best || cur.b - cur.a > best.b - best.a)) best = cur; cur = isWhite(c) ? null : { a: X, b: X, ref: c, cs: [c] }; }
      }
      if (cur && (!best || cur.b - cur.a > best.b - best.a)) best = cur;
      return best && { x0: best.a / k, x1: best.b / k, color: medColor(best.cs) };
    };
    // étendue verticale d'une zone de couleur ref autour de (x, y)
    const vExtent = (x, y, ref, tol = 40) => {
      let a = Math.round(y * k), b = a;
      const at = (Y) => { const i = (Y * w + Math.round(x * k)) * 4; return [d[i], d[i + 1], d[i + 2]]; };
      while (a > 0 && dist(at(a - 1), ref) < tol) a--;
      while (b < h - 1 && dist(at(b + 1), ref) < tol) b++;
      return [a / k, (b + 1) / k];
    };
    // rayon d'angle approximatif d'une zone pleine dont le coin haut-gauche est (x0, yTop)
    const radiusOf = (x0, yTop, ref) => {
      const Y = Math.round(yTop * k) + 1; let off = 0;
      for (let X = Math.round(x0 * k); X < Math.round(x0 * k) + 40; X++) { const i = (Y * w + X) * 4; if (dist([d[i], d[i + 1], d[i + 2]], ref) < 45) break; off++; }
      if (off < 2) return 0;
      return Math.max(1, Math.min(12, round1((off * 1.9) / k)));
    };
    return { px, inkIn, runAt, vExtent, radiusOf };
  }

  // ----- Segments de texte (une ligne = plusieurs segments côte à côte) -----
  function segments(items) {
    const rows = [];
    [...items].sort((a, b) => a.y - b.y || a.x - b.x).forEach((it) => {
      const r = rows.find((r) => Math.abs(r.y - it.y) < Math.max(1.6, it.size * 0.35));
      if (r) r.items.push(it); else rows.push({ y: it.y, items: [it] });
    });
    const segs = [];
    rows.forEach((r) => {
      r.items.sort((a, b) => a.x - b.x);
      let cur = null;
      r.items.forEach((it) => {
        const gap = cur ? it.x - (cur.x1) : 0;
        if (cur && gap < Math.max(5, it.size * 0.9) && Math.abs(cur.size - it.size) < 1.2) { cur.s += (gap > it.size * 0.15 ? " " : "") + it.s; cur.x1 = it.x + it.w; cur.chars += it.s.length; }
        else { if (cur) segs.push(cur); cur = { s: it.s, x0: it.x, x1: it.x + it.w, y: r.y, size: it.size, fam: it.fam, bold: it.bold, name: it.name, chars: it.s.length }; }
      });
      if (cur) segs.push(cur);
    });
    return segs.map((s) => ({ ...s, cx: (s.x0 + s.x1) / 2, up: s.s === s.s.toUpperCase() && /[A-ZÀ-Ý]/.test(s.s) }));
  }

  const side = (cx) => (cx < A4W * 0.38 ? "left" : cx > A4W * 0.62 ? "right" : "center");

  async function analyse(bytes) {
    const S = await load(bytes), T = tools(S);
    const out = { v: 2, source: S.isPdf ? "pdf" : "image", texte: false };
    // ---- Bandeaux haut et bas (couleur pleine sur toute la largeur) ----
    const band = (top) => {
      let nn = 0, ref = null;
      for (let kk = 0; kk < S.h * 0.3; kk++) {
        const y = top ? kk : S.h - 1 - kk, c = T.px(3 / S.k, y / S.k);
        if (isWhite(c) || (ref && dist(c, ref) > 60)) break;
        let same = 0, tot = 0; for (let x = 0; x < S.w; x += 3) { tot++; if (dist(T.px(x / S.k, y / S.k), c) < 60) same++; }
        if (same / tot < 0.7) break;
        ref ||= c; nn++;
      }
      return nn / S.k >= 14 ? { color: hx(ref), h: Math.round(nn / S.k) } : null;
    };
    out.haut = band(true); out.bas = band(false);
    const segs = S.items && S.items.length > 8 ? segments(S.items) : [];
    out.texte = segs.length > 8;

    let tHead = null; // en-tête du tableau
    let hy = 0, cols = null, tl = 0, tr = 0;
    if (out.texte) {
      // ---- Police et tailles ----
      const bySize = new Map();
      segs.forEach((s) => { const key = Math.round(s.size * 2) / 2; const o = bySize.get(key) || { n: 0, fam: {}, bold: 0 }; o.n += s.chars; o.fam[s.fam] = (o.fam[s.fam] || 0) + s.chars; if (s.bold) o.bold += s.chars; bySize.set(key, o); });
      const bodySize = [...bySize.entries()].sort((a, b) => b[1].n - a[1].n)[0][0];
      const famCount = {}; segs.forEach((s) => { famCount[s.fam] = (famCount[s.fam] || 0) + s.chars; });
      const bodyFam = Object.entries(famCount).sort((a, b) => b[1] - a[1])[0][0];
      const titleSeg = segs.find((s) => /^(devis|facture|avoir|proforma|offre|proposition|bon de commande|situation|acompte)\b/i.test(s.s.trim()) && s.y < A4H * 0.3) || [...segs].filter((s) => s.y < A4H * 0.3).sort((a, b) => b.size - a.size)[0];
      const typo = { body: bodySize, title: titleSeg ? round1(titleSeg.size) : null };
      out.police = { corps: bodyFam, titre: titleSeg ? titleSeg.fam : bodyFam, titreGras: titleSeg ? titleSeg.bold || titleSeg.size > bodySize * 1.4 : true, noms: [...new Set(segs.map((s) => s.name.replace(/^[A-Z]{6}\+/, "")).filter(Boolean))].slice(0, 4) };
      out.tailles = { corps: round1(bodySize), titre: typo.title };

      // ---- Couleurs du texte ----
      const inkOf = (ss) => { const cs = ss.map((s) => T.inkIn(s.x0 - 1, s.y - s.size * 0.85, s.x1 + 1, s.y + s.size * 0.25)).filter((o) => o && o.ink).map((o) => o.ink); return cs.length ? medColor(cs) : null; };
      const bodySegs = segs.filter((s) => Math.abs(s.size - bodySize) < 0.6 && s.chars > 3).slice(0, 14);
      const ink = inkOf(bodySegs);
      out.couleurs = { texte: ink && lum(ink) < 560 ? hx(ink) : null };
      if (titleSeg) { const c = inkOf([titleSeg]); if (c) out.couleurs.titre = hx(c); }
      const small = segs.filter((s) => s.up && s.size < bodySize + 0.5 && s.chars >= 4 && s.chars < 24 && s !== titleSeg).slice(0, 6);
      const lab = inkOf(small); if (lab) out.couleurs.etiquettes = hx(lab);

      // ---- Tableau : ligne d'en-tête ----
      const rowsY = [...new Set(segs.map((s) => Math.round(s.y)))];
      let best = null;
      rowsY.forEach((y) => {
        const ss = segs.filter((s) => Math.abs(s.y - y) < 2.2), ks = ss.map((s) => ({ s, k: keyOf(s.s) })).filter((o) => o.k);
        const uniq = new Set(ks.map((o) => o.k));
        if (uniq.size >= 3 && (!best || uniq.size > best.n)) best = { n: uniq.size, y: ss[0].y, ks };
      });
      if (best) {
        const seen = new Set(), list = [];
        best.ks.sort((a, b) => a.s.x0 - b.s.x0).forEach((o) => { if (!seen.has(o.k)) { seen.add(o.k); list.push({ k: o.k, label: o.s.s.trim(), x0: o.s.x0, x1: o.s.x1, cx: o.s.cx }); } });
        hy = best.y; cols = list; tHead = best;
        const hs = best.ks[0].s;
        const hsz = round1(hs.size);
        // remplissage de l'en-tête : plage de couleur unie sur deux lignes de pixels autour du texte
        const yA = hy - hs.size * 0.9, yB = hy + hs.size * 0.45;
        const rA = T.runAt(yA), rB = T.runAt(yB);
        const T0 = { enteteTaille: hsz, enteteGras: hs.bold, enteteMaj: hs.up };
        let fill = null;
        if (rA && rB && rB.x1 - rB.x0 > A4W * 0.45 && dist(rA.color, rB.color) < 50) fill = { color: rB.color, x0: Math.min(rA.x0, rB.x0), x1: Math.max(rA.x1, rB.x1) };
        else if (rB && rB.x1 - rB.x0 > A4W * 0.45 && sat(rB.color) + (765 - lum(rB.color)) / 765 > 0.15) fill = { color: rB.color, x0: rB.x0, x1: rB.x1 };
        const hi = T.inkIn(hs.x0 - 1, hs.y - hs.size * 0.85, hs.x1 + 1, hs.y + hs.size * 0.25);
        out.tableau = { ...T0, enteteTexte: hi && hi.ink ? hx(hi.ink) : null };
        if (fill) {
          const [vy0, vy1] = T.vExtent(Math.min(fill.x0 + 6, fill.x1 - 2), hy, fill.color, 50);
          out.tableau.enteteFond = hx(fill.color); out.tableau.enteteH = Math.max(16, Math.min(34, round1(vy1 - vy0)));
          out.tableau.angle = T.radiusOf(fill.x0, vy0, fill.color);
          tl = fill.x0; tr = fill.x1;
        }
      }
      // ---- Marges ----
      const above = segs.filter((s) => s.y > 20 && s.y < A4H - 60);
      const mL = Math.min(...above.map((s) => s.x0)), mR = A4W - Math.max(...above.map((s) => s.x1));
      out.marges = { x: Math.round(Math.max(24, Math.min(72, Math.min(mL, mR)))), haut: Math.round(Math.max(24, Math.min(110, Math.min(...segs.map((s) => s.y - s.size))))) };
      if (!tl) { tl = out.marges.x; tr = A4W - out.marges.x; }

      // ---- Disposition ----
      const L = {};
      if (titleSeg) {
        L.titre = side(titleSeg.cx);
        const top = segs.filter((s) => s.y < titleSeg.y + 70 && s.y > 0 && s !== titleSeg && Math.abs(s.size - titleSeg.size) > 1.5 && !/^n[°o]/i.test(s.s.trim()));
        const lc = top.filter((s) => s.cx < A4W / 2).length, rc = top.filter((s) => s.cx >= A4W / 2).length;
        L.entreprise = L.titre === "left" ? (lc > rc * 2 ? "left" : "right") : L.titre === "right" ? (rc > lc * 2 ? "right" : "left") : lc >= rc ? "left" : "right";
      }
      const cliSeg = segs.find((s) => /^(destinataire|client|factur[ée]e?\s*[àa]|adress[ée]e?\s*[àa]|ma[îi]tre d.ouvrage)/i.test(s.s.trim()) && (!hy || s.y < hy));
      const metaSeg = segs.find((s) => /^(date|[ée]mis|valable|[ée]ch[ée]ance|n[°o]\s)/i.test(s.s.trim()) && s !== titleSeg && (!hy || s.y < hy) && s.y > (titleSeg ? titleSeg.y + 25 : 60));
      if (cliSeg) L.client = cliSeg.cx < A4W / 2 ? "left" : "right";
      if (metaSeg) L.dates = metaSeg.cx < A4W / 2 ? "left" : "right";
      if (L.client && !L.dates) L.dates = L.client === "left" ? "right" : "left";
      if (L.dates && !L.client) L.client = L.dates === "left" ? "right" : "left";
      const ttc = segs.find((s) => /^(total\s*ttc|net\s*[àa]\s*payer|total\s*g[ée]n[ée]ral|total\s*t\.?t\.?c)/i.test(s.s.trim()));
      const totRef = ttc || segs.filter((s) => /^total/i.test(s.s.trim()) && hy && s.y > hy).pop();
      if (totRef) {
        L.totaux = totRef.x0 < A4W * 0.4 ? "left" : "right";
        if (ttc) {
          const yy = ttc.y - ttc.size * 0.3, r = T.runAt(yy, Math.max(0, ttc.x0 - 40), ttc.x0 + 4);
          const pxl = T.px(ttc.x0 - 4, yy);
          const inside = !isWhite(pxl) ? pxl : null;
          if (inside) {
            const [vy0, vy1] = T.vExtent(ttc.x0 - 4, yy, inside, 50);
            let ex = ttc.x0 - 4; while (ex > 0 && dist(T.px(ex - 0.5, yy), inside) < 50) ex -= 0.5;
            out.totaux = { fond: hx(inside), h: round1(vy1 - vy0), angle: T.radiusOf(ex, vy0, inside) };
            const ti = T.inkIn(ttc.x0 - 1, ttc.y - ttc.size * 0.85, ttc.x1 + 1, ttc.y + ttc.size * 0.25); if (ti && ti.ink) out.totaux.texte = hx(ti.ink);
          } else out.totaux = { fond: null };
          void r;
        }
      }
      // ---- Positions exactes (en points depuis le bord de la page) : le rythme vertical et les largeurs du design sont repris ----
      const P = {};
      if (cliSeg) P.client = { x: Math.round(cliSeg.x0), y: Math.round(cliSeg.y - cliSeg.size) };
      if (metaSeg) {
        const rows = segs.filter((s) => s.y >= metaSeg.y - 3 && s.y < metaSeg.y + 80 && (hy ? s.y < hy - 10 : true) && (L.dates === "left" ? s.cx < A4W / 2 : s.cx >= A4W / 2) && s !== titleSeg);
        if (rows.length) P.dates = { x0: Math.round(Math.min(...rows.map((r) => r.x0))), x1: Math.round(Math.max(...rows.map((r) => r.x1))), y: Math.round(metaSeg.y - metaSeg.size) };
      }
      if (hy) P.tableau = { y: Math.round(out.tableau && out.tableau.enteteFond ? hy - (out.tableau.enteteH || 20) * 0.7 : hy - 12), x0: Math.round(tl), x1: Math.round(tr) };
      if (totRef && hy) {
        const first = segs.filter((s) => s.y > hy + 10 && /^(total|tva|net|sous-total|remise)/i.test(s.s.trim()) && (L.totaux === "left" ? s.x0 < A4W * 0.5 : s.x0 >= A4W * 0.4))[0] || totRef;
        const rows = segs.filter((s) => s.y >= first.y - 2 && s.y <= totRef.y + 2 && (L.totaux === "left" ? s.cx < A4W * 0.55 : s.cx > A4W * 0.4));
        if (rows.length) P.totaux = { x0: Math.round(Math.min(...rows.map((r) => r.x0))), x1: Math.round(Math.max(...rows.map((r) => r.x1))) };
      }
      out.positions = P;
      out.disposition = L;

      // ---- Colonnes ----
      if (cols) {
        const kd = cols.find((c) => c.k === "des"), unit = cols.find((c) => c.k === "unite");
        const use = cols.filter((c) => c.k !== "unite");
        if (kd && use.length >= 4 && use.length === new Set(use.map((c) => c.k)).size) {
          // alignement de chaque colonne : on compare l'étiquette au texte de la première ligne du corps
          const row1 = segs.filter((s) => s.y > hy + 4 && s.y < hy + 48);
          use.forEach((c) => {
            let best = null;
            row1.forEach((s) => { const dl = Math.abs(s.x0 - c.x0), dr = Math.abs(s.x1 - c.x1), dc = Math.abs(s.cx - c.cx), m = Math.min(dl, dr, dc); if (!best || m < best.m) best = { m, a: m === dl ? "l" : m === dr ? "r" : "c" }; });
            c.a = best && best.m < 22 ? best.a : (c.k === "des" ? "l" : c.k === "tot" || c.k === "pu" ? "r" : "c");
          });
          const edges = [tl];
          for (let i = 0; i < use.length - 1; i++) {
            const p = use[i], q = use[i + 1];
            edges.push(q.a === "l" ? q.x0 - 6 : p.a === "r" ? p.x1 + 6 : q.a === "r" && p.a === "l" ? (p.x1 + (q.x1 - (q.x1 - q.x0))) / 2 : (p.x1 + q.x0) / 2);
          }
          edges.push(tr);
          const wd = edges.slice(1).map((x, i) => x - edges[i]);
          if (wd.every((v) => v > 22)) {
            out.colonnes = use.map((c, i) => ({ k: c.k, label: c.label, w: Math.round(wd[i]), a: c.a }));
            out.colonnes.unite = !!unit;
          }
        }
      }
      // ---- Style du tableau : filets, quadrillage, lignes alternées ----
      if (tHead) {
        const bodyTop = (out.tableau.enteteH ? hy + out.tableau.enteteH / 2 : hy + 6), end = (() => { const t = segs.filter((s) => s.y > hy && /^total/i.test(s.s.trim())); return t.length ? t[0].y - 14 : hy + 150; })();
        const hLines = [], vCols = [];
        const cov = (Y) => { let c = 0, tot = 0; for (let X = Math.round((tl + 8) * S.k); X < Math.round((tr - 8) * S.k); X += 2) { tot++; const i = (Y * S.w + X) * 4; if (!isWhite([S.d[i], S.d[i + 1], S.d[i + 2]])) c++; } return c / tot; };
        for (let Y = Math.round(bodyTop * S.k); Y < Math.min(S.h, Math.round(end * S.k)); Y++) if (cov(Y) > 0.85) hLines.push(Y);
        const groups = []; hLines.forEach((Y) => { const g = groups[groups.length - 1]; if (g && Y - g[g.length - 1] <= 1) g.push(Y); else groups.push([Y]); });
        const covV = (X) => { let c = 0, tot = 0; for (let Y = Math.round(bodyTop * S.k) + 4; Y < Math.round(end * S.k) - 4; Y += 2) { tot++; const i = (Y * S.w + X) * 4; if (!isWhite([S.d[i], S.d[i + 1], S.d[i + 2]])) c++; } return c / Math.max(1, tot); };
        for (let X = Math.round((tl + 10) * S.k); X < Math.round((tr - 10) * S.k); X++) if (covV(X) > 0.85) vCols.push(X);
        const vg = []; vCols.forEach((X) => { const g = vg[vg.length - 1]; if (g && X - g[g.length - 1] <= 1) g.push(X); else vg.push([X]); });
        out.tableau.filets = groups.length >= 2 || (groups.length === 1 && vg.length < 2) ? "lignes" : "aucun";
        if (vg.length >= 2) out.tableau.filets = "grille";
        if (groups.length) { const Y = groups[0][Math.floor(groups[0].length / 2)], c = T.px((tl + tr) / 2 + 1, Y / S.k); out.tableau.filetCouleur = hx(c); out.tableau.filetEpaisseur = Math.max(0.4, Math.min(1, round1(Math.max(1, groups[0].length - 1) / S.k))); }
        else if (vg.length) { const X = vg[0][0], c = T.px(X / S.k, (bodyTop + end) / 2); out.tableau.filetCouleur = hx(c); out.tableau.filetEpaisseur = 0.6; }
        // lignes alternées : couleur de fond de plusieurs lignes de texte du corps
        const bodyRows = segs.filter((s) => s.y > hy + 8 && s.y < end && Math.abs(s.size - bodySize) < 1.2 && s.x0 < tl + 30);
        const bgs = bodyRows.map((s) => T.px(tl + 3, s.y - s.size * 0.3));
        const tint = bgs.filter((c) => dist(c, [255, 255, 255]) >= 8 && lum(c) > 600);
        if (tint.length && tint.length < bgs.length) out.tableau.alterne = hx(medColor(tint));
        // fond du tableau complet
        out.tableau.bordure = vg.length >= 2 || groups.length >= 1;
      }
    } else {
      // ----- Image : on ne voit que la forme -----
      // bande horizontale colorée qui couvre l'essentiel de la largeur (le texte clair qu'elle porte ne l'interrompt pas)
      const rowBand = (yPt) => {
        const cnt = new Map(); let tot = 0, xs = [];
        for (let X = Math.round(8 * S.k); X < S.w - Math.round(8 * S.k); X += 3) {
          tot++; const c = T.px(X / S.k, yPt), key = (c[0] >> 4) + "," + (c[1] >> 4) + "," + (c[2] >> 4);
          const o = cnt.get(key) || { n: 0, c, x: [] }; o.n++; o.x.push(X / S.k); cnt.set(key, o);
        }
        const top = [...cnt.values()].filter((o) => !isWhite(o.c) && (sat(o.c) > 0.18 || lum(o.c) < 600)).sort((a, b) => b.n - a.n)[0];
        return top && top.n / tot > 0.5 ? { color: top.c, x0: Math.min(...top.x), x1: Math.max(...top.x) } : null;
      };
      let run = null;
      for (let y = A4H * 0.14; y < A4H * 0.72; y += 1) {
        const r = rowBand(y);
        if (r && (!run || dist(r.color, run.color) < 40)) { if (!run) run = { y0: y, y1: y, ...r }; else { run.y1 = y; run.x0 = Math.min(run.x0, r.x0); run.x1 = Math.max(run.x1, r.x1); } }
        else if (run) { if (run.y1 - run.y0 >= 13) break; run = r ? { y0: y, y1: y, ...r } : null; }
      }
      if (run && run.y1 - run.y0 >= 13 && run.y1 - run.y0 <= 42) {
        const fc = T.px(run.x0 + 4, (run.y0 + run.y1) / 2); out.tableau = { enteteFond: hx(fc), enteteH: round1(run.y1 - run.y0 + 1), angle: T.radiusOf(run.x0, run.y0, fc) };
        out.marges = { x: Math.round(Math.max(24, Math.min(72, run.x0))) };
      }
    }
    // ---- Couleur d'accent ----
    const bins = new Map();
    for (let i = 0; i < S.d.length; i += 16) {
      const r = S.d[i], gg = S.d[i + 1], b = S.d[i + 2], mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
      if (mx < 60 || (mx - mn) / mx < 0.28) continue;
      const key = (r >> 4) + "," + (gg >> 4) + "," + (b >> 4), o = bins.get(key) || { n: 0, r: 0, g: 0, b: 0 };
      o.n++; o.r += r; o.g += gg; o.b += b; bins.set(key, o);
    }
    const top1 = [...bins.values()].sort((a, b) => b.n - a.n)[0];
    const dom = top1 && top1.n > 12 ? hx([top1.r / top1.n, top1.g / top1.n, top1.b / top1.n]) : null;
    const rgbOf = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    const good = (c) => c && (sat(rgbOf(c)) > 0.25 || lum(rgbOf(c)) < 330);
    out.couleur = [out.haut?.color, out.bas?.color, out.tableau?.enteteFond, out.couleurs?.titre, out.couleurs?.etiquettes].find(good) || dom || out.haut?.color || out.bas?.color || null;
    return out;
  }

  // Résumé lisible de ce qui a été repris (affiché dans Paramètres)
  const FAM = { sans: "sans empattement (type Arial)", serif: "à empattements (type Times)", mono: "à chasse fixe (type Courier)" };
  const SIDE = { left: "à gauche", right: "à droite", center: "au centre" };
  function resume(dz) {
    if (!dz) return [];
    const r = [], c = dz.couleurs || {}, L = dz.disposition || {}, T = dz.tableau || {};
    r.push(["Couleurs", [dz.couleur && `accent ${dz.couleur}`, c.texte && `texte ${c.texte}`, T.enteteFond && `en-tête de tableau ${T.enteteFond}`, dz.haut && `bandeau haut ${dz.haut.color}`, dz.bas && `bandeau bas ${dz.bas.color}`].filter(Boolean).join(", ")]);
    if (dz.police) r.push(["Police", `${FAM[dz.police.corps] || dz.police.corps}${dz.police.noms && dz.police.noms.length ? " · lue : " + dz.police.noms.join(", ") : ""}`]);
    if (dz.tailles) r.push(["Tailles", `texte ${dz.tailles.corps} pt${dz.tailles.titre ? ", titre " + dz.tailles.titre + " pt" : ""}`]);
    if (dz.marges) r.push(["Marges", `${dz.marges.x} pt`]);
    if (L.titre) r.push(["Disposition", [`titre ${SIDE[L.titre]}`, L.entreprise && `entreprise ${SIDE[L.entreprise]}`, L.client && `client ${SIDE[L.client]}`, L.dates && `dates ${SIDE[L.dates]}`, L.totaux && `totaux ${SIDE[L.totaux]}`].filter(Boolean).join(" · ")]);
    if (dz.colonnes) r.push(["Colonnes", dz.colonnes.map((x) => x.label).join(" | ")]);
    if (T.filets || T.enteteFond) r.push(["Tableau", [T.enteteFond ? "en-tête coloré" : "en-tête sans fond", T.filets && { lignes: "filets horizontaux", grille: "quadrillage", aucun: "sans filets" }[T.filets], T.alterne && "lignes alternées", T.angle ? "angles arrondis" : null].filter(Boolean).join(", ")]);
    if (dz.totaux) r.push(["Total", dz.totaux.fond ? `encadré plein ${dz.totaux.fond}${dz.totaux.angle ? ", angles arrondis" : ""}` : "sans encadré"]);
    return r;
  }
  return { analyse, resume };
})();
async function modeleAnalyse(bytes) { return PilotDesign.analyse(bytes); }

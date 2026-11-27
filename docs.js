// Justificatifs : stockage local (IndexedDB), ZIP et PDF récapitulatif générés sur l'appareil.
// Aucun calcul fiscal ici, aucune connexion réseau.

// ---------- Stockage des fichiers (IndexedDB) ----------
let dbPromesse = null;
function base() {
  if (!dbPromesse) dbPromesse = new Promise((ok, ko) => {
    const r = indexedDB.open("silo-justificatifs", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("docs", { keyPath: "id" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  });
  return dbPromesse;
}
async function tx(mode, fn) {
  const db = await base();
  return new Promise((ok, ko) => {
    const t = db.transaction("docs", mode);
    const req = fn(t.objectStore("docs"));
    t.oncomplete = () => ok(req && req.result);
    t.onerror = () => ko(t.error);
    t.onabort = () => ko(t.error);
  });
}
export const docsPut = (doc) => tx("readwrite", (s) => s.put(doc));
export const docsGet = (id) => tx("readonly", (s) => s.get(id));
export const docsDel = (id) => tx("readwrite", (s) => s.delete(id));
export const docsTous = () => tx("readonly", (s) => s.getAll());
export const docsVider = () => tx("readwrite", (s) => s.clear());

// ---------- Noms de fichiers lisibles ----------
export function nomPropre(s, max = 40) {
  return String(s || "").replace(/œ/g, "oe").replace(/Œ/g, "OE").replace(/æ/g, "ae").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9€]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max) || "sans-nom";
}
export function extension(nom, type) {
  const m = String(nom || "").match(/\.([A-Za-z0-9]{2,5})$/);
  if (m) return m[1].toLowerCase();
  return { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/heic": "heic", "image/webp": "webp" }[type] || "bin";
}

// ---------- ZIP (sans compression, noms UTF-8) ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
// fichiers : [{ nom, data: Uint8Array }] -> Uint8Array
export function zip(fichiers, date = new Date()) {
  const enc = new TextEncoder();
  const dosT = ((date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)) & 0xffff;
  const dosD = (((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xffff;
  const locaux = [], centraux = [];
  let offset = 0;
  for (const f of fichiers) {
    const nom = enc.encode(f.nom), crc = crc32(f.data), n = f.data.length;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, dosT, true); h.setUint16(12, dosD, true); h.setUint32(14, crc, true); h.setUint32(18, n, true); h.setUint32(22, n, true);
    h.setUint16(26, nom.length, true); h.setUint16(28, 0, true);
    locaux.push(new Uint8Array(h.buffer), nom, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, dosT, true); c.setUint16(14, dosD, true); c.setUint32(16, crc, true); c.setUint32(20, n, true); c.setUint32(24, n, true);
    c.setUint16(28, nom.length, true); c.setUint32(42, offset, true);
    centraux.push(new Uint8Array(c.buffer), nom);
    offset += 30 + nom.length + n;
  }
  const tailleC = centraux.reduce((a, b) => a + b.length, 0);
  const fin = new DataView(new ArrayBuffer(22));
  fin.setUint32(0, 0x06054b50, true); fin.setUint16(8, fichiers.length, true); fin.setUint16(10, fichiers.length, true);
  fin.setUint32(12, tailleC, true); fin.setUint32(16, offset, true);
  return concat([...locaux, ...centraux, new Uint8Array(fin.buffer)]);
}
function concat(parts) { const out = new Uint8Array(parts.reduce((a, b) => a + b.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; }

// ---------- PDF texte (A4, Helvetica, encodage WinAnsi) ----------
const WIN = { "−": 0x2d, "€": 0x80, "‚": 0x82, "„": 0x84, "…": 0x85, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "œ": 0x9c, "Œ": 0x8c };
function winAnsi(s) {
  let out = "";
  for (const ch of String(s).replace(/[   ]/g, " ")) {
    const c = ch.codePointAt(0);
    if (WIN[ch]) out += String.fromCharCode(WIN[ch]);
    else if (c < 256) out += ch;
    else out += "?";
  }
  return out.replace(/[\\()]/g, (m) => "\\" + m);
}
// Largeur approximative (Helvetica) pour couper les lignes.
function largeur(s, taille, gras) {
  let w = 0;
  for (const ch of s) w += /[il.,;:'|!jt\s]/.test(ch) ? 0.28 : /[A-ZÀ-ÝmwMW€]/.test(ch) ? 0.68 : /[0-9]/.test(ch) ? 0.556 : 0.52;
  return w * taille * (gras ? 1.06 : 1);
}
function couper(texte, taille, gras, max) {
  const lignes = [];
  for (const para of String(texte).split("\n")) {
    let l = "";
    for (const mot of para.split(" ")) {
      const essai = l ? l + " " + mot : mot;
      if (largeur(essai, taille, gras) > max && l) { lignes.push(l); l = mot; } else l = essai;
    }
    lignes.push(l);
  }
  return lignes;
}
// blocs : [{ t: texte, taille, gras, couleur:[r,g,b], avant, retrait }] ; retour : Uint8Array du PDF.
export function pdfTexte(blocs, { titre = "Document", pied = "" } = {}) {
  const W = 595.28, H = 841.89, M = 50, pages = [];
  let ops = [], y = H - M;
  const nouvellePage = () => { if (ops.length) pages.push(ops); ops = []; y = H - M; };
  for (const b of blocs) {
    if (b.saut) { nouvellePage(); continue; }
    const taille = b.taille || 10, inter = taille * 1.35, x = M + (b.retrait || 0);
    if (b.filet) { if (y - 8 < M + 20) nouvellePage(); y -= (b.avant || 4); ops.push(`0.85 0.83 0.8 RG 0.6 w ${M} ${y.toFixed(1)} m ${W - M} ${y.toFixed(1)} l S`); y -= 6; continue; }
    y -= b.avant || 0;
    for (const l of couper(b.t, taille, b.gras, W - M - x)) {
      if (y - inter < M + 20) nouvellePage();
      y -= inter;
      const [r, g, bl] = b.couleur || [0.1, 0.12, 0.16];
      ops.push(`BT /${b.gras ? "F2" : "F1"} ${taille} Tf ${r} ${g} ${bl} rg ${x.toFixed(1)} ${y.toFixed(1)} Td (${winAnsi(l)}) Tj ET`);
    }
  }
  if (ops.length || !pages.length) pages.push(ops);
  const N = pages.length;
  pages.forEach((p, i) => p.push(`BT /F1 8 Tf 0.45 0.47 0.5 rg ${M} 30 Td (${winAnsi(`${pied}${pied ? " · " : ""}page ${i + 1}/${N}`)}) Tj ET`));
  // Objets : 1 catalogue, 2 pages, 3 F1, 4 F2, 5 infos, puis (page, contenu) par page.
  const objets = [];
  const kids = pages.map((_, i) => `${6 + 2 * i} 0 R`).join(" ");
  objets[1] = `<< /Type /Catalog /Pages 2 0 R >>`;
  objets[2] = `<< /Type /Pages /Kids [${kids}] /Count ${N} >>`;
  objets[3] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`;
  objets[4] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`;
  objets[5] = `<< /Title (${winAnsi(titre)}) /Producer (Silo) >>`;
  pages.forEach((p, i) => {
    const contenu = p.join("\n");
    objets[6 + 2 * i] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + 2 * i} 0 R >>`;
    objets[7 + 2 * i] = `<< /Length ${contenu.length} >>\nstream\n${contenu}\nendstream`;
  });
  let s = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offs = [];
  for (let i = 1; i < objets.length; i++) { offs[i] = s.length; s += `${i} 0 obj\n${objets[i]}\nendobj\n`; }
  const xref = s.length;
  s += `xref\n0 ${objets.length}\n0000000000 65535 f \n` + offs.slice(1).map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("");
  s += `trailer\n<< /Size ${objets.length} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i) & 0xff;
  return u8;
}

// Lecture d'un ZIP sans compression (celui produit par zip()) : [{ nom, data }].
export function dezip(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let fin = u8.length - 22;
  while (fin >= 0 && dv.getUint32(fin, true) !== 0x06054b50) fin--;
  if (fin < 0) throw new Error("zip");
  const n = dv.getUint16(fin + 10, true);
  let p = dv.getUint32(fin + 16, true);
  const dec = new TextDecoder(), out = [];
  for (let i = 0; i < n; i++) {
    const taille = dv.getUint32(p + 20, true), ln = dv.getUint16(p + 28, true), le = dv.getUint16(p + 30, true), lc = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const nom = dec.decode(u8.subarray(p + 46, p + 46 + ln));
    const debut = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
    out.push({ nom, data: u8.slice(debut, debut + taille) });
    p += 46 + ln + le + lc;
  }
  return out;
}

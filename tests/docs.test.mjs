// Justificatifs : ZIP, PDF récapitulatif et noms de fichiers (sans navigateur).
import { test } from "node:test";
import assert from "node:assert/strict";
import { zip, dezip, crc32, pdfTexte, nomPropre, extension } from "../docs.js";

test("ZIP : aller-retour avec noms accentués", () => {
  const enc = new TextEncoder();
  const z = zip([{ nom: "récap.pdf", data: enc.encode("abc") }, { nom: "docs/x", data: new Uint8Array([0, 255, 7]) }]);
  const r = dezip(z);
  assert.deepEqual(r.map((e) => e.nom), ["récap.pdf", "docs/x"]);
  assert.deepEqual([...r[1].data], [0, 255, 7]);
  assert.equal(crc32(enc.encode("123456789")), 0xcbf43926);
});

test("PDF : structure valide et texte encodé", () => {
  const u8 = pdfTexte([{ t: "Don · 150,00 € · Restos du Cœur", gras: true }, { saut: true }, { t: "page 2" }], { titre: "Test", pied: "Silo" });
  const s = String.fromCharCode(...u8);
  assert.ok(s.startsWith("%PDF-1.4"));
  assert.match(s, /\/Count 2/);
  assert.ok(s.includes("150,00 \x80"));
  const xref = +s.match(/startxref\n(\d+)/)[1];
  assert.ok(s.slice(xref).startsWith("xref"));
});

test("noms de fichiers lisibles", () => {
  assert.equal(nomPropre("Restos du Cœur"), "Restos-du-Coeur");
  assert.equal(nomPropre("  Croix-Rouge française "), "Croix-Rouge-francaise");
  assert.equal(extension("IMG_0001.HEIC", "image/heic"), "heic");
  assert.equal(extension("", "application/pdf"), "pdf");
});

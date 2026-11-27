// Tests unitaires du moteur : règles isolées et exemples de la brochure DGFiP.
import { test } from "node:test";
import assert from "node:assert/strict";
import { calculer, situationVide, nombreDeParts, bareme, arrondi } from "../engine/engine.js";
import { RULES } from "../engine/rules.js";

const sit = (mut, annee = 2025) => { const s = situationVide(annee); mut(s); return s; };

test("arrondi à l'euro le plus proche (brochure : 1 597,50 € -> 1 598 €)", () => {
  assert.equal(arrondi(1597.5), 1598);
  assert.equal(arrondi(1597.49), 1597);
});

test("décote couple, exemple de la brochure : 1 483 − 45,25 % × 2 140 = 515", () => {
  // Impôt avant décote de 2 140 € pour un couple.
  const D = RULES[2025].decote;
  assert.equal(arrondi(D.seuilCouple - D.taux * 2140), 515);
});

test("barème 2025 : formule R × taux − déduction × N de la brochure", () => {
  const tr = RULES[2025].bareme.tranches;
  for (const R of [20000, 45000, 120000, 300000]) {
    const N = 1;
    let attendu;
    if (R <= 29579) attendu = R * 0.11 - 1276 * N;
    else if (R <= 84577) attendu = R * 0.30 - 6896.01 * N;
    else if (R <= 181917) attendu = R * 0.41 - 16199.48 * N;
    else attendu = R * 0.45 - 23476.16 * N;
    assert.ok(Math.abs(bareme(R, N, tr) - attendu) < 0.02, `R=${R}`);
  }
});

test("parts : couple + 3 enfants = 4 ; parent isolé + 1 enfant = 2 ; 2 enfants en alternance + case T = 2", () => {
  assert.equal(nombreDeParts({ situation: "marie", enfants: 3 }).parts, 4);
  assert.equal(nombreDeParts({ situation: "divorce", enfants: 1, parentIsole: true }).parts, 2);
  assert.equal(nombreDeParts({ situation: "divorce", enfantsAlternes: 2, parentIsole: true }).parts, 2);
  assert.equal(nombreDeParts({ situation: "divorce", enfantsAlternes: 1, parentIsole: true }).parts, 1.5);
});

test("célibataire, 30 000 € de salaires : abattement 3 000 €, revenu imposable 27 000 €", () => {
  const r = calculer(sit((s) => { s.declarants[0].salaires = 30000; }));
  assert.equal(r.rni, 27000);
  assert.equal(r.droits, arrondi((27000 - 11600) * 0.11));
  assert.equal(r.statut, "exact");
});

test("abattement 10 % : minimum 509 € et maximum 14 555 €", () => {
  assert.equal(calculer(sit((s) => { s.declarants[0].salaires = 3000; })).rni, 3000 - 509);
  assert.equal(calculer(sit((s) => { s.declarants[0].salaires = 200000; })).rni, 200000 - 14555);
});

test("PER : déduction limitée au plafond disponible", () => {
  const r = calculer(sit((s) => { s.declarants[0].salaires = 52000; s.declarants[0].per = 5000; s.declarants[0].perPlafond = 4000; }));
  assert.equal(r.rni, 52000 - 5200 - 4000);
  assert.ok(r.alertes.some((a) => a.includes("supérieur au plafond")));
});

test("dons 2025 : 75 % limité à 1 000 € pour les dons avant le 14 octobre", () => {
  const r = calculer(sit((s) => { s.declarants[0].salaires = 60000; s.dons.aidePersonnes = 1500; s.dons.aidePersonnesAvant14Oct = 1500; }));
  assert.equal(r.reductions, 750 + 330);
  const r2 = calculer(sit((s) => { s.declarants[0].salaires = 60000; s.dons.aidePersonnes = 1500; s.dons.aidePersonnesAvant14Oct = 0; }));
  assert.equal(r2.reductions, 1125);
});

test("impôt inférieur à 61 € : non mis en recouvrement", () => {
  const r = calculer(sit((s) => { s.declarants[0].salaires = 19550; }));
  assert.ok(r.impotAvantCredits > 0 && r.impotAvantCredits < 61);
  assert.equal(r.impotNet, 0);
});

test("revenus 2026 : statut Projection (barème du PLF 2027 non adopté)", () => {
  const r = calculer(sit((s) => { s.declarants[0].salaires = 52000; }, 2026));
  assert.equal(r.statut, "projection");
});

test("solde : impôt net − prélèvement à la source + avance reçue", () => {
  const r = calculer(sit((s) => { s.declarants[0].salaires = 52000; s.prelevements.pasPreleve = 5000; s.credits.emploiDomicile = 2000; s.prelevements.avanceRecue = 600; }));
  assert.equal(r.solde, r.impotNet - 5000 + 600);
});

test("un don supplémentaire ne peut jamais augmenter l'impôt", () => {
  for (let sal = 10000; sal <= 200000; sal += 7300) {
    const a = calculer(sit((s) => { s.declarants[0].salaires = sal; s.dons.general = 300; }));
    const b = calculer(sit((s) => { s.declarants[0].salaires = sal; s.dons.general = 800; }));
    assert.ok(b.impotNet <= a.impotNet, `salaire ${sal}`);
  }
});

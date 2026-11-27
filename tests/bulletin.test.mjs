// Lecture de bulletins de paie de formats différents (textes synthétiques, montants fictifs)
// et projection du net imposable annuel.
import { test } from "node:test";
import assert from "node:assert/strict";
import { analyserBulletin, salaireImposable, lireMontants, RATIOS } from "../engine/bulletin.js";

const lignes = (t) => t.split("\n");

// Format proche de celui de votre bulletin (cumuls en bas, deux colonnes, décimales à point).
const RYDGE = `SOCIETE EXEMPLE                                                         BULLETIN DE PAIE
                                                                        Du 01-05-2026 au 31-05-2026
Statut                    : Cadre
                                      Libellé                         Unité / Base    Taux    A retenir   A payer   Montant
Salaire forfaitaire                                                                                                3100,00
Dont HS exo. 25%                                                       4,00   22,1000                              88,40
**** BRUT FISCAL ****                                                                                              3250,00
CSG déductible de l'impôt sur le revenu                                3193,13     6,80%         217,13
CSG/CRDS imposable à l'impôt sur le revenu                             3193,13     2,90%          92,60
Net fiscal                                                                                                         2480,25
HC/HS/Rachat jours non imposable net                                                                                 80,10
NET A PAYER AVANT IMPOT SUR LE REVENU                                                                         2402,11
Impôt sur le revenu prélevé à la source [taux personnalisé]                    2480,25        3,1%          76,89

                     Cumuls                                                                NET A
  Plafond SS                  20025.00         Tranche A             16250.00             PAYER :
  Brut                        16250.00         Tranche B
  Net Imposable               12391.40         Tranche C
  Cot. Sal                      3510.00
  Net à payer                 12010.55
Cumul impôt sur le revenu prélevé à la source                                       384,45
Cumul annuel montant net HC/HS/RJ défiscalisés                                      400,50`;

// Tableau récapitulatif horizontal : une ligne « Période », une ligne « Année ».
const HORIZONTAL = `BULLETIN DE SALAIRE                 Période du 01/06/2026 au 30/06/2026
Emploi : Technicien           Statut : Non cadre
SALAIRE DE BASE                       151,67     18,7908              2 850,00
TOTAL BRUT                                                            2 850,00
NET A PAYER                                                           2 129,90
                 Salaire brut      Net imposable     Charges salariales     Impôt prélevé
Période             2 850,00          2 241,18               612,45                98,62
Année              17 100,00         13 447,08             3 674,70               591,72`;

// Colonnes « Mois » et « Cumul annuel » à droite de chaque libellé.
const COLONNES = `Bulletin de paie        Période : mars 2026
Statut : Cadre
                                                      Mois          Cumul annuel
SALAIRE BRUT                                       4 200,00          12 600,00
NET IMPOSABLE                                      3 290,55           9 871,65
Prélèvement à la source   Taux 4,5 %   Base 3 290,55   148,07           444,21
NET A PAYER                                        3 102,11           9 306,33`;

// Libellé sur une ligne, valeur en dessous.
const VERTICAL = `BULLETIN DE PAIE - Période de paie : novembre 2026
Catégorie : employé
Salaire brut          Montant net imposable      Cumul net imposable       Cumul brut
  3 000,00                2 400,00                  26 400,00              33 000,00
Impôt sur le revenu (taux 2,0 %)                                                -48,00`;

// Décembre, montants avec « € », brut cumulé.
const DECEMBRE = `Fiche de paie  ·  Période du 1 déc. 2026 au 31 déc. 2026
Statut cadre
Total brut                     2 750,00 €
Net imposable                  2 100,00 €
Brut cumulé 2026              30 250,00 €
Cumul net imposable 2026      23 100,00 €
Impôt sur le revenu (taux 3,2 %)    -67,20 €`;

test("montants : virgule, point, espaces de milliers, taux ignorés", () => {
  assert.deepEqual(lireMontants("brut 1 234,56 et 1234.56 et 1.234,56 taux 6,80% fin").map((x) => x.v), [1234.56, 1234.56, 1234.56]);
  assert.deepEqual(lireMontants("15,16   21,6086   327,59").map((x) => x.v), [15.16, 327.59]);
});

test("format à cumuls en bas (type RYDGE)", () => {
  const r = analyserBulletin(lignes(RYDGE));
  assert.deepEqual(r.periode, { mois: 5, annee: 2026 });
  assert.equal(r.statut, "cadre");
  assert.equal(r.champs.brutMois, 3250);
  assert.equal(r.champs.netImposableMois, 2480.25);
  assert.equal(r.champs.cumulBrut, 16250);
  assert.equal(r.champs.cumulNetImposable, 12391.4);
  assert.equal(r.champs.pasMois, 76.89);
  assert.equal(r.champs.tauxPAS, 3.1);
  assert.equal(r.champs.cumulPAS, 384.45);
  assert.equal(r.champs.cumulHSExo, 400.5);
  assert.deepEqual(r.alertes, []);
});

test("tableau horizontal Période / Année", () => {
  const r = analyserBulletin(lignes(HORIZONTAL));
  assert.deepEqual(r.periode, { mois: 6, annee: 2026 });
  assert.equal(r.statut, "non_cadre");
  assert.equal(r.champs.brutMois, 2850);
  assert.equal(r.champs.cumulBrut, 17100);
  assert.equal(r.champs.netImposableMois, 2241.18);
  assert.equal(r.champs.cumulNetImposable, 13447.08);
  assert.equal(r.champs.pasMois, 98.62);
  assert.equal(r.champs.cumulPAS, 591.72);
});

test("colonnes Mois / Cumul annuel", () => {
  const r = analyserBulletin(lignes(COLONNES));
  assert.deepEqual(r.periode, { mois: 3, annee: 2026 });
  assert.equal(r.champs.brutMois, 4200);
  assert.equal(r.champs.cumulBrut, 12600);
  assert.equal(r.champs.netImposableMois, 3290.55);
  assert.equal(r.champs.cumulNetImposable, 9871.65);
  assert.equal(r.champs.pasMois, 148.07);
  assert.equal(r.champs.cumulPAS, 444.21);
});

test("valeurs sous les libellés", () => {
  const r = analyserBulletin(lignes(VERTICAL));
  assert.deepEqual(r.periode, { mois: 11, annee: 2026 });
  assert.equal(r.statut, "non_cadre");
  assert.equal(r.champs.brutMois, 3000);
  assert.equal(r.champs.netImposableMois, 2400);
  assert.equal(r.champs.cumulNetImposable, 26400);
  assert.equal(r.champs.cumulBrut, 33000);
  assert.equal(r.champs.pasMois, 48);
});

test("bulletin de décembre : le cumul est exact", () => {
  const r = analyserBulletin(lignes(DECEMBRE));
  assert.deepEqual(r.periode, { mois: 12, annee: 2026 });
  assert.equal(r.champs.cumulNetImposable, 23100);
  assert.equal(r.champs.cumulBrut, 30250);
  const s = salaireImposable({ bulletins: [{ ...r.champs, ...r.periode }] }, 2026);
  assert.equal(s.montant, 23100);
  assert.equal(s.exact, true);
});

test("champ introuvable : alerte claire, pas de valeur inventée", () => {
  const r = analyserBulletin(lignes("BULLETIN\nSalaire de base 151,67 20,00 3 033,40\nNET A PAYER 2 300,00"));
  assert.equal(r.champs.cumulNetImposable, undefined);
  assert.ok(r.alertes.some((a) => /Cumul net imposable non trouvé/.test(a)));
  assert.ok(r.alertes.some((a) => /Mois du bulletin non trouvé/.test(a)));
});

test("projection depuis le dernier bulletin, avec votre ratio personnel", () => {
  const r = analyserBulletin(lignes(RYDGE));
  const mai = { ...r.champs, ...r.periode };
  const s = salaireImposable({ bulletins: [mai] }, 2026);
  const ratio = 12391.4 / 16250;
  assert.equal(s.montant, Math.round(12391.4 + 7 * 3250 * ratio));
  assert.equal(s.exact, false);
  assert.equal(s.pas, Math.round((384.45 + 7 * 76.89) * 100) / 100);
  // Un bulletin plus récent remplace le précédent pour la projection.
  const sept = { mois: 9, annee: 2026, brutMois: 3400, cumulBrut: 29600, cumulNetImposable: 22600 };
  const s2 = salaireImposable({ bulletins: [sept, mai] }, 2026);
  assert.equal(s2.montant, Math.round(22600 + 3 * 3400 * (22600 / 29600)));
  // Les bulletins d'une autre année sont ignorés.
  assert.equal(salaireImposable({ bulletins: [{ ...sept, annee: 2025 }], mode: "bulletins" }, 2026).montant, 0);
});

test("modes de saisie et priorité : net saisi > bulletin > brut", () => {
  const b = { mois: 9, annee: 2026, brutMois: 3400, cumulBrut: 29600, cumulNetImposable: 22600 };
  assert.equal(salaireImposable({ net: 31000, brut: 50000, bulletins: [b] }, 2026).source, "net");
  assert.equal(salaireImposable({ brut: 50000, bulletins: [b] }, 2026).source, "bulletins");
  const brut = salaireImposable({ brut: 40000, cadre: true }, 2026);
  assert.equal(brut.montant, Math.round(40000 * RATIOS.cadre));
  assert.equal(brut.exact, false);
  assert.equal(salaireImposable({ brut: 40000, cadre: false }, 2026).montant, Math.round(40000 * RATIOS.non_cadre));
});

test("brut modifié en cours d'année : prorata et rappel", () => {
  // 40 000 € de janvier à avril, 46 000 € à partir de mai, rappel de 600 €.
  const s = salaireImposable({ brut: 40000, cadre: true, periodes: [{ mois: 5, brut: 46000 }], rappel: 600 }, 2026);
  const brutAn = 40000 * 4 / 12 + 46000 * 8 / 12 + 600;
  assert.equal(s.montant, Math.round(brutAn * RATIOS.cadre));
  assert.equal(s.source, "periodes");
});

test("augmentation rétroactive après le dernier bulletin : mois restants + rappel", () => {
  const oct = { mois: 10, annee: 2026, brutMois: 3500, cumulBrut: 35000, cumulNetImposable: 26000 };
  // 42 000 -> 45 000 € par an au 1er octobre, versée avec rappel sur le bulletin de novembre.
  const s = salaireImposable({ cadre: true, bulletins: [oct], hausse: { ancien: 42000, nouveau: 45000, mois: 10, versement: 11 } }, 2026);
  assert.ok(Math.abs(s.montant - (26000 + 2 * 3500 * 0.74286 + 250 * 3 * RATIOS.cadre)) < 2);
  // Une fois le bulletin de novembre importé (hausse visible), elle n'est plus ajoutée.
  const nov = { mois: 11, annee: 2026, brutMois: 3750, cumulBrut: 39000, cumulNetImposable: 29000 };
  const s2 = salaireImposable({ cadre: true, bulletins: [oct, nov], hausse: { ancien: 42000, nouveau: 45000, mois: 10, versement: 11 } }, 2026);
  assert.equal(s2.extraNet, 0);
  // Augmentation future (mars) vue depuis le bulletin de janvier : 10 mois, pas de rappel.
  const jan = { mois: 1, annee: 2026, brutMois: 3500, cumulBrut: 3500, cumulNetImposable: 2700 };
  const s3 = salaireImposable({ cadre: true, bulletins: [jan], hausse: { ancien: 42000, nouveau: 45000, mois: 3, versement: 3 } }, 2026);
  assert.ok(Math.abs(s3.extraNet - 250 * 10 * RATIOS.cadre) < 0.01);
});

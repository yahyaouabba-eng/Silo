// Compare le moteur Silo à la référence OpenFisca, cas par cas.
import { readFileSync } from "node:fs";
import { calculer } from "../engine/engine.js";
const cases = JSON.parse(readFileSync(new URL("./cases.json", import.meta.url)));
const ref = JSON.parse(readFileSync(new URL("./reference.json", import.meta.url)));
let ok = 0, ko = [], horsP = 0, arrondis = 0;
for (const c of cases) {
  const r = calculer(c);
  const of = ref[c.id];
  const ofImpot = -of.impot_revenu_restant_a_payer;
  const d = Math.abs(r.impotNet - ofImpot);
  if (r.statut === "hors_perimetre") { horsP++; continue; }
  // OpenFisca ne fait pas les arrondis intermédiaires de la DGFiP : un écart d'un euro
  // n'est toléré que si OpenFisca a manipulé des montants non entiers, ou arrondi un
  // crédit d'impôt « au pair » (numpy.round : 0,5 vers le pair, la DGFiP arrondit 0,5 au-dessus).
  const fractions = Math.abs(r.credits - of.credits_impot) === 1 || [of.rni, of.ir_plaf_qf, of.credits_impot, of.reductions].some((v) => v != null && Math.abs(v - Math.round(v)) > 1e-3);
  if (d === 0) ok++;
  else if (d <= 1 && fractions) { ok++; arrondis++; }
  else ko.push({ id: c.id, silo: r.impotNet, openfisca: ofImpot, parts: [r.parts, of.nbptr], rni: [r.rni, of.rni], droits: [r.droits, of.ir_plaf_qf], decote: [r.decote, of.decote], red: [r.reductions, of.reductions], cred: [r.credits, of.credits_impot] });
}
console.log(`${ok}/${cases.length - horsP} cas concordants (dont ${arrondis} à 1 € près, arrondis OpenFisca) · ${horsP} hors périmètre exclus`);
for (const k of ko.slice(0, 25)) console.log(JSON.stringify(k));
process.exitCode = ko.length ? 1 : 0;

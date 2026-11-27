// Génère un jeu de cas reproductible (graine fixe) pour la comparaison avec OpenFisca.
import { writeFileSync } from "node:fs";
import { situationVide } from "../engine/engine.js";

let seed = 42;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const amount = (max) => Math.round(rnd() * max);

const cases = [];
const add = (id, mut) => { const s = situationVide(2025); mut(s); s.id = id; cases.push(s); };

// Cas nommés
add("celib_30k", (s) => { s.declarants[0].salaires = 30000; });
add("celib_decote", (s) => { s.declarants[0].salaires = 19000; });
add("couple_2enf", (s) => { s.foyer.situation = "marie"; s.foyer.enfants = 2; s.declarants[0].salaires = 48000; s.declarants[1].salaires = 32000; });
add("couple_plafonnement", (s) => { s.foyer.situation = "pacse"; s.foyer.enfants = 3; s.declarants[0].salaires = 150000; s.declarants[1].salaires = 90000; });
add("parent_isole_1enf", (s) => { s.foyer.situation = "divorce"; s.foyer.parentIsole = true; s.foyer.enfants = 1; s.declarants[0].salaires = 70000; });
add("parent_isole_alterne", (s) => { s.foyer.situation = "divorce"; s.foyer.parentIsole = true; s.foyer.enfantsAlternes = 2; s.declarants[0].salaires = 60000; });
add("retraite_couple", (s) => { s.foyer.situation = "marie"; s.declarants[0].pensions = 28000; s.declarants[1].pensions = 3000; });
add("dons_emploi", (s) => { s.declarants[0].salaires = 52000; s.dons.general = 500; s.dons.aidePersonnes = 300; s.dons.aidePersonnesAvant14Oct = 300; s.credits.emploiDomicile = 4000; });
add("frais_reels", (s) => { s.declarants[0].salaires = 40000; s.declarants[0].fraisReels = 7000; });
add("foncier_option", (s) => { s.declarants[0].salaires = 45000; s.autres.foncierMicroBrut = 9000; s.autres.dividendes = 3000; s.autres.interets = 500; s.autres.optionBareme = true; });
add("haut_revenu", (s) => { s.declarants[0].salaires = 230000; });
add("garde_moins6", (s) => { s.foyer.situation = "marie"; s.foyer.enfants = 1; s.foyer.enfantsMoins6 = 1; s.declarants[0].salaires = 38000; s.declarants[1].salaires = 25000; s.credits.gardeEnfants = 4200; });

// Cas aléatoires
for (let i = 0; i < 300; i++) {
  add(`rnd_${i}`, (s) => {
    const sit = pick(["celibataire", "marie", "pacse", "divorce", "celibataire", "marie"]);
    s.foyer.situation = sit;
    const couple = sit === "marie" || sit === "pacse";
    s.foyer.enfants = pick([0, 0, 1, 2, 3, 4]);
    s.foyer.enfantsAlternes = rnd() < 0.15 ? pick([1, 2]) : 0;
    s.foyer.parentIsole = !couple && s.foyer.enfants + s.foyer.enfantsAlternes > 0 && rnd() < 0.7;
    s.declarants[0].salaires = pick([0, amount(25000), amount(60000), amount(120000), amount(300000)]);
    if (couple) s.declarants[1].salaires = pick([0, amount(30000), amount(80000)]);
    if (rnd() < 0.2) s.declarants[0].pensions = amount(40000);
    if (rnd() < 0.3) s.dons.general = amount(3000);
    if (rnd() < 0.2) { s.dons.aidePersonnes = amount(1500); s.dons.aidePersonnesAvant14Oct = 0; }
    if (rnd() < 0.2) s.credits.emploiDomicile = amount(14000);
    if (rnd() < 0.15) s.autres.foncierMicroBrut = amount(14000);
  });
}
writeFileSync(new URL("./cases.json", import.meta.url), JSON.stringify(cases, null, 1));
console.log(cases.length, "cas générés");

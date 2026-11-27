// Moteur fiscal Silo : impôt sur le revenu des personnes physiques.
// Fonction pure et déterministe : calculer(situation) -> résultat + trace.
// Aucun accès réseau, aucune estimation libre. Montants en euros.

import { RULES } from "./rules.js";

// Arrondi à l'euro le plus proche (CGI art. 193 et 1657) : 0,50 € compte pour 1 €.
export const arrondi = (x) => Math.floor(x + 0.5 + 1e-9);
const n = (v) => (typeof v === "number" && isFinite(v) && v > 0 ? v : 0);

export function situationVide(annee = 2026) {
  return {
    annee,
    foyer: { situation: "celibataire", enfants: 0, enfantsAlternes: 0, parentIsole: false, enfantsMoins6: 0 },
    declarants: [
      { prenom: "Vous", salaires: 0, fraisReels: null, pensions: 0, per: 0, perPlafond: null },
      { prenom: "Conjoint", salaires: 0, fraisReels: null, pensions: 0, per: 0, perPlafond: null },
    ],
    autres: { foncierMicroBrut: 0, dividendes: 0, interets: 0, optionBareme: false, csgDeductible: 0 },
    charges: { pensionsEnfantsMajeurs: [], pensionsAutres: 0 },
    dons: { aidePersonnes: 0, aidePersonnesAvant14Oct: 0, general: 0 },
    credits: { emploiDomicile: 0, gardeEnfants: 0 },
    prelevements: { pasPreleve: 0, acomptes: 0, avanceRecue: 0 },
  };
}

export const estCouple = (f) => f.situation === "marie" || f.situation === "pacse";

// Nombre de parts (CGI art. 194 et 195).
export function nombreDeParts(foyer) {
  const couple = estCouple(foyer);
  const excl = n(foyer.enfants), alt = n(foyer.enfantsAlternes);
  const veufAvecEnfants = foyer.situation === "veuf" && excl + alt > 0;
  let base = couple || veufAvecEnfants ? 2 : 1;
  let parts = base;
  let rang = 0;
  for (let i = 0; i < excl; i++) { rang++; parts += rang <= 2 ? 0.5 : 1; }
  for (let i = 0; i < alt; i++) { rang++; parts += rang <= 2 ? 0.25 : 0.5; }
  let partT = 0;
  if (!couple && !veufAvecEnfants && foyer.parentIsole && excl + alt > 0) {
    // CGI art. 194, II : 0,5 part si au moins un enfant à charge exclusive ou deux enfants en résidence alternée, 0,25 sinon.
    partT = excl > 0 || alt >= 2 ? 0.5 : 0.25;
    parts += partT;
  }
  return { parts, base: couple ? 2 : 1, partT, veufAvecEnfants };
}

// Droits simples selon le barème pour un revenu R et N parts.
export function bareme(R, N, tranches) {
  const q = R / N;
  let impot = 0, bas = 0;
  for (const t of tranches) {
    if (q > bas) impot += (Math.min(q, t.jusqua) - bas) * t.taux;
    bas = t.jusqua;
  }
  return impot * N;
}

export function tauxMarginalBareme(R, N, tranches) {
  const q = R / N;
  let bas = 0;
  for (const t of tranches) { if (q <= t.jusqua) return t.taux; bas = t.jusqua; }
  return tranches[tranches.length - 1].taux;
}

export function calculer(sit) {
  const R = RULES[sit.annee];
  if (!R) throw new Error(`Année de revenus non prise en charge : ${sit.annee}`);
  const trace = [];
  const alertes = [];
  const horsPerimetre = [];
  const statutsUtilises = new Set();
  const step = (cle, libelle, montant, opts = {}) => {
    trace.push({ cle, libelle, montant, ...opts });
    if (opts.param && opts.param.statut) statutsUtilises.add(opts.param.statut);
    return montant;
  };
  const f = sit.foyer;
  const couple = estCouple(f);
  const decl = couple ? sit.declarants.slice(0, 2) : sit.declarants.slice(0, 1);
  const A = R.abattements;

  // 1. Traitements et salaires, par déclarant
  let totalSalairesNets = 0;
  decl.forEach((d, i) => {
    const sal = arrondi(n(d.salaires));
    if (!sal) return;
    const caseSal = i === 0 ? "1AJ" : "1BJ";
    step(`sal_${i}`, `Salaires (${d.prenom})`, sal, { case: caseSal, source: "CGI art. 79" });
    const forfait = Math.min(Math.max(arrondi(sal * 0.10), A.salairesMin), A.salairesMax, sal);
    let deduction;
    if (d.fraisReels !== null && d.fraisReels !== undefined && d.fraisReels !== "") {
      deduction = Math.min(arrondi(n(d.fraisReels)), sal);
      if (deduction < forfait) alertes.push(`Frais réels de ${d.prenom} inférieurs à l'abattement de 10 % (${fmt(forfait)}) : le forfait est plus avantageux.`);
      step(`frais_${i}`, `Frais réels (${d.prenom})`, -deduction, { source: "CGI art. 83, 3°", case: i === 0 ? "1AK" : "1BK", detail: "Frais professionnels réels justifiés" });
    } else {
      deduction = forfait;
      step(`abat10_${i}`, `Abattement 10 % (${d.prenom})`, -deduction, { param: A, source: A.source, detail: `10 % de ${fmt(sal)}, au minimum ${fmt(A.salairesMin)} et au maximum ${fmt(A.salairesMax)}` });
    }
    totalSalairesNets += sal - deduction;
  });

  // 2. Pensions et retraites : abattement 10 % plafonné par foyer
  const pensions = decl.map((d) => arrondi(n(d.pensions)));
  const totalPensions = pensions.reduce((a, b) => a + b, 0);
  let pensionsNettes = 0;
  if (totalPensions > 0) {
    const abatsInd = pensions.map((p) => (p ? Math.min(Math.max(arrondi(p * 0.10), A.pensionsMin), p) : 0));
    const abat = Math.min(abatsInd.reduce((a, b) => a + b, 0), A.pensionsMaxFoyer);
    step("pensions", "Pensions et retraites", totalPensions, { case: "1AS / 1BS", source: "CGI art. 79" });
    step("abat_pensions", "Abattement 10 % sur pensions", -abat, { param: A, source: A.source, detail: `Minimum ${fmt(A.pensionsMin)} par personne, maximum ${fmt(A.pensionsMaxFoyer)} pour le foyer` });
    pensionsNettes = totalPensions - abat;
  }

  // 3. Revenus fonciers (micro-foncier)
  let foncier = 0;
  const fb = arrondi(n(sit.autres.foncierMicroBrut));
  if (fb > 0) {
    if (fb > A.microFoncierPlafond) horsPerimetre.push("Revenus fonciers bruts au-delà de 15 000 € : régime réel obligatoire, non couvert.");
    foncier = arrondi(fb * (1 - A.microFoncier));
    step("foncier", "Revenus fonciers nets (micro-foncier)", foncier, { case: "4BE", param: A, source: "CGI art. 32", detail: `${fmt(fb)} bruts moins l'abattement forfaitaire de 30 %` });
  }

  // 4. Revenus de capitaux mobiliers
  const div = arrondi(n(sit.autres.dividendes));
  const intr = arrondi(n(sit.autres.interets));
  let rcmBareme = 0;
  let pfu = 0;
  if (div + intr > 0) {
    if (sit.autres.optionBareme) {
      rcmBareme = arrondi(div * (1 - A.dividendes)) + intr;
      step("rcm", "Revenus de capitaux mobiliers (option pour le barème)", rcmBareme, { case: "2DC / 2TR / 2OP", source: "CGI art. 158, 3-2°", detail: "Dividendes après abattement de 40 %, intérêts pour leur montant" });
    } else {
      pfu = arrondi((div + intr) * R.pfu.tauxIR);
      alertes.push("Revenus financiers imposés au prélèvement forfaitaire unique (12,8 %). Les prélèvements sociaux ne sont pas inclus dans ce calcul.");
    }
  }

  const rbg = totalSalairesNets + pensionsNettes + foncier + rcmBareme;
  step("rbg", "Revenu brut global", rbg, { total: true });

  // 5. Charges déductibles
  let charges = 0;
  const csg = arrondi(n(sit.autres.csgDeductible));
  if (csg) { charges += csg; step("csg", "CSG déductible", -csg, { case: "6DE", source: "CGI art. 154 quinquies" }); }
  (sit.charges.pensionsEnfantsMajeurs || []).forEach((p, i) => {
    const v = Math.min(arrondi(n(p)), R.charges.pensionEnfantMajeurMax);
    if (!v) return;
    if (n(p) > R.charges.pensionEnfantMajeurMax) alertes.push(`Pension à l'enfant majeur n° ${i + 1} limitée à ${fmt(R.charges.pensionEnfantMajeurMax)}.`);
    charges += v;
    step(`pa_enf_${i}`, `Pension alimentaire, enfant majeur ${i + 1}`, -v, { case: "6EL", param: R.charges, source: R.charges.source });
  });
  const pAutres = arrondi(n(sit.charges.pensionsAutres));
  if (pAutres) { charges += pAutres; step("pa_autres", "Pensions alimentaires (ascendants, autres)", -pAutres, { case: "6GU", source: "CGI art. 156, II-2°", detail: "Déductible si le bénéficiaire est dans le besoin et si la somme est proportionnée à vos ressources" }); }
  decl.forEach((d, i) => {
    const v = arrondi(n(d.per));
    if (!v) return;
    let ded = v;
    if (d.perPlafond != null && d.perPlafond !== "" ) {
      ded = Math.min(v, arrondi(n(d.perPlafond)));
      if (v > ded) alertes.push(`Versement PER de ${d.prenom} supérieur au plafond disponible : ${fmt(v - ded)} non déductibles.`);
    } else {
      alertes.push(`Plafond PER de ${d.prenom} non renseigné : il figure sur votre dernier avis d'imposition.`);
    }
    charges += ded;
    step(`per_${i}`, `Versements PER (${d.prenom})`, -ded, { case: i === 0 ? "6NS" : "6NT", param: R.per, source: R.per.source });
  });
  const rng = Math.max(0, rbg - charges);
  const rni = arrondi(rng);
  step("rni", "Revenu net imposable", rni, { total: true, source: "CGI art. 193" });

  // 6. Quotient familial et barème
  const P = nombreDeParts(f);
  if (P.veufAvecEnfants) horsPerimetre.push("Veuf avec enfants à charge : le plafonnement spécifique n'est pas encore couvert.");
  step("parts", "Nombre de parts", P.parts, { unite: "parts", source: "CGI art. 194 et 195" });
  const tr = R.bareme.tranches;
  statutsUtilises.add(R.bareme.statut);
  const impotParts = bareme(rni, P.parts, tr);
  let droits = impotParts;
  let plafonnement = 0;
  if (P.parts > P.base) {
    const impotRef = bareme(rni, P.base, tr);
    const Q = R.quotient;
    const extra = P.parts - P.base;
    let cap;
    if (P.partT > 0) {
      cap = Q.plafondParentIsole * (P.partT / 0.5) + ((extra - 2 * P.partT) / 0.5) * Q.plafondDemiPart;
    } else {
      cap = (extra / 0.5) * Q.plafondDemiPart;
    }
    statutsUtilises.add(Q.statut);
    const avantage = impotRef - impotParts;
    if (avantage > cap) {
      droits = impotRef - cap;
      plafonnement = avantage - cap;
    }
    step("qf", "Avantage du quotient familial", -arrondi(Math.min(avantage, cap)), { param: Q, source: Q.source, detail: plafonnement > 0 ? `Avantage plafonné à ${fmt(arrondi(cap))} (gain théorique ${fmt(arrondi(avantage))})` : `Avantage complet, sous le plafond de ${fmt(arrondi(cap))}` });
  }
  droits = arrondi(droits);
  step("droits", "Impôt selon le barème", droits, { total: true, param: R.bareme, source: R.bareme.source, detail: detailBareme(rni, P.parts, tr) });

  // 7. Décote
  const D = R.decote;
  const seuil = couple ? D.seuilCouple : D.seuilSeul;
  let decote = 0;
  if (droits > 0 && droits < seuil / D.taux) {
    decote = Math.min(droits, arrondi(seuil - D.taux * droits));
    statutsUtilises.add(D.statut);
    step("decote", "Décote", -decote, { param: D, source: D.source, detail: `${fmt(seuil)} − 45,25 % × ${fmt(droits)}` });
  }
  const impotApresDecote = droits - decote;

  // 8. Réductions d'impôt : dons
  const Dn = R.dons;
  let reductions = 0;
  let reportDons = 0;
  const aide = arrondi(n(sit.dons.aidePersonnes));
  const general = arrondi(n(sit.dons.general));
  if (aide + general > 0) {
    let base75;
    if (sit.annee === 2025) {
      const avant = Math.min(arrondi(n(sit.dons.aidePersonnesAvant14Oct)), aide);
      base75 = Math.min(Math.min(avant, Dn.plafondAidePersonnesAvant14Oct) + (aide - avant), Dn.plafondAidePersonnes);
    } else {
      base75 = Math.min(aide, Dn.plafondAidePersonnes);
    }
    const base66brute = general + (aide - base75);
    const limite = arrondi(rni * Dn.limiteRevenu);
    const base66 = Math.min(base66brute, Math.max(0, limite - base75));
    reportDons = base66brute - base66;
    const red = arrondi(base75 * Dn.tauxAidePersonnes) + arrondi(base66 * Dn.tauxGeneral);
    statutsUtilises.add(Dn.statut);
    if (reportDons > 0) alertes.push(`${fmt(reportDons)} de dons dépassent la limite de 20 % du revenu imposable : reportables sur 5 ans.`);
    reductions += red;
    step("dons", "Réduction pour dons", -red, { case: "7UD / 7UF", param: Dn, source: Dn.source, detail: `75 % de ${fmt(base75)} + 66 % de ${fmt(base66)}` });
  }
  const reductionsImputees = Math.min(reductions, impotApresDecote);
  if (reductions > reductionsImputees) alertes.push(`${fmt(reductions - reductionsImputees)} de réduction d'impôt non utilisés (impôt insuffisant).`);
  const impotApresReductions = impotApresDecote - reductionsImputees;

  // 9. Impositions à taux proportionnel
  if (pfu) step("pfu", "Prélèvement forfaitaire unique (part impôt, 12,8 %)", pfu, { case: "2DC / 2TR", source: R.pfu.source, detail: `12,8 % de ${fmt(div + intr)}` });
  let impotAvantCredits = impotApresReductions + pfu;

  // 10. Crédits d'impôt
  const C = R.credits;
  let credits = 0;
  const ed = arrondi(n(sit.credits.emploiDomicile));
  if (ed) {
    const nbMaj = n(f.enfants) + n(f.enfantsAlternes) * 0.5;
    const plafond = Math.min(C.emploiDomicilePlafond + C.emploiDomicileMajoration * nbMaj, C.emploiDomicilePlafondMax);
    const c = arrondi(Math.min(ed, plafond) * C.emploiDomicileTaux);
    credits += c;
    statutsUtilises.add(C.statut);
    step("ed", "Crédit emploi à domicile", -c, { case: "7DB", param: C, source: C.source, detail: `50 % de ${fmt(Math.min(ed, plafond))} (plafond ${fmt(plafond)})` });
  }
  const ge = arrondi(n(sit.credits.gardeEnfants));
  if (ge) {
    const nb = n(f.enfantsMoins6);
    if (!nb) alertes.push("Frais de garde saisis sans enfant de moins de 6 ans déclaré.");
    const plafond = C.gardePlafondParEnfant * nb;
    const c = arrondi(Math.min(ge, plafond) * C.gardeTaux);
    credits += c;
    step("garde", "Crédit frais de garde (moins de 6 ans)", -c, { case: "7GA", param: C, source: C.source, detail: `50 % de ${fmt(Math.min(ge, plafond))}` });
  }

  // 11. Seuils de recouvrement
  const Rc = R.recouvrement;
  let impotNet;
  if (credits === 0) {
    impotNet = impotAvantCredits < Rc.seuilAvantCredits ? 0 : impotAvantCredits;
    if (impotAvantCredits > 0 && impotNet === 0) step("seuil", "Impôt non mis en recouvrement (moins de 61 €)", -impotAvantCredits, { source: Rc.source });
  } else {
    impotNet = impotAvantCredits - credits;
    if (impotNet > 0 && impotNet < Rc.seuilApresCredits) impotNet = 0;
  }
  step("net", impotNet >= 0 ? "Impôt net" : "Restitution (crédits d'impôt)", impotNet, { total: true });

  // 12. Prélèvement à la source et solde
  const pr = sit.prelevements;
  const pas = arrondi(n(pr.pasPreleve)) + arrondi(n(pr.acomptes));
  const avance = arrondi(n(pr.avanceRecue));
  const solde = impotNet - pas + avance;
  if (pas) step("pas", "Déjà prélevé à la source", -pas);
  if (avance) step("avance", "Avance de crédits reçue en janvier", avance, { detail: "Déduite de votre remboursement" });
  step("solde", solde >= 0 ? "Solde à payer" : "Remboursement attendu", solde, { total: true });

  const rfr = rni + (sit.autres.optionBareme ? 0 : div + intr);
  if (rfr > (couple ? 500000 : 250000)) horsPerimetre.push("Revenu supérieur au seuil de la contribution sur les hauts revenus : non couverte.");

  let statut = "exact";
  if (R.statut !== "definitif" || statutsUtilises.has("projet") || statutsUtilises.has("hypothese")) statut = "projection";
  if (horsPerimetre.length) statut = "hors_perimetre";

  const res = {
    annee: sit.annee, statut, regles: R,
    parts: P.parts, rbg, rni, droits, decote, plafonnement: arrondi(plafonnement),
    reductions: reductionsImputees, credits, pfu, impotAvantCredits, impotNet, solde, rfr, reportDons,
    tauxMarginal: tauxMarginalBareme(rni, P.parts, tr),
    revenusDeclares: decl.reduce((a, d) => a + arrondi(n(d.salaires)), 0) + totalPensions + fb + div + intr,
    tauxMoyen: 0,
    trace, alertes, horsPerimetre,
  };
  res.tauxMoyen = res.revenusDeclares > 0 ? Math.max(0, impotNet) / res.revenusDeclares : 0;
  return res;
}

function detailBareme(R, N, tranches) {
  const q = R / N;
  const lignes = [`Quotient : ${fmt(R)} / ${N} part${N > 1 ? "s" : ""} = ${fmt(q, 2)}`];
  let bas = 0;
  for (const t of tranches) {
    if (q > bas) {
      const haut = Math.min(q, t.jusqua);
      lignes.push(`${Math.round(t.taux * 100)} % × (${fmt(haut, 0)} − ${fmt(bas, 0)}) = ${fmt((haut - bas) * t.taux, 2)}`);
    }
    bas = t.jusqua;
  }
  if (N !== 1) lignes.push(`× ${N} parts`);
  return lignes.join("\n");
}

export function fmt(v, dec = 0) {
  const s = Math.abs(v).toLocaleString("fr-FR", { minimumFractionDigits: dec, maximumFractionDigits: dec }).replace(/ /g, " ");
  return (v < 0 ? "− " : "") + s + " €";
}

// Effet d'une modification : différence d'impôt net entre deux situations.
export function effet(sitAvant, sitApres) {
  const a = calculer(sitAvant), b = calculer(sitApres);
  return { avant: a, apres: b, deltaImpot: b.impotNet - a.impotNet, deltaSolde: b.solde - a.solde };
}

// Taux marginal effectif : impôt supplémentaire pour 1 000 € de salaire en plus.
export function tauxMarginalEffectif(sit) {
  const plus = structuredClone(sit);
  plus.declarants[0].salaires = n(plus.declarants[0].salaires) + 1000;
  return (calculer(plus).impotNet - calculer(sit).impotNet) / 1000;
}

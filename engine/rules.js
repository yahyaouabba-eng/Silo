// Référentiel des règles fiscales, une entrée par année de revenus.
// Chaque paramètre porte sa source. statut : "definitif" | "projet" | "hypothese".
// Les montants sont en euros.

const BROCHURE_2026 = "Brochure pratique IR 2026 (DGFiP), aide-mémoire et p. 369-379";
const LF_2026 = "Loi n° 2026-103 du 19 février 2026 de finances pour 2026";

export const RULES = {
  2025: {
    annee: 2025,
    statut: "definitif",
    libelle: "Revenus 2025 · déclaration 2026",
    sources: [LF_2026, BROCHURE_2026, "CGI art. 193, 197, 1657"],
    bareme: {
      statut: "definitif",
      source: `${LF_2026}, art. 2 · CGI art. 197`,
      tranches: [
        { jusqua: 11600, taux: 0 },
        { jusqua: 29579, taux: 0.11 },
        { jusqua: 84577, taux: 0.30 },
        { jusqua: 181917, taux: 0.41 },
        { jusqua: Infinity, taux: 0.45 },
      ],
    },
    quotient: {
      statut: "definitif",
      source: "CGI art. 197, I-2 · " + BROCHURE_2026,
      plafondDemiPart: 1807,
      plafondParentIsole: 4262, // deux premières demi-parts, case T
    },
    decote: {
      statut: "definitif",
      source: "CGI art. 197, I-4 · " + BROCHURE_2026,
      seuilSeul: 897,
      seuilCouple: 1483,
      taux: 0.4525,
    },
    abattements: {
      statut: "definitif",
      source: "CGI art. 83, 3° et 158, 5-a · " + BROCHURE_2026,
      salairesMin: 509,
      salairesMax: 14555,
      pensionsMin: 454,
      pensionsMaxFoyer: 4439,
      microFoncier: 0.30,
      microFoncierPlafond: 15000,
      dividendes: 0.40,
    },
    charges: {
      statut: "definitif",
      source: "CGI art. 156, II-2° · " + BROCHURE_2026,
      pensionEnfantMajeurMax: 6855,
      hebergementAscendantForfait: 4075,
    },
    dons: {
      statut: "definitif",
      source: "CGI art. 200 · " + BROCHURE_2026,
      tauxAidePersonnes: 0.75,
      plafondAidePersonnesAvant14Oct: 1000, // dons du 1.1 au 13.10.2025
      plafondAidePersonnes: 2000, // total avec dons du 14.10 au 31.12.2025
      tauxGeneral: 0.66,
      limiteRevenu: 0.20,
    },
    credits: {
      statut: "definitif",
      source: "CGI art. 199 sexdecies et 200 quater B · " + BROCHURE_2026,
      emploiDomicileTaux: 0.5,
      emploiDomicilePlafond: 12000,
      emploiDomicileMajoration: 1500,
      emploiDomicilePlafondMax: 15000,
      gardeTaux: 0.5,
      gardePlafondParEnfant: 3500,
    },
    per: {
      statut: "definitif",
      source: "CGI art. 163 quatervicies · " + BROCHURE_2026,
      plafondMin: 4637,
      plafondMax: 37094,
    },
    pfu: { statut: "definitif", source: "CGI art. 200 A", tauxIR: 0.128 },
    recouvrement: {
      statut: "definitif",
      source: "CGI art. 1657, 1 bis · " + BROCHURE_2026,
      seuilAvantCredits: 61,
      seuilApresCredits: 12,
    },
  },
};

// Revenus 2026 : projet de loi de finances pour 2027 (barème +2,1 %), non adopté.
// Les autres seuils indexés sont une HYPOTHÈSE (+2,1 %) tant que la loi n'est pas votée.
const idx = (v) => Math.round(v * 1.021);
const r25 = RULES[2025];
RULES[2026] = {
  ...structuredClone(r25),
  annee: 2026,
  statut: "projet",
  libelle: "Revenus 2026 · déclaration 2027",
  sources: ["PLF 2027, art. 2 (texte déposé le 1er octobre 2026, non adopté)", "Hypothèse : autres seuils indexés de 2,1 %"],
  bareme: {
    statut: "projet",
    source: "PLF 2027, art. 2 (projet)",
    tranches: [
      { jusqua: 11844, taux: 0 },
      { jusqua: 30200, taux: 0.11 },
      { jusqua: 86353, taux: 0.30 },
      { jusqua: 185737, taux: 0.41 },
      { jusqua: Infinity, taux: 0.45 },
    ],
  },
  quotient: { ...r25.quotient, statut: "hypothese", source: "Hypothèse : indexation de 2,1 %", plafondDemiPart: idx(1807), plafondParentIsole: idx(4262) },
  decote: { ...r25.decote, statut: "hypothese", source: "Hypothèse : indexation de 2,1 %", seuilSeul: idx(897), seuilCouple: idx(1483) },
  abattements: { ...r25.abattements, statut: "hypothese", source: "Hypothèse : indexation de 2,1 %", salairesMin: idx(509), salairesMax: idx(14555), pensionsMin: idx(454), pensionsMaxFoyer: idx(4439) },
  charges: { ...r25.charges, statut: "hypothese", source: "Hypothèse : indexation de 2,1 %", pensionEnfantMajeurMax: idx(6855), hebergementAscendantForfait: idx(4075) },
  dons: { ...r25.dons, statut: "hypothese", source: "Hypothèse : plafond 75 % maintenu à 2 000 €", plafondAidePersonnesAvant14Oct: 2000, plafondAidePersonnes: 2000 },
  per: { ...r25.per, statut: "definitif", source: "CGI art. 163 quatervicies · PASS 2025 = 47 100 €", plafondMin: 4710, plafondMax: 37680 },
};

export const ANNEES = Object.keys(RULES).map(Number).sort();

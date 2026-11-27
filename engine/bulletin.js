// Lecture d'un bulletin de paie et projection du salaire imposable annuel.
// Fonctions pures, sans réseau : elles reçoivent le texte déjà extrait du PDF, ligne par ligne,
// les colonnes étant approximées par des espaces (comme « pdftotext -layout »).
// Les bulletins n'ont pas de format unique : on cherche chaque information par plusieurs libellés,
// on la classe « mois » ou « cumul » selon le contexte, puis on contrôle la cohérence.

export const MOIS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
const MOIS_COURTS = ["janv", "fevr", "mars", "avr", "mai", "juin", "juil", "aout", "sept", "oct", "nov", "dec"];

// Minuscules, sans accents, longueur conservée (les positions servent de colonnes).
export function normaliser(s) {
  return String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[  \t]/g, " ").replace(/[’']/g, "'").toLowerCase();
}

// Montants d'une ligne normalisée, avec leur position. Exige deux décimales (1 234,56 ; 1.234,56 ; 1234.56).
const RE_MONTANT = /(?<![\d.,])-?(?:\d{1,3}(?:[ .]\d{3})+|\d+)[.,]\d{2}(?![\d])/g;
export function lireMontants(ligne) {
  const out = [];
  for (const m of ligne.matchAll(RE_MONTANT)) {
    const apres = ligne.slice(m.index + m[0].length, m.index + m[0].length + 3);
    if (/^\s?%/.test(apres)) continue; // un taux, pas un montant
    let t = m[0].replace(/ /g, "");
    if (/,\d{2}$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
    else t = t.replace(/\.(?=\d{3}[.])/g, "");
    out.push({ v: parseFloat(t), debut: m.index, fin: m.index + m[0].length });
  }
  return out;
}
const lireTaux = (s) => { const m = s.match(/(\d+(?:[.,]\d+)?)\s?%/); return m ? parseFloat(m[1].replace(",", ".")) : null; };

// Libellés reconnus. Chaque entrée : expression, exclusions, et si le libellé implique un cumul.
const LIBELLES = {
  brut: { re: /(salaire brut|total brut|brut fiscal|brut soumis|remuneration brute|brut imposable|\bbrut\b)/, sauf: /(net|taux|abattu|plafond|chomage|tranche)/ },
  netImposable: { re: /(net imposable|net fiscal|montant net imposable|net a declarer|revenu imposable|salaire imposable|cumul imposable|\bimposable\b)/, sauf: /(csg|crds|non[ -]?imposable|base imposable)/ },
  pas: { re: /(impot sur le revenu preleve|impot preleve|prelevement a la source|prelev\.? a la source|retenue a la source|\bp\.?a\.?s\.?\b|impot sur le revenu)/, sauf: /(csg|crds|net a payer avant|avant impot|avant prelevement|taux neutre applique sur|imposable a l'impot)/ },
  hsExo: { re: /((heures? sup|h\.? ?sup|\bhs\b|hc\/hs|rachat).*(exo|defisc|non imposable)|(exo|defisc).*(heures? sup|\bhs\b))/, sauf: /(csg|crds|brut)/ },
};
const est = (champ, s) => LIBELLES[champ].re.test(s) && !LIBELLES[champ].sauf.test(s);
const MOT_CUMUL = /(cumul|cumule|cumulee|depuis le 1er janvier|annuel|annee|exercice)/;

// Période du bulletin : mois et année.
export function lirePeriode(lignes) {
  const tout = lignes.join("\n");
  let m = tout.match(/du\s+(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})\s+au\s+(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/);
  if (m) return { mois: +m[5], annee: +m[6] };
  m = tout.match(/(?:periode|mois|paie|bulletin)[^\n]{0,30}?\b(0?[1-9]|1[0-2])[\/.-](20\d{2})\b/);
  if (m) return { mois: +m[1], annee: +m[2] };
  const noms = MOIS.map((x, i) => [x, i]).concat(MOIS_COURTS.map((x, i) => [x, i]));
  const reNom = new RegExp(`\\b(${noms.map(([x]) => x).join("|")})\\.?\\s+(20\\d{2})\\b`, "g");
  const trouves = [...tout.matchAll(reNom)];
  if (trouves.length) {
    // On préfère une mention proche de « période » ou « mois », sinon la première.
    const pref = trouves.find((t) => /(periode|mois|paie)[^\n]{0,25}$/.test(tout.slice(Math.max(0, t.index - 30), t.index))) || trouves[0];
    const i = noms.find(([x]) => x === pref[1])[1];
    return { mois: i + 1, annee: +pref[2] };
  }
  m = tout.match(/au\s+(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/);
  if (m) return { mois: +m[2], annee: +m[3] };
  return { mois: null, annee: null };
}

export function lireStatut(lignes) {
  const tout = lignes.join("\n");
  if (/non[ -]?cadre|\b(ouvrier|employe|etam|agent de maitrise)\b/.test(tout) && !/statut\s*:?\s*cadre/.test(tout)) return "non_cadre";
  if (/\bcadre\b/.test(tout)) return "cadre";
  return null;
}

// Analyse principale. `lignesBrutes` : texte du PDF, une chaîne par ligne.
export function analyserBulletin(lignesBrutes) {
  const L = lignesBrutes.map(normaliser);
  const periode = lirePeriode(L);
  const statut = lireStatut(L);
  const cand = { brut: [], netImposable: [], pas: [], hsExo: [] };
  const colsCumul = [];
  let zoneCumul = 0; // nombre de lignes restantes dans un bloc « Cumuls »

  for (let k = 0; k < L.length; k++) {
    const l = L[k];
    if (!l.trim()) continue;
    const montants = lireMontants(l);
    // Colonnes d'en-tête « Cumul » / « Année » (tableaux à deux colonnes mois et cumul).
    if (montants.length === 0) for (const m of l.matchAll(/\b(cumuls?|annee|cumul annuel)\b/g)) colsCumul.push(m.index + m[0].length / 2);
    // Un titre « Cumuls » sans montant ouvre un bloc de cumuls pour les lignes suivantes.
    if (/^\s*cumuls?( annuels?)?(\s{2,}|$)/.test(l) && montants.length === 0 && !/(mois|periode)/.test(l) && !Object.keys(LIBELLES).some((c) => est(c, l))) { zoneCumul = 12; continue; }

    // Tableau horizontal : une ligne de titres puis des lignes « Période / Mois » et « Année / Cumul ».
    const titres = enTetes(l);
    if (titres.filter((t) => t.champ).length >= 2 && montants.length === 0) {
      for (let j = k + 1; j < Math.min(L.length, k + 5); j++) {
        const lj = L[j], mj = lireMontants(lj);
        if (!mj.length) continue;
        const debut = lj.trim().slice(0, 25);
        const type = MOT_CUMUL.test(debut) ? "cumul" : /(periode|mois|du mois|courant)/.test(debut) ? "mois" : null;
        if (!type) continue;
        for (const a of mj) {
          const t = plusProche(titres, (a.debut + a.fin) / 2);
          if (t) cand[t.champ].push({ v: a.v, type, ligne: j, fiable: true, via: "tableau" });
        }
      }
    }

    // Libellé suivi de son (ou ses) montant(s) sur la même ligne.
    const segments = decouper(l);
    for (const sg of segments) {
      if (!sg.champ) continue;
      let ms = montants.filter((a) => a.debut >= sg.fin && a.debut < sg.limite);
      if (!ms.length && montants.length === 0) {
        // Valeur sur la ligne suivante, sous le libellé.
        const suiv = (L[k + 1] || "");
        ms = lireMontants(suiv).filter((a) => a.fin >= sg.debut - 4 && a.debut <= sg.fin + 12);
      }
      if (!ms.length) continue;
      const ctxCumul = MOT_CUMUL.test(sg.texte) || zoneCumul > 0;
      if (sg.champ === "pas") {
        const taux = lireTaux(l.slice(sg.fin));
        const der = ms[ms.length - 1];
        if (ms.length >= 2 && !ctxCumul && colsCumul.some((c) => Math.abs(c - (der.debut + der.fin) / 2) < 16)) {
          // … montant du mois, puis cumul dans la colonne « Cumul ».
          cand.pas.push({ v: Math.abs(ms[ms.length - 2].v), type: "mois", ligne: k, fiable: true, taux, base: ms.length >= 3 ? ms[0].v : null });
          cand.pas.push({ v: Math.abs(der.v), type: "cumul", ligne: k, fiable: true, taux: null });
          continue;
        }
        const v = der.v; // base, taux, puis montant retenu
        cand.pas.push({ v: Math.abs(v), type: ctxCumul ? "cumul" : "mois", ligne: k, fiable: ctxCumul || ms.length >= 2 || taux !== null, taux, base: ms.length >= 2 ? ms[0].v : null });
        continue;
      }
      if (ms.length >= 2 && !ctxCumul && colsCumul.some((c) => Math.abs(c - (ms[1].debut + ms[1].fin) / 2) < 16)) {
        // Colonnes « mois » puis « cumul » sur la même ligne.
        const [a, b] = ms;
        if (b.v >= a.v) { cand[sg.champ].push({ v: a.v, type: "mois", ligne: k, fiable: true }); cand[sg.champ].push({ v: b.v, type: "cumul", ligne: k, fiable: true }); continue; }
      }
      const prefNet = sg.champ === "hsExo" && /\bnet\b/.test(sg.texte);
      cand[sg.champ].push({ v: sg.champ === "hsExo" ? ms[ms.length - 1].v : ms[0].v, type: ctxCumul ? "cumul" : null, ligne: k, fiable: ctxCumul, net: prefNet });
    }
    if (zoneCumul > 0) zoneCumul--;
  }
  return conclure(cand, periode, statut);
}

// Découpe une ligne en segments « libellé reconnu → jusqu'au libellé suivant ».
function decouper(l) {
  const marques = [];
  for (const champ of Object.keys(LIBELLES)) {
    const re = new RegExp(LIBELLES[champ].re.source, "g");
    for (const m of l.matchAll(re)) marques.push({ champ, debut: m.index, fin: m.index + m[0].length });
  }
  // Mots-clés des autres colonnes (Tranche A, Plafond SS…) : ils bornent un segment.
  for (const m of l.matchAll(/(tranche [abc12]|plafond|cot\.? ?(pat|sal)|net a payer|net social|heures|date de|mode de)/g)) marques.push({ champ: null, debut: m.index, fin: m.index + m[0].length });
  marques.sort((a, b) => a.debut - b.debut || b.fin - a.fin);
  const segs = [];
  for (const mq of marques) {
    const der = segs[segs.length - 1];
    if (der && mq.debut < der.fin) continue; // chevauchement
    segs.push({ ...mq });
  }
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    // Le texte du segment commence au début de son groupe de mots, pour repérer « cumul », « net »…
    const avant = l.slice(0, s.debut);
    const gaps = [...avant.matchAll(/\s{3,}/g)];
    const debutTexte = gaps.length ? gaps[gaps.length - 1].index : 0;
    const limite = i + 1 < segs.length ? segs[i + 1].debut : Infinity;
    const reste = l.slice(s.fin);
    const arret = reste.search(/\s{3,}|\d/);
    const finTexte = Math.min(limite, arret >= 0 ? s.fin + arret : l.length);
    s.limite = limite;
    s.texte = l.slice(Math.max(0, debutTexte), finTexte);
    if (s.champ && LIBELLES[s.champ].sauf.test(s.texte)) s.champ = null;
  }
  return segs;
}

// Groupes de mots d'une ligne d'en-tête (séparés par deux espaces ou plus), chacun relié à un champ s'il est reconnu.
function enTetes(l) {
  const out = [];
  for (const m of l.matchAll(/\S+(?: \S+)*/g)) {
    const champ = Object.keys(LIBELLES).find((c) => est(c, m[0])) || null;
    out.push({ champ, centre: m.index + m[0].length / 2 });
  }
  return out;
}
const plusProche = (titres, x) => { let best = null, d = Infinity; for (const t of titres) { const e = Math.abs(t.centre - x); if (e < d) { d = e; best = t; } } return d < 25 && best.champ ? best : null; };

// Choix final des valeurs et contrôles de cohérence.
function conclure(cand, periode, statut) {
  const champs = {}, fiabilite = {}, alertes = [];
  const pose = (k, v, f) => { if (v !== null && v !== undefined && isFinite(v)) { champs[k] = Math.round(v * 100) / 100; fiabilite[k] = f; } };

  const trier = (liste, ref) => {
    // Sépare mois et cumul. Sans indication, la plus grande valeur est le cumul (un cumul ne peut pas être inférieur au mois).
    let mois = liste.filter((c) => c.type === "mois"), cumul = liste.filter((c) => c.type === "cumul");
    const libres = liste.filter((c) => c.type === null);
    if (libres.length) {
      const vals = [...new Set(libres.map((c) => c.v))].sort((a, b) => a - b);
      if (vals.length >= 2) { mois.push({ ...libres.find((c) => c.v === vals[0]), fiable: true }); cumul.push({ ...libres.find((c) => c.v === vals[vals.length - 1]), fiable: true }); }
      else {
        const v = vals[0], c0 = libres[0];
        if (cumul.length && !mois.length && v < cumul[0].v) mois.push({ ...c0, fiable: true });
        else if (mois.length && !cumul.length && v > mois[0].v) cumul.push({ ...c0, fiable: true });
        else if (!mois.length && !cumul.length && ref) {
          // Une seule valeur : on la classe par comparaison avec le brut du mois et le brut cumulé.
          const r = (x) => (x ? v / x : 0);
          if (ref.cumul && r(ref.cumul) > 0.5 && r(ref.cumul) < 1.1 && !(ref.mois && r(ref.mois) > 0.5 && r(ref.mois) < 1.1)) cumul.push({ ...c0, fiable: false });
          else mois.push({ ...c0, fiable: false });
        } else if (!mois.length && !cumul.length) mois.push({ ...c0, fiable: false });
      }
    }
    const pick = (arr, max) => (arr.length ? arr.reduce((a, b) => ((max ? b.v > a.v : b.fiable && !a.fiable) ? b : a)) : null);
    return { mois: pick(mois, false), cumul: pick(cumul, true) };
  };

  const b = trier(cand.brut, null);
  pose("brutMois", b.mois?.v, b.mois?.fiable ? "lu" : "deduit");
  pose("cumulBrut", b.cumul?.v, b.cumul?.fiable ? "lu" : "deduit");
  const ni = trier(cand.netImposable, { mois: champs.brutMois, cumul: champs.cumulBrut });
  pose("netImposableMois", ni.mois?.v, ni.mois?.fiable ? "lu" : "deduit");
  pose("cumulNetImposable", ni.cumul?.v, ni.cumul?.fiable ? "lu" : "deduit");

  const pm = cand.pas.filter((c) => c.type === "mois"), pc = cand.pas.filter((c) => c.type === "cumul");
  const pasM = pm.find((c) => c.taux !== null) || pm[0];
  if (pasM) { pose("pasMois", pasM.v, pasM.fiable ? "lu" : "deduit"); if (pasM.taux !== null) pose("tauxPAS", pasM.taux, "lu"); if (!champs.netImposableMois && pasM.base) pose("netImposableMois", pasM.base, "deduit"); }
  if (pc.length) pose("cumulPAS", Math.max(...pc.map((c) => c.v)), "lu");

  const hs = trier(cand.hsExo.filter((c) => c.net || !cand.hsExo.some((x) => x.net && x.type === c.type)), null);
  pose("hsExoMois", hs.mois?.v, "lu");
  pose("cumulHSExo", hs.cumul?.v, "lu");

  // Mois de janvier : le cumul est le mois.
  if (periode.mois === 1) {
    if (champs.cumulBrut == null && champs.brutMois != null) pose("cumulBrut", champs.brutMois, "deduit");
    if (champs.cumulNetImposable == null && champs.netImposableMois != null) pose("cumulNetImposable", champs.netImposableMois, "deduit");
    if (champs.cumulPAS == null && champs.pasMois != null) pose("cumulPAS", champs.pasMois, "deduit");
  }
  // Repli : cumul net imposable déduit du brut cumulé et du ratio du mois.
  if (champs.cumulNetImposable == null && champs.cumulBrut && champs.brutMois && champs.netImposableMois) {
    pose("cumulNetImposable", champs.cumulBrut * (champs.netImposableMois / champs.brutMois), "deduit");
    alertes.push("Cumul net imposable absent du bulletin : déduit du brut cumulé et du ratio du mois. Vérifiez-le.");
  }

  // Contrôles.
  if (champs.cumulNetImposable && champs.cumulBrut && champs.cumulNetImposable > champs.cumulBrut * 1.05) alertes.push("Le net imposable cumulé dépasse le brut cumulé : une valeur a probablement été mal lue.");
  if (champs.netImposableMois && champs.brutMois && champs.netImposableMois > champs.brutMois * 1.1) alertes.push("Le net imposable du mois dépasse le brut du mois : vérifiez ces deux montants.");
  if (periode.mois && champs.cumulBrut && champs.brutMois) {
    const moy = champs.cumulBrut / periode.mois;
    if (moy > champs.brutMois * 3 || moy < champs.brutMois / 3) alertes.push("Le brut cumulé paraît incohérent avec le mois du bulletin : vérifiez la période et les cumuls.");
  }
  if (!periode.mois) alertes.push("Mois du bulletin non trouvé : indiquez-le.");
  if (champs.cumulNetImposable == null) alertes.push("Cumul net imposable non trouvé : saisissez-le (il figure en bas du bulletin, souvent dans « Cumuls »).");

  return { periode, statut, champs, fiabilite, alertes };
}

// ---------- Projection du salaire net imposable de l'année ----------

// Ratios standards net imposable / brut (hors heures supplémentaires exonérées et avantages).
// Estimation : cotisations salariales déductibles d'environ 22 % (non-cadre) ou 25 % (cadre),
// plus la CSG/CRDS non déductible (2,9 % de 98,25 % du brut) réintégrée dans le net imposable.
export const RATIOS = { cadre: 0.78, non_cadre: 0.8 };

const r2 = (x) => Math.round(x * 100) / 100;

// cfg : { mode, net, brut, cadre, periodes:[{mois, brut}], rappel, bulletins:[…], primes }
// Retour : { montant, source, exact, detail, pas, lignes }
export function salaireImposable(cfg, annee) {
  cfg = cfg || {};
  const v = (x) => (typeof x === "number" && isFinite(x) ? x : 0);
  // Priorité : net saisi > dernier bulletin > brut.
  if (cfg.mode === "net" || (!cfg.mode && v(cfg.net) > 0)) return { montant: Math.round(v(cfg.net)), source: "net", exact: true, detail: "Net imposable annuel saisi.", pas: null };
  const bul = (cfg.bulletins || []).filter((b) => b.annee === annee && b.mois && b.cumulNetImposable > 0).sort((a, b) => a.mois - b.mois);
  if (cfg.mode === "bulletins" || (!cfg.mode && bul.length)) {
    if (!bul.length) return { montant: 0, source: "bulletins", exact: false, detail: "Aucun bulletin de cette année.", pas: null };
    const d = bul[bul.length - 1];
    const reste = 12 - d.mois;
    const ratio = d.cumulBrut > 0 ? d.cumulNetImposable / d.cumulBrut : d.brutMois > 0 && d.netImposableMois > 0 ? d.netImposableMois / d.brutMois : null;
    const brutMois = v(d.brutMoisHabituel) || v(d.brutMois) || (d.cumulBrut ? d.cumulBrut / d.mois : 0);
    const netMois = ratio !== null && brutMois ? brutMois * ratio : v(d.netImposableMois);
    const primes = v(cfg.primes) * (ratio ?? RATIOS.cadre);
    // Changement de salaire pas encore visible sur le dernier bulletin (augmentation, éventuellement rétroactive).
    const h = cfg.hausse;
    let extraNet = 0, texteHausse = "";
    if (h && v(h.nouveau) > 0 && v(h.ancien) > 0 && h.mois >= 1 && h.mois <= 12) {
      const versement = h.versement || Math.max(h.mois, d.mois + 1);
      if (d.mois >= versement) texteHausse = ` Changement de salaire déjà visible sur ce bulletin.`;
      else {
        const delta = (v(h.nouveau) - v(h.ancien)) / 12;
        const moisFuturs = Math.max(0, 12 - Math.max(h.mois, d.mois + 1) + 1);
        const moisRappel = h.mois <= d.mois && versement <= 12 ? d.mois - h.mois + 1 : 0;
        const rH = cfg.cadre === false ? RATIOS.non_cadre : RATIOS.cadre;
        extraNet = delta * (moisFuturs + moisRappel) * rH;
        texteHausse = ` + changement de salaire : ${fmtE(delta)} brut par mois × ${moisFuturs} mois${moisRappel ? ` + rappel de ${moisRappel} mois` : ""}, × ${String(rH * 100).replace(".", ",")} % = ${fmtE(extraNet)}`;
      }
    }
    const montant = Math.round(d.cumulNetImposable + netMois * reste + (reste ? primes : 0) + extraNet);
    const pasMois = v(d.pasMois);
    const pas = d.cumulPAS != null ? r2(v(d.cumulPAS) + pasMois * reste + extraNet * v(d.tauxPAS) / 100) : null;
    const nom = MOIS[d.mois - 1];
    const detail = reste === 0 && !extraNet
      ? `Bulletin de décembre : cumul net imposable de l'année, ${fmtE(d.cumulNetImposable)}.`
      : `Cumul net imposable à fin ${nom} ${fmtE(d.cumulNetImposable)} + ${reste} mois × ${fmtE(netMois)} (brut ${fmtE(brutMois)} × votre ratio ${ratio !== null ? (ratio * 100).toFixed(1).replace(".", ",") + " %" : "du mois"})${primes && reste ? ` + primes attendues ${fmtE(primes)}` : ""}${texteHausse}.`;
    return { montant, source: "bulletins", exact: reste === 0 && !extraNet, detail, pas, dernier: d, ratio, extraNet };
  }
  // Brut annuel, éventuellement modifié en cours d'année.
  const ratio = cfg.cadre === false ? RATIOS.non_cadre : RATIOS.cadre;
  const per = [{ mois: 1, brut: v(cfg.brut) }, ...(cfg.periodes || []).filter((p) => p.mois >= 2 && p.mois <= 12)].sort((a, b) => a.mois - b.mois);
  let brutAn = 0;
  const morceaux = [];
  for (let i = 0; i < per.length; i++) {
    const fin = i + 1 < per.length ? per[i + 1].mois : 13;
    const nb = fin - per[i].mois;
    if (nb <= 0) continue;
    brutAn += (v(per[i].brut) * nb) / 12;
    morceaux.push(`${nb} mois à ${fmtE(v(per[i].brut))} par an`);
  }
  brutAn += v(cfg.rappel) + v(cfg.primes);
  const montant = Math.round(brutAn * ratio);
  return { montant, source: per.length > 1 ? "periodes" : "brut", exact: false, detail: `Brut de l'année ${fmtE(brutAn)}${per.length > 1 ? ` (${morceaux.join(", ")}${v(cfg.rappel) ? `, rappel ${fmtE(v(cfg.rappel))}` : ""})` : ""} × ratio standard ${cfg.cadre === false ? "non-cadre" : "cadre"} ${String(ratio * 100).replace(".", ",")} %. Estimation à ± 3 % environ.`, pas: null, ratio };
}
const fmtE = (x) => Math.round(x).toLocaleString("fr-FR").replace(/[\s\u202f]/g, "\u00a0") + "\u00a0€";

// Recompose des lignes de texte à partir des fragments positionnés d'un PDF (pdf.js : str, x, y, w, h).
// Les colonnes sont rendues par des espaces, proportionnellement à la position horizontale.
export function composerLignes(items) {
  const it = items.filter((i) => i.str && i.str.trim());
  if (!it.length) return [];
  const larg = it.filter((i) => i.w > 0 && i.str.length > 1).map((i) => i.w / i.str.length).sort((a, b) => a - b);
  const cw = larg.length ? larg[Math.floor(larg.length / 2)] : 5;
  const hs = it.map((i) => i.h || 8).sort((a, b) => a - b);
  const tol = Math.max(1.5, hs[Math.floor(hs.length / 2)] * 0.45);
  const tri = [...it].sort((a, b) => b.y - a.y || a.x - b.x);
  const groupes = [];
  for (const i of tri) {
    const g = groupes.find((g) => Math.abs(g.y - i.y) <= tol);
    if (g) g.items.push(i); else groupes.push({ y: i.y, items: [i] });
  }
  groupes.sort((a, b) => b.y - a.y);
  return groupes.map((g) => {
    let s = "";
    for (const i of g.items.sort((a, b) => a.x - b.x)) {
      const col = Math.round(i.x / cw);
      const ecart = col - s.length;
      if (s.length && ecart < 1) s += i.str.startsWith(" ") || s.endsWith(" ") ? "" : " ";
      else if (ecart > 0) s += " ".repeat(ecart);
      s += i.str;
    }
    return s.replace(/\s+$/, "");
  });
}

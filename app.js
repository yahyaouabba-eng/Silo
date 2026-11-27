// Silo : interface. Aucun calcul fiscal ici : tout passe par engine/engine.js.
import { calculer, situationVide, estCouple, fmt, effet, tauxMarginalEffectif } from "./engine/engine.js";
import { RULES, ANNEES } from "./engine/rules.js";
import { docsPut, docsGet, docsDel, docsTous, docsVider, zip, dezip, pdfTexte, nomPropre, extension } from "./docs.js";
import { analyserBulletin, composerLignes, salaireImposable, MOIS, RATIOS } from "./engine/bulletin.js";

const KEY = "silo.v1";
const $ = (s) => document.querySelector(s);
const clone = (o) => structuredClone(o);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const num = (v) => { const x = parseFloat(String(v ?? "").replace(/[\s  €]/g, "").replace(",", ".")); return isFinite(x) ? x : 0; };
const e0 = (v) => fmt(v).replace(" €", "");
const pct = (x, d = 1) => (x * 100).toLocaleString("fr-FR", { maximumFractionDigits: d }) + " %";
const uid = () => Math.random().toString(36).slice(2, 10);
const today = () => new Date().toISOString().slice(0, 10);

// ---------- Types d'événements ----------
const TYPES = {
  per: { label: "Épargne retraite", sub: "versement PER", ic: "P", c: "var(--per)", l: "var(--per-l)", q: "Combien voulez-vous verser ?", max: 10000, dep: "per" },
  donGeneral: { label: "Don", sub: "association, fondation", ic: "♥", c: "var(--don)", l: "var(--don-l)", q: "Montant du don", max: 3000, dep: "dons" },
  donAide: { label: "Don aide aux personnes", sub: "repas, soins, logement", ic: "♥", c: "var(--don)", l: "var(--don-l)", q: "Montant du don", max: 2000, dep: "dons" },
  emploi: { label: "Emploi à domicile", sub: "ménage, jardinage…", ic: "⌂", c: "var(--fam)", l: "var(--fam-l)", q: "Dépense payée", max: 15000, dep: "emploi" },
  garde: { label: "Garde d'enfant", sub: "crèche, assistante", ic: "☺", c: "var(--fam)", l: "var(--fam-l)", q: "Frais de garde payés", max: 7000, dep: "garde" },
  pensionEnfant: { label: "Pension enfant majeur", sub: "pension alimentaire", ic: "↗", c: "var(--imm)", l: "var(--imm-l)", q: "Montant versé", max: 7000, dep: "pensions" },
  pensionAutre: { label: "Pension aux parents", sub: "ascendants, autres", ic: "↗", c: "var(--imm)", l: "var(--imm-l)", q: "Montant versé", max: 10000, dep: "pensions" },
  pas: { label: "Prélèvement à la source", sub: "retenu sur salaire", ic: "€", c: "var(--sal)", l: "var(--sal-l)", q: "Montant prélevé", max: 5000, dep: null },
};

// ---------- État ----------
// Saisie du salaire d'un déclarant : net imposable, brut (avec changements en cours d'année) ou bulletins.
const salVide = (net = null) => ({ net, brut: null, cadre: true, periodes: [], rappel: 0, primes: 0, bulletins: [] });
function etatInitial() {
  const annees = {};
  for (const a of ANNEES) annees[a] = { base: situationVide(a), events: [], sal: [salVide(), salVide()] };
  return {
    version: 1, onboarded: false, annee: 2026, tab: "accueil",
    profil: { revenus: { salaires: true, pensions: false, foncier: false, financier: false }, depenses: { per: false, dons: false, emploi: false, garde: false, pensions: false } },
    annees,
  };
}
let S = charger();
let ui = { sheet: null, open: {}, sim: "augmentation", simVal: {}, toast: null, ask: null };
// Boîte de dialogue intégrée (pas de prompt/confirm natifs).
function demander(titre, texte, { saisie = false, bouton = "Valider", danger = false } = {}) {
  return new Promise((resolve) => { ui.ask = { titre, texte, saisie, bouton, danger, resolve }; render(); const i = document.getElementById("askin"); i && i.focus(); });
}
function vueAsk() {
  const a = ui.ask;
  return `<div class="sheet-bg"><div class="sheet" role="dialog" aria-label="${esc(a.titre)}"><h2>${esc(a.titre)}</h2><div class="hi" style="font-size:14px;line-height:1.5">${esc(a.texte)}</div>${a.saisie ? `<input id="askin" type="password" autocomplete="new-password" style="border:0;background:var(--card);border-radius:12px;padding:14px;font-size:16px">` : ""}<div class="res"><button class="btn sec" data-ask="0">Annuler</button><button class="btn ${a.danger ? "danger" : ""}" data-ask="1">${esc(a.bouton)}</button></div></div></div>`;
}

function charger(importe = null) {
  try {
    const raw = importe ? null : localStorage.getItem(KEY);
    if (raw || importe) {
      const s = importe || JSON.parse(raw);
      const init = etatInitial();
      for (const a of ANNEES) if (!s.annees[a]) s.annees[a] = init.annees[a];
      // Version précédente : le salaire saisi devient le net imposable annuel.
      for (const a of ANNEES) { const y = s.annees[a]; if (!y.sal) y.sal = y.base.declarants.map((d) => salVide(num(d.salaires) > 0 ? num(d.salaires) : null)); }
      return s;
    }
  } catch (e) { /* stockage indisponible */ }
  return etatInitial();
}
function sauver() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast("Enregistrement local impossible sur cet appareil"); } }
function toast(t) { ui.toast = t; render(); setTimeout(() => { ui.toast = null; render(); }, 2200); }

const Y = () => S.annees[S.annee];

// Situation complète = base saisie + événements du journal.
// Salaire imposable de chaque déclarant, selon son mode de saisie (priorité : net saisi > dernier bulletin > brut).
function salaires(yd = Y()) {
  const couple = estCouple(yd.base.foyer);
  return (yd.sal || []).map((c, i) => ({ ...salaireImposable(c, yd.base.annee), actif: i === 0 || couple }));
}
function situation(yd = Y(), sansEvent = null) {
  const s = clone(yd.base);
  if (yd.sal) {
    const sal = salaires(yd);
    sal.forEach((r, i) => (s.declarants[i].salaires = r.montant));
    const pas = sal.filter((r) => r.actif && r.pas !== null && r.pas !== undefined);
    if (pas.length) s.prelevements.pasPreleve = pas.reduce((a, r) => a + r.pas, 0);
  }
  for (const ev of yd.events) {
    if (sansEvent instanceof Set ? sansEvent.has(ev.id) : ev.id === sansEvent) continue;
    const m = num(ev.montant);
    switch (ev.type) {
      case "per": s.declarants[ev.decl || 0].per = num(s.declarants[ev.decl || 0].per) + m; break;
      case "donGeneral": s.dons.general = num(s.dons.general) + m; break;
      case "donAide":
        s.dons.aidePersonnes = num(s.dons.aidePersonnes) + m;
        if (s.annee === 2025 && (ev.date || "") < "2025-10-14") s.dons.aidePersonnesAvant14Oct = num(s.dons.aidePersonnesAvant14Oct) + m;
        break;
      case "emploi": s.credits.emploiDomicile = num(s.credits.emploiDomicile) + m; break;
      case "garde": s.credits.gardeEnfants = num(s.credits.gardeEnfants) + m; break;
      case "pensionEnfant": { const i = Math.max(0, (ev.enfant || 1) - 1); const arr = s.charges.pensionsEnfantsMajeurs; while (arr.length <= i) arr.push(0); arr[i] = num(arr[i]) + m; break; }
      case "pensionAutre": s.charges.pensionsAutres = num(s.charges.pensionsAutres) + m; break;
      case "pas": s.prelevements.pasPreleve = num(s.prelevements.pasPreleve) + m; break;
    }
  }
  return s;
}

// ---------- Rendu ----------
const ICONS = {
  accueil: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>',
  annee: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  calcul: '<rect x="5" y="3" width="14" height="18" rx="3"/><path d="M9 8h6M9 12h6M9 16h3"/>',
  sim: '<path d="M5 19c3-8 6-11 14-14M14 5h5v5"/>',
  objectifs: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1"/>',
};
const TABS = [["accueil", "Accueil"], ["annee", "Mon année"], ["calcul", "Calcul"], ["sim", "Et si…"], ["objectifs", "Objectifs"]];
const STATUT = { exact: "Exact", projection: "Projection", hors_perimetre: "Hors périmètre", incomplet: "Incomplet", estimation: "Estimation" };
// Statut affiché : un calcul exact devient une estimation si un salaire est projeté ou estimé.
const statutAffiche = (r, yd = Y()) => (r.statut === "exact" && salaires(yd).some((x) => x.actif && x.montant > 0 && !x.exact) ? "estimation" : r.statut);
const badge = (st, extra = "") => `<span class="badge b-${st} ${extra}">${STATUT[st]}</span>`;

function render() {
  const app = $("#app");
  if (!S.onboarded) { app.innerHTML = vueBienvenue() + (ui.ask ? vueAsk() : ""); return; }
  const r = calculer(situation());
  const vues = { accueil: vueAccueil, annee: vueAnnee, calcul: vueCalcul, sim: vueSim, objectifs: vueObjectifs };
  const active = document.activeElement && document.activeElement.id;
  app.innerHTML = `<main>${vues[S.tab](r)}</main>
    ${S.tab === "accueil" || S.tab === "annee" ? `<button class="fab" data-a="add" aria-label="Ajouter un événement">+</button>` : ""}
    <nav class="tab"><div class="in">${TABS.map(([k, l]) => `<button class="${S.tab === k ? "on" : ""}" data-tab="${k}"><svg viewBox="0 0 24 24">${ICONS[k]}</svg>${l}</button>`).join("")}</div></nav>
    ${ui.sheet ? vueSheet() : ""}
    ${ui.evd ? vueDetail() : ""}
    ${ui.dossier ? vueDossier() : ""}
    ${ui.verif ? vueVerif() : ""}
    ${ui.ask ? vueAsk() : ""}
    ${ui.toast ? `<div class="toast">${esc(ui.toast)}</div>` : ""}`;
  if (active && document.getElementById(active)) document.getElementById(active).focus();
}

function enTete(titre, sur) {
  return `<div class="top"><div><div class="hi">${sur}</div><h1>${titre}</h1></div>
    <div class="year">${ANNEES.map((a) => `<button class="${S.annee === a ? "on" : ""}" data-year="${a}">${a}</button>`).join("")}</div></div>`;
}

function vueAccueil(r) {
  const R = RULES[S.annee];
  const s = situation();
  const pas = r.impotNet > 0 ? Math.min(1, (num(s.prelevements.pasPreleve) + num(s.prelevements.acomptes)) / r.impotNet) : 1;
  const sept = S.annee === 2025 ? "septembre 2026" : "septembre " + (S.annee + 1);
  const rembourse = r.solde < 0;
  const evs = [...Y().events].sort((a, b) => (b.date || "").localeCompare(a.date || "")).slice(0, 5);
  const tips = [];
  const d0 = s.declarants[0];
  if (S.profil.depenses.per && d0.perPlafond != null && d0.perPlafond !== "") tips.push(`<button class="tip" style="background:var(--per-l)" data-tab="objectifs"><span class="k" style="color:var(--per)">PER</span><b>${fmt(Math.max(0, num(d0.perPlafond) - num(d0.per)))}</b>encore déductibles</button>`);
  if (S.profil.depenses.dons) tips.push(`<button class="tip" style="background:var(--don-l)" data-tab="objectifs"><span class="k" style="color:var(--don)">Dons</span><b>${fmt(Math.max(0, R.dons.plafondAidePersonnes - num(s.dons.aidePersonnes)))}</b>à 75&nbsp;% disponibles</button>`);
  tips.push(`<button class="tip" style="background:var(--sal-l)" data-tab="calcul"><span class="k" style="color:var(--sal)">Taux marginal</span><b>${pct(r.tauxMarginal, 0)}</b>sur votre prochain euro</button>`);
  tips.push(`<button class="tip" style="background:var(--fam-l)" data-tab="calcul"><span class="k" style="color:var(--ok)">Impôt total</span><b>${fmt(Math.max(0, r.impotNet))}</b>taux moyen ${pct(r.tauxMoyen)}</button>`);
  return `${enTete(`Votre impôt ${S.annee}`, `Bonjour 👋 · ${R.libelle}`)}
  <div class="hero ${rembourse ? "refund" : ""}">
    <div class="hd"><span class="l">En ${sept}, ${rembourse ? "vous serez remboursé de" : "il vous restera à payer"}</span>${badge(statutAffiche(r))}</div>
    <div class="n">${fmt(Math.abs(r.solde))}</div>
    <div class="s">${r.impotNet <= 0 ? "Aucun impôt dû sur cette année" : `Vous avez déjà payé ${pct(pas, 0)} de votre impôt`}</div>
    <div class="bar"><i style="width:${Math.round(pas * 100)}%"></i></div>
    <div class="leg"><span>Prélevé ${fmt(num(s.prelevements.pasPreleve) + num(s.prelevements.acomptes))}</span><span>Impôt ${fmt(Math.max(0, r.impotNet))}</span></div>
  </div>
  ${r.horsPerimetre.map((h) => `<div class="alert bad">${esc(h)}</div>`).join("")}
  ${noteSalaires()}
  ${r.statut === "projection" ? `<div class="note">Projection : ${esc(R.sources.join(" · "))}. Le montant deviendra exact quand la loi sera votée.</div>` : ""}
  <div class="tips">${tips.join("")}</div>
  <div class="card" style="padding:10px 16px">
    <h2 style="margin:4px 0 2px;font-size:14px">Ce qui a bougé</h2>
    ${evs.length ? evs.map((ev) => ligneEvent(ev)).join("") : `<div class="empty">Touchez <b>+</b> pour ajouter un don, un versement PER, un prélèvement…</div>`}
  </div>`;
}

function noteSalaires() {
  const b = Y().base;
  return salaires().filter((x) => x.actif && x.montant > 0 && !x.exact).map((x, i) => {
    const qui = estCouple(b.foyer) ? ` de ${esc(b.declarants[i].prenom)}` : "";
    const quoi = x.source === "bulletins" ? `projeté d'après votre bulletin ${deMois(x.dernier.mois)}` : "estimé à partir du brut";
    return `<button class="note" data-tab="annee" style="text-align:left;width:100%">📄 Salaire${qui} ${quoi} : <b>${fmt(x.montant)}</b> net imposable. ${x.source === "bulletins" ? "Ajoutez un bulletin plus récent pour affiner, celui de décembre rend le calcul exact." : "Ajoutez un bulletin de salaire pour un calcul plus précis."}</button>`;
  }).join("");
}
const deMois = (m) => (/^[ao]/.test(MOIS_FR[m - 1]) ? "d'" : "de ") + MOIS_FR[m - 1];
const MOIS_FR = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

function ligneEvent(ev, suppr = false) {
  const T = TYPES[ev.type];
  const sans = calculer(situation(Y(), ev.id));
  const avec = calculer(situation());
  const d = avec.impotNet - sans.impotNet;
  const eff = ev.type === "pas" ? `<span class="a m">prélevé</span>` : `<span class="a ${d < 0 ? "g" : "m"}">${d === 0 ? "sans effet" : fmt(d)}</span>`;
  const dt = ev.date ? new Date(ev.date + "T12:00").toLocaleDateString("fr-FR", { day: "numeric", month: "short" }) : "";
  const nd = (ev.docs || []).length;
  const pj = ev.type === "pas" ? "" : nd ? ` · 📎 ${nd}` : ` · <span style="color:var(--warn)">sans justificatif</span>`;
  return `<div class="ev" data-ev="${ev.id}" role="button"><div class="ic" style="background:${T.c}">${T.ic}</div><div class="t">${esc(T.label)}${ev.decl ? ` · ${esc(Y().base.declarants[1].prenom)}` : ""}<small>${dt} · ${fmt(num(ev.montant))}${ev.benef ? ` · ${esc(ev.benef)}` : ""}${pj}</small></div>${eff}${suppr ? `<button data-del="${ev.id}" aria-label="Supprimer" style="color:var(--mute);font-size:20px;padding:0 4px">×</button>` : ""}</div>`;
}

// ----- Mon année -----
const champ = (id, label, val, sub = "") => `<div class="field"><label for="${id}">${label}${sub ? `<small>${sub}</small>` : ""}</label><input type="text" inputmode="decimal" id="${id}" data-f="${id}" value="${val === null || val === undefined || val === "" ? "" : esc(e0(num(val)))}" placeholder="0"></div>`;
const interrupteur = (id, label, on, sub = "") => `<div class="field"><label>${label}${sub ? `<small>${sub}</small>` : ""}</label><button class="switch ${on ? "on" : ""}" data-sw="${id}" aria-pressed="${on}" aria-label="${esc(label)}"></button></div>`;
const compteur = (id, label, v, sub = "") => `<div class="field"><label>${label}${sub ? `<small>${sub}</small>` : ""}</label><div class="stepper"><button data-step="${id}" data-d="-1" aria-label="moins">−</button><span>${v}</span><button data-step="${id}" data-d="1" aria-label="plus">+</button></div></div>`;

function vueAnnee() {
  const b = Y().base, f = b.foyer, P = S.profil;
  const couple = estCouple(f);
  const decl = couple ? [0, 1] : [0];
  const sits = [["celibataire", "Célibataire"], ["marie", "Marié(e)"], ["pacse", "Pacsé(e)"], ["divorce", "Divorcé(e)"], ["veuf", "Veuf(ve)"]];
  let h = `${enTete("Mon année", RULES[S.annee].libelle)}
  <div class="sect"><h2>Foyer</h2><div class="card" style="padding:4px 16px">
    <div class="field"><label>Situation au 31 décembre</label><select data-sel="foyer.situation">${sits.map(([k, l]) => `<option value="${k}" ${f.situation === k ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    ${compteur("foyer.enfants", "Enfants à charge", f.enfants || 0, "mineurs ou majeurs rattachés")}
    ${compteur("foyer.enfantsAlternes", "Enfants en résidence alternée", f.enfantsAlternes || 0)}
    ${P.depenses.garde ? compteur("foyer.enfantsMoins6", "Dont moins de 6 ans", f.enfantsMoins6 || 0, "pour le crédit frais de garde") : ""}
    ${!couple && (f.enfants || 0) + (f.enfantsAlternes || 0) > 0 ? interrupteur("foyer.parentIsole", "Vous vivez seul(e) avec vos enfants", f.parentIsole, "case T : demi-part supplémentaire") : ""}
  </div></div>`;
  for (const i of decl) {
    const d = b.declarants[i];
    h += `<div class="sect"><h2>Revenus · ${esc(d.prenom)}</h2><div class="card" style="padding:4px 16px">
      ${P.revenus.salaires ? blocSalaire(i) : ""}
      ${P.revenus.salaires ? interrupteur(`d${i}.fr`, "Frais réels", d.fraisReels !== null && d.fraisReels !== undefined, "au lieu de l'abattement de 10 %") : ""}
      ${P.revenus.salaires && d.fraisReels !== null && d.fraisReels !== undefined ? champ(`d${i}.fraisReels`, "Montant des frais réels", d.fraisReels) : ""}
      ${P.revenus.pensions ? champ(`d${i}.pensions`, "Pensions et retraites", d.pensions) : ""}
      ${P.depenses.per ? champ(`d${i}.perPlafond`, "Plafond PER disponible", d.perPlafond, "indiqué sur votre dernier avis d'imposition") : ""}
    </div></div>`;
  }
  if (P.revenus.foncier || P.revenus.financier) {
    h += `<div class="sect"><h2>Autres revenus du foyer</h2><div class="card" style="padding:4px 16px">
      ${P.revenus.foncier ? champ("a.foncierMicroBrut", "Loyers bruts (micro-foncier)", b.autres.foncierMicroBrut, "jusqu'à 15 000 € par an") : ""}
      ${P.revenus.financier ? champ("a.dividendes", "Dividendes", b.autres.dividendes) + champ("a.interets", "Intérêts et autres produits", b.autres.interets) + interrupteur("a.optionBareme", "Option pour le barème", b.autres.optionBareme, "au lieu du prélèvement forfaitaire de 12,8 %") + champ("a.csgDeductible", "CSG déductible", b.autres.csgDeductible, "case 6DE, si option pour le barème l'an passé") : ""}
    </div></div>`;
  }
  h += `<div class="sect"><h2>Prélèvement à la source</h2><div class="card" style="padding:4px 16px">
    ${(() => { const pb = salaires().filter((x) => x.actif && x.pas !== null && x.pas !== undefined); return pb.length
      ? `<div class="field"><label>Prélevé sur l'année<small>projeté jusqu'en décembre d'après vos bulletins (cumul + mois restants), plus les événements « prélèvement » du journal</small></label><b style="font-size:15.5px">${fmt(pb.reduce((a, x) => a + x.pas, 0))}</b></div>`
      : champ("p.pasPreleve", "Déjà prélevé sur l'année", b.prelevements.pasPreleve, "cumul de vos bulletins, plus les événements « prélèvement » du journal"); })()}
    ${champ("p.acomptes", "Acomptes payés", b.prelevements.acomptes, "revenus fonciers, indépendants")}
    ${champ("p.avanceRecue", "Avance reçue en janvier", b.prelevements.avanceRecue, "60 % des crédits de l'année précédente")}
  </div></div>
  <div class="sect"><h2>Journal de l'année</h2><div class="card" style="padding:6px 16px">
    ${Y().events.length ? [...Y().events].sort((a, b) => (b.date || "").localeCompare(a.date || "")).map((ev) => ligneEvent(ev, true)).join("") : `<div class="empty">Aucun événement pour l'instant.</div>`}
  </div></div>
  ${vueJustificatifs()}
  <div class="sect"><h2>Ce qui vous concerne</h2><div class="card">
    <div class="hi" style="margin-bottom:8px">Revenus</div>
    <div class="chips">${[["salaires", "Salaires"], ["pensions", "Retraites"], ["foncier", "Loyers"], ["financier", "Placements"]].map(([k, l]) => `<button class="${P.revenus[k] ? "on" : ""}" data-prof="revenus.${k}">${l}</button>`).join("")}</div>
    <div class="hi" style="margin:14px 0 8px">Dépenses</div>
    <div class="chips">${[["per", "PER"], ["dons", "Dons"], ["emploi", "Emploi à domicile"], ["garde", "Garde d'enfant"], ["pensions", "Pensions alimentaires"]].map(([k, l]) => `<button style="--c:var(--per)" class="${P.depenses[k] ? "on" : ""}" data-prof="depenses.${k}">${l}</button>`).join("")}</div>
  </div></div>
  <div class="sect"><h2>Sauvegarde</h2><div class="card" style="display:flex;flex-direction:column;gap:10px">
    <div class="hi">Vos données restent sur cet appareil. Exportez une sauvegarde chiffrée pour ne pas les perdre ou pour les ouvrir sur un autre appareil.</div>
    <div class="hi">La sauvegarde complète contient aussi vos justificatifs. Sur iPhone, choisissez « Enregistrer dans Fichiers » puis iCloud Drive. iOS peut effacer les données d'une app web restée inutilisée plusieurs semaines : sauvegardez après chaque ajout important.${S.derniereSauvegarde ? ` Dernière sauvegarde : ${dateFr(S.derniereSauvegarde)}.` : ""}</div>
    <button class="btn" data-a="export">Sauvegarde complète chiffrée</button>
    <label class="btn sec" style="cursor:pointer">Importer une sauvegarde<input type="file" accept=".silo,application/octet-stream,application/json" data-a="import" hidden></label>
    <button class="btn danger" data-a="reset">Effacer toutes mes données</button>
  </div></div>`;
  return h;
}

// ----- Salaire : trois façons de le saisir, plus les bulletins -----
const SOURCES = { net: "le net imposable saisi", bulletins: "le dernier bulletin", brut: "le brut annuel", periodes: "le brut annuel" };
const optMois = (sel, de = 1) => MOIS_FR.map((m, k) => k + 1 >= de ? `<option value="${k + 1}" ${sel === k + 1 ? "selected" : ""}>${m}</option>` : "").join("");
function blocSalaire(i) {
  const c = Y().sal[i];
  const r = salaireImposable(c, S.annee);
  const src = r.source === "periodes" ? "brut" : r.source;
  const vue = (ui.salVue || {})[i] || (r.montant > 0 ? src : "net");
  const seg = `<div class="seg" style="margin:10px 0 4px">${[["net", "Net imposable"], ["brut", "Brut"], ["bulletins", "Bulletins"]].map(([k, l]) => `<button class="${vue === k ? "on" : ""}" data-act="salvue" data-i="${i}" data-k="${k}">${l}${src === k && r.montant > 0 ? " ✓" : ""}</button>`).join("")}</div>`;
  const tete = `<div class="field"><label>Salaire net imposable retenu<small>${r.montant > 0 ? esc(r.detail) : "Choisissez une façon de le renseigner ci-dessous"}</small></label><div style="text-align:right"><b style="font-size:17px">${fmt(r.montant)}</b><div style="margin-top:4px">${r.montant > 0 ? badge(r.exact ? "exact" : "estimation") : ""}</div></div></div>`;
  let corps = "";
  const inutilise = (k) => r.montant > 0 && src !== k ? `<div class="note" style="margin:6px 0">Non utilisé pour le calcul : ${SOURCES[src]} est prioritaire.${src === "net" ? ` <button class="lien" data-act="clearnet" data-i="${i}">Effacer le net saisi</button>` : ""}</div>` : "";
  if (vue === "net") {
    corps = champ(`s${i}.net`, "Net imposable annuel", c.net, "le cumul « net imposable » de votre bulletin de décembre, ou l'attestation fiscale de l'employeur") + inutilise("net");
  } else if (vue === "brut") {
    corps = champ(`s${i}.brut`, "Brut annuel", c.brut, "au 1er janvier, primes comprises")
      + interrupteur(`s${i}.cadre`, "Statut cadre", c.cadre !== false, `ratio net imposable / brut standard : ${RATIOS.cadre * 100} % cadre, ${RATIOS.non_cadre * 100} % non-cadre`)
      + (c.periodes || []).map((p, k) => `<div class="field"><label>Nouveau brut annuel à partir de<small><select data-salmois="${i}.${k}" style="margin-top:6px">${optMois(p.mois, 2)}</select></small></label><input type="text" inputmode="decimal" id="s${i}.p${k}" data-f="s${i}.p${k}" value="${p.brut ? esc(e0(num(p.brut))) : ""}" placeholder="0"><button data-act="delper" data-i="${i}" data-k="${k}" aria-label="Supprimer" style="color:var(--mute);font-size:20px;padding:0 2px">×</button></div>`).join("")
      + `<div class="field"><label>Votre salaire a changé en cours d'année ?</label><button class="btn sec" style="padding:8px 12px;font-size:13.5px;width:auto;flex:none;white-space:nowrap" data-act="addper" data-i="${i}">+ Changement</button></div>`
      + ((c.periodes || []).length ? champ(`s${i}.rappel`, "Rappel de salaire (brut)", c.rappel, "versé cette année au titre des mois passés") : "")
      + inutilise("brut");
  } else {
    const bs = (c.bulletins || []).filter((b) => b.annee === S.annee).sort((a, b) => b.mois - a.mois);
    corps = (bs.length ? bs.map((b, k) => `<div class="ev"><div class="ic" style="background:${k ? "#B9C0CE" : "var(--sal)"}">${b.mois}</div><div class="t">Bulletin ${deMois(b.mois)} ${b.annee}${k ? "" : " · utilisé"}<small>Net imposable cumulé ${fmt(b.cumulNetImposable)} · brut ${fmt(b.cumulBrut || 0)}</small></div><button data-act="delbul" data-i="${i}" data-k="${b.id}" aria-label="Supprimer" style="color:var(--mute);font-size:20px;padding:0 4px">×</button></div>`).join("")
      : `<div class="empty" style="padding:12px 0">Ajoutez votre dernier bulletin : Silo lit les cumuls et projette l'année jusqu'en décembre.</div>`)
      + `<label class="btn" style="cursor:pointer;margin:8px 0">📄 Ajouter un bulletin (PDF)<input type="file" accept="application/pdf,.pdf" data-act="bulletin" data-i="${i}" hidden></label>`
      + `<label class="btn sec" style="cursor:pointer;margin:0 0 8px" data-act="bulmanuel" data-i="${i}">Saisir les cumuls à la main</label>`
      + (bs.length ? blocHausse(i, c, bs[0]) : "")
      + (bs.length && bs[0].mois < 12 ? champ(`s${i}.primes`, "Prime ou 13e mois attendu d'ici décembre", c.primes, "montant brut, s'il n'est pas déjà versé chaque mois") : "")
      + `<div class="hi" style="font-size:12px;padding:4px 0 10px">Le PDF est lu sur votre appareil, rien n'est envoyé. Seuls les montants validés sont gardés, pas le fichier.</div>`
      + inutilise("bulletins");
  }
  return tete + seg + corps;
}

// Augmentation (ou baisse) pas encore visible sur le dernier bulletin, avec rappel éventuel.
function blocHausse(i, c, dern) {
  const h = c.hausse;
  if (!h) return `<div class="field"><label>Votre salaire change ?<small>augmentation, même rétroactive</small></label><button class="btn sec" style="padding:8px 12px;font-size:13.5px;width:auto;flex:none;white-space:nowrap" data-act="addhausse" data-i="${i}">+ Mon salaire change</button></div>`;
  const r = salaireImposable(c, S.annee);
  return `<div style="background:var(--sal-l);border-radius:14px;padding:2px 12px;margin:8px 0">
    <div class="row" style="justify-content:space-between;padding-top:10px"><b style="font-size:14.5px">Mon salaire change</b><button data-act="delhausse" data-i="${i}" aria-label="Supprimer" style="color:var(--mute);font-size:20px;padding:0 4px">×</button></div>
    ${champ(`s${i}.hn`, "Nouveau brut annuel", h.nouveau, "13e mois compris, hors heures sup.")}
    ${champ(`s${i}.ha`, "Ancien brut annuel", h.ancien, `pré-rempli : brut de ${MOIS_FR[dern.mois - 1]} × 12`)}
    <div class="field"><label>Date d'effet<small>rétroactive si avant le bulletin suivant</small></label><select data-hmois="${i}.mois">${optMois(h.mois)}</select></div>
    <div class="field"><label>Payée pour la première fois sur le bulletin de<small>le rappel des mois passés est compté avec</small></label><select data-hmois="${i}.versement">${optMois(h.versement)}</select></div>
    ${h.nouveau ? `<div class="hi" style="font-size:12.5px;padding:0 0 10px">${r.extraNet ? `Effet : ${fmt(r.extraNet)} de net imposable en plus sur ${S.annee}.` : "Déjà visible sur votre dernier bulletin : rien n'est ajouté."}</div>` : ""}
  </div>`;
}

// Écran de vérification d'un bulletin avant enregistrement.
const CHAMPS_BUL = [
  ["cumulNetImposable", "Net imposable cumulé", "depuis janvier, indispensable"],
  ["cumulBrut", "Brut cumulé", "depuis janvier"],
  ["brutMois", "Brut du mois", "hors prime exceptionnelle : sert à projeter les mois restants"],
  ["netImposableMois", "Net imposable du mois", ""],
  ["pasMois", "Impôt prélevé ce mois", "prélèvement à la source"],
  ["cumulPAS", "Impôt prélevé depuis janvier", "si absent, gardez la saisie manuelle"],
  ["cumulHSExo", "Heures sup. exonérées cumulées", "pour information, case 1GH"],
];
const FIAB = { lu: ["exact", "Lu"], saisi: ["exact", "Corrigé"], deduit: ["projection", "À vérifier"] };
function vueVerif() {
  const v = ui.verif, ch = v.champs;
  const anneeOk = ANNEES.includes(v.periode.annee);
  const test = anneeOk && v.periode.mois ? salaireImposable({ bulletins: [{ ...ch, ...v.periode }], primes: 0 }, v.periode.annee) : null;
  const ok = test && ch.cumulNetImposable > 0;
  const lignes = CHAMPS_BUL.map(([k, l, sub]) => {
    const f = FIAB[v.fiabilite[k]] || ["hors_perimetre", "Non trouvé"];
    return `<div class="field"><label>${l}<small><span class="badge b-${f[0]}" style="margin-right:6px">${f[1]}</span>${sub}</small></label><input type="text" inputmode="decimal" id="v.${k}" data-vf="${k}" value="${ch[k] !== undefined && ch[k] !== null ? esc(e0(ch[k])) : ""}" placeholder="—"></div>`;
  }).join("");
  return `<div class="sheet-bg ${v.vu ? "" : "anim"}"><div class="sheet" role="dialog" aria-label="Vérifier le bulletin">
    <div class="grab"></div>
    <div class="row" style="justify-content:space-between"><h1 style="font-size:24px">Vérifiez</h1><button class="hi" data-act="verifclose" style="font-size:15px">Annuler</button></div>
    <div class="hi" style="margin-top:-6px">${v.fichier ? `${esc(v.fichier)} · lu sur votre appareil` : "Saisie manuelle des cumuls du bulletin"}</div>
    ${v.alertes.map((a) => `<div class="alert">${esc(a)}</div>`).join("")}
    <div class="card" style="padding:4px 16px">
      <div class="field"><label>Mois du bulletin</label><div class="row" style="gap:6px"><select data-vsel="mois">${v.periode.mois ? "" : `<option value="">—</option>`}${optMois(v.periode.mois)}</select><select data-vsel="annee">${[...new Set([...ANNEES, v.periode.annee].filter(Boolean))].map((a) => `<option ${a === v.periode.annee ? "selected" : ""}>${a}</option>`).join("")}</select></div></div>
      ${anneeOk ? "" : `<div class="alert bad">Année ${esc(v.periode.annee ?? "inconnue")} non prise en charge : choisissez ${ANNEES.join(" ou ")}.</div>`}
      ${lignes}
    </div>
    ${ok ? `<div class="card" style="background:var(--sal-l)"><div class="hi">Net imposable ${v.periode.annee} ${test.exact ? "de l'année" : "projeté à fin décembre"}</div><div style="font-size:30px;font-weight:700;letter-spacing:-.6px">${fmt(test.montant)}</div><div class="hi" style="font-size:12.5px;margin-top:4px">${esc(test.detail)}</div></div>` : ""}
    <div class="note">Comparez avec votre bulletin : chaque bulletin est différent. Corrigez une valeur en la touchant. Les cases « À vérifier » ont été déduites, pas lues directement.</div>
    <button class="btn" data-act="verifok" ${ok ? "" : "disabled style='opacity:.4'"}>Valider ce bulletin</button>
  </div></div>`;
}

// Lecture locale du PDF avec pdf.js (copie embarquée, aucun réseau).
async function lirePdf(file) {
  const pdfjs = await import("./vendor/pdfjs/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, disableFontFace: true, stopAtErrors: false });
  task.onPassword = (repondre, raison) => {
    demander(raison === 2 ? "Mot de passe incorrect" : "Bulletin protégé", "Ce PDF est protégé par un mot de passe (souvent fourni par votre employeur ou votre coffre-fort numérique). Il reste sur votre appareil.", { saisie: true, bouton: "Ouvrir" })
      .then((m) => (m ? repondre(m) : task.destroy()));
  };
  const doc = await task.promise;
  const lignes = [];
  for (let p = 1; p <= Math.min(doc.numPages, 6); p++) {
    const tc = await (await doc.getPage(p)).getTextContent();
    lignes.push(...composerLignes(tc.items.filter((x) => "str" in x).map((x) => ({ str: x.str, x: x.transform[4], y: x.transform[5], w: x.width, h: Math.abs(x.transform[3]) || x.height }))));
  }
  doc.destroy();
  return lignes;
}
async function importerBulletin(file, i) {
  toast("Lecture du bulletin…");
  let lignes;
  try { lignes = await lirePdf(file); }
  catch (e) {
    if (e && e.name === "PasswordException") return;
    toast(location.protocol === "https:" || location.hostname === "localhost" ? "PDF illisible : saisissez les cumuls à la main" : "Lecture des PDF disponible dans l'application installée");
    return;
  }
  if (lignes.join("").replace(/\s/g, "").length < 40) {
    ouvrirVerif(i, null, { periode: { mois: null, annee: S.annee }, champs: {}, fiabilite: {}, statut: null, alertes: ["Ce PDF ne contient pas de texte (bulletin scanné ou photo). Saisissez les cumuls à la main."] });
    return;
  }
  ouvrirVerif(i, file.name, analyserBulletin(lignes));
}
function ouvrirVerif(i, fichier, res) {
  ui.toast = null;
  ui.verif = { i, fichier, periode: { mois: res.periode.mois, annee: res.periode.annee || S.annee }, champs: { ...res.champs }, fiabilite: { ...res.fiabilite }, statut: res.statut, alertes: res.alertes };
  render();
}
function validerVerif() {
  const v = ui.verif, a = v.periode.annee;
  const c = S.annees[a].sal[v.i];
  const ch = v.champs;
  // Un seul bulletin par mois : le nouveau remplace l'ancien.
  c.bulletins = (c.bulletins || []).filter((b) => !(b.annee === a && b.mois === v.periode.mois));
  c.bulletins.push({ id: uid(), annee: a, mois: v.periode.mois, ...Object.fromEntries(CHAMPS_BUL.map(([k]) => [k, ch[k] ?? null])), ajoute: today() });
  if (v.statut) c.cadre = v.statut === "cadre";
  ui.verif = null;
  ui.salVue = { ...(ui.salVue || {}), [v.i]: "bulletins" };
  if (a !== S.annee) S.annee = a;
  sauver();
  const r = salaireImposable(c, a);
  toast(r.source === "bulletins" ? `Bulletin ${deMois(v.periode.mois)} enregistré` : "Enregistré, mais le net saisi reste prioritaire");
}

// ----- Justificatifs -----
// Case de la déclaration, nom court pour les fichiers et pièce à conserver, par type d'opération.
const JUSTIF = {
  per: { cas: (ev) => (ev.decl ? "6NT" : "6NS"), court: "PER", benef: "Organisme", piece: "l'attestation de versement de l'organisme (banque, assureur)" },
  donGeneral: { cas: () => "7UF", court: "Don", benef: "Association", piece: "le reçu fiscal de l'association (Cerfa 11580)" },
  donAide: { cas: () => "7UD", court: "Don-aide", benef: "Association", piece: "le reçu fiscal de l'organisme d'aide (Cerfa 11580)" },
  emploi: { cas: () => "7DB", court: "Emploi-domicile", benef: "Salarié ou organisme", piece: "l'attestation fiscale annuelle (Urssaf, CESU ou organisme)" },
  garde: { cas: () => "7GA", court: "Garde", benef: "Crèche ou assistante", piece: "l'attestation de la crèche ou de Pajemploi" },
  pensionEnfant: { cas: () => "6EL", court: "Pension-enfant", benef: "Enfant", piece: "les preuves de versement (virements) et de besoin de l'enfant" },
  pensionAutre: { cas: () => "6GU", court: "Pension", benef: "Parent ou bénéficiaire", piece: "les preuves de versement et de l'état de besoin du bénéficiaire" },
  pas: { cas: () => "", court: "Prelevement", benef: "", piece: "" },
};
const tailleTxt = (o) => (o > 1048576 ? (o / 1048576).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " Mo" : Math.max(1, Math.round(o / 1024)) + " ko");
const dateFr = (d) => (d ? new Date(d + "T12:00").toLocaleDateString("fr-FR") : "");
async function stockerDoc(f) {
  const id = uid();
  await docsPut({ id, nom: f.name || "photo.jpg", type: f.type || "application/octet-stream", taille: f.size, blob: f, ajoute: today() });
  return { id, nom: f.name || "photo.jpg", type: f.type || "", taille: f.size };
}
// Opérations de l'année regroupées par type (hors prélèvement à la source).
function categories(yd = Y()) {
  const m = new Map();
  for (const ev of [...yd.events].sort((a, b) => (a.date || "").localeCompare(b.date || ""))) {
    if (ev.type === "pas") continue;
    if (!m.has(ev.type)) m.set(ev.type, []);
    m.get(ev.type).push(ev);
  }
  return m;
}
function vueJustificatifs() {
  const cats = categories();
  if (!cats.size) return `<div class="sect"><h2>Justificatifs</h2><div class="card"><div class="empty" style="padding:6px 0">Ajoutez un don, un versement PER, une pension… avec <b>+</b>, puis joignez le reçu ou l'attestation.</div></div></div>`;
  let manquants = 0;
  const lignes = [...cats].map(([type, evs]) => {
    const T = TYPES[type], J = JUSTIF[type];
    const sans = evs.filter((e) => !(e.docs || []).length).length;
    manquants += sans;
    const total = evs.reduce((a, e) => a + num(e.montant), 0);
    const nbDocs = evs.reduce((a, e) => a + (e.docs || []).length, 0);
    return `<div class="ev"><div class="ic" style="background:${T.c}">${T.ic}</div><div class="t">${esc(T.label)} · ${J.cas(evs[0])}<small>${evs.length} opération${evs.length > 1 ? "s" : ""} · ${fmt(total)} · ${nbDocs} justificatif${nbDocs > 1 ? "s" : ""}</small></div>${sans ? `<span class="badge b-projection">${sans} sans</span>` : `<span class="badge b-exact">Complet</span>`}</div>`;
  }).join("");
  const nbDocs = Y().events.reduce((a, e) => a + (e.docs || []).length, 0);
  const vieux = nbDocs && (!S.derniereSauvegarde || (Date.now() - new Date(S.derniereSauvegarde)) / 864e5 > 30);
  return `<div class="sect"><h2>Justificatifs</h2><div class="card" style="padding:6px 16px 14px">
    ${lignes}
    ${manquants ? `<div class="alert" style="margin:8px 0 0">${manquants} opération${manquants > 1 ? "s" : ""} sans justificatif : touchez-la dans le journal ci-dessus pour en joindre un.</div>` : ""}
    ${vieux ? `<div class="alert bad" style="margin:8px 0 0">Vos justificatifs ne sont que sur cet appareil${S.derniereSauvegarde ? ` (dernière sauvegarde le ${dateFr(S.derniereSauvegarde)})` : ""}. Faites une sauvegarde complète vers iCloud Drive, en bas de page.</div>` : ""}
    <button class="btn" style="margin-top:12px" data-act="dossier">✉️ Préparer un dossier à envoyer</button>
  </div></div>`;
}

// Fiche d'une opération : modifier, joindre ou retirer des justificatifs.
function vueDetail() {
  const ev = Y().events.find((x) => x.id === ui.evd);
  if (!ev) { ui.evd = null; return ""; }
  const T = TYPES[ev.type], J = JUSTIF[ev.type];
  const docs = ev.docs || [];
  const txt = (k, l, v, ph) => `<div class="field"><label for="e.${k}">${l}</label><input class="txt" type="text" id="e.${k}" data-evf="${k}" value="${esc(v || "")}" placeholder="${ph}"></div>`;
  const anim = !ui.evdVu; ui.evdVu = true;
  return `<div class="sheet-bg ${anim ? "anim" : ""}" data-a="close"><div class="sheet" role="dialog" aria-label="Opération">
    <div class="grab"></div>
    <div class="row" style="justify-content:space-between"><div class="row" style="gap:10px"><div class="ic" style="background:${T.c}">${T.ic}</div><h1 style="font-size:22px">${esc(T.label)}</h1></div><button class="hi" data-a="close" style="font-size:15px">Fermer</button></div>
    <div class="card" style="padding:4px 16px">
      <div class="field"><label for="e.montant">Montant</label><input type="text" inputmode="decimal" id="e.montant" data-evf="montant" value="${esc(e0(num(ev.montant)))}"></div>
      <div class="field"><label>Date</label><input type="date" data-evf="date" value="${ev.date || ""}" style="border:0;background:var(--soft);border-radius:10px;padding:8px;font-size:14px"></div>
      ${J.benef ? txt("benef", J.benef, ev.benef, "facultatif") : ""}
      ${txt("commentaire", "Commentaire", ev.commentaire, "facultatif")}
      ${J.cas(ev) ? `<div class="field"><label>Case de la déclaration</label><b>${J.cas(ev)}</b></div>` : ""}
    </div>
    ${ev.type === "pas" ? "" : `<div class="card" style="padding:6px 16px 14px">
      <h2 style="font-size:14px;margin:6px 0 2px">Justificatifs</h2>
      ${docs.length ? docs.map((d) => `<div class="ev"><div class="ic" style="background:#B9C0CE">${/^image/.test(d.type) ? "▣" : "▤"}</div><div class="t">${esc(d.nom)}<small>${tailleTxt(d.taille || 0)}</small></div>${ui.evdUrls?.[d.id] ? `<a class="lien" href="${ui.evdUrls[d.id]}" target="_blank" rel="noopener">Voir</a>` : ""}<button data-act="deldoc" data-k="${d.id}" aria-label="Retirer" style="color:var(--mute);font-size:20px;padding:0 4px">×</button></div>`).join("") : `<div class="alert" style="margin:6px 0">Aucun justificatif. À conserver : ${esc(J.piece)}.</div>`}
      <label class="btn sec" style="cursor:pointer;margin-top:8px">📎 Joindre un PDF ou une photo<input type="file" multiple accept="application/pdf,image/*" data-act="evdoc" hidden></label>
    </div>`}
    <div class="note">Les fichiers restent sur cet appareil. Pensez à la sauvegarde complète (Mon année › Sauvegarde) pour ne pas les perdre.</div>
    <button class="btn danger" data-act="delev">Supprimer l'opération</button>
  </div></div>`;
}
async function ouvrirDetail(id) {
  ui.evd = id; ui.evdVu = false;
  for (const u of Object.values(ui.evdUrls || {})) URL.revokeObjectURL(u);
  ui.evdUrls = {};
  render();
  const ev = Y().events.find((x) => x.id === id);
  for (const d of ev?.docs || []) { try { const x = await docsGet(d.id); if (x) ui.evdUrls[d.id] = URL.createObjectURL(x.blob); } catch (_) {} }
  render();
}
async function supprimerEvent(id) {
  const ev = Y().events.find((x) => x.id === id);
  for (const d of ev?.docs || []) await docsDel(d.id).catch(() => {});
  Y().events = Y().events.filter((x) => x.id !== id);
  sauver();
}

// ----- Dossier à envoyer par e-mail -----
function vueDossier() {
  const d = ui.dossier, cats = categories();
  const anim = !d.vu; d.vu = true;
  const p = d.pret;
  const tot = p ? p.files.reduce((a, f) => a + f.size, 0) : 0;
  return `<div class="sheet-bg ${anim ? "anim" : ""}" data-a="close"><div class="sheet" role="dialog" aria-label="Dossier à envoyer">
    <div class="grab"></div>
    <div class="row" style="justify-content:space-between"><h1 style="font-size:24px">Dossier ${S.annee}</h1><button class="hi" data-a="close" style="font-size:15px">Fermer</button></div>
    <div class="card" style="display:flex;flex-direction:column;gap:10px">
      <div class="hi">Que voulez-vous envoyer ?</div>
      <div class="chips">${[...cats].map(([k, evs]) => `<button class="${d.types.includes(k) ? "on" : ""}" style="--c:${TYPES[k].c}" data-act="dtype" data-k="${k}">${esc(TYPES[k].label)} (${evs.length})</button>`).join("")}</div>
      <div class="field" style="border:0;padding:0"><label>Indiquer l'effet sur l'impôt<small>par catégorie, dans le récapitulatif</small></label><button class="switch ${d.effet ? "on" : ""}" data-act="deffet" aria-pressed="${d.effet}" aria-label="Effet sur l'impôt"></button></div>
      <div class="seg">${[["zip", "Un fichier ZIP"], ["fichiers", "Fichiers séparés"]].map(([k, l]) => `<button class="${d.format === k ? "on" : ""}" data-act="dformat" data-k="${k}">${l}</button>`).join("")}</div>
    </div>
    <div class="card" style="display:flex;flex-direction:column;gap:10px">
      <div class="hi">Destinataire</div>
      <input type="email" id="d.dest" data-df="dest" value="${esc(d.dest)}" placeholder="adresse e-mail" autocomplete="email" style="border:0;background:var(--soft);border-radius:12px;padding:12px;font-size:16px">
      ${(S.destinataires || []).length ? `<div class="chips">${S.destinataires.map((m) => `<button class="${m === d.dest ? "on" : ""}" data-act="ddest" data-k="${esc(m)}">${esc(m)}</button>`).join("")}</div>` : ""}
      ${/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.dest) && !(S.destinataires || []).includes(d.dest) ? `<button class="lien" style="align-self:flex-start" data-act="dmemo">Mémoriser cette adresse</button>` : ""}
    </div>
    ${p ? `<div class="card" style="padding:6px 16px 12px"><h2 style="font-size:14px;margin:6px 0 2px">Prêt à envoyer · ${tailleTxt(tot)}</h2>
        ${p.liste.map((n) => `<div class="hi" style="font-size:12.5px;padding:3px 0;word-break:break-all">${esc(n)}</div>`).join("")}
        ${tot > 20 * 1048576 ? `<div class="alert" style="margin-top:8px">Plus de 20 Mo : Mail proposera « Mail Drop » ou découpez l'envoi par catégorie.</div>` : ""}</div>
      <button class="btn" data-act="dshare">✉️ Envoyer (Mail, Messages…)</button>
      <button class="btn sec" data-act="ddl">Enregistrer les fichiers</button>
      <div class="note">${d.dest ? `L'adresse ${esc(d.dest)} est copiée en touchant « Envoyer » : dans Mail, collez-la dans « À ». ` : ""}L'objet et le message sont préremplis quand l'application le permet.</div>`
      : `<button class="btn" data-act="dprep" ${d.types.length ? "" : "disabled style='opacity:.4'"}>Préparer le dossier</button>
      <div class="note">Silo crée un récapitulatif PDF (date, bénéficiaire, montant, case, commentaire, justificatif) et renomme chaque justificatif clairement. Tout est fait sur votre téléphone.</div>`}
  </div></div>`;
}
const NOM_SIT = { celibataire: "célibataire", marie: "marié(e)", pacse: "pacsé(e)", divorce: "divorcé(e)", veuf: "veuf(ve)" };
async function preparerDossier() {
  const d = ui.dossier, yd = Y(), annee = S.annee, cats = categories(yd);
  const r0 = calculer(situation(yd));
  const prenom = yd.base.declarants[0].prenom;
  const blocs = [
    { t: `Justificatifs fiscaux · revenus ${annee}`, taille: 18, gras: true },
    { t: `Déclaration ${annee + 1}${prenom && prenom !== "Vous" ? ` · ${prenom}` : ""} · foyer ${NOM_SIT[yd.base.foyer.situation] || ""} · préparé le ${dateFr(today())} avec Silo`, taille: 9.5, couleur: [0.42, 0.45, 0.5], avant: 2 },
    { t: "Synthèse", taille: 13, gras: true, avant: 14 }, { filet: true },
  ];
  const sections = [], fichiers = [], noms = new Set(), corps = [];
  for (const type of d.types) {
    const evs = cats.get(type) || [];
    if (!evs.length) continue;
    const T = TYPES[type], J = JUSTIF[type];
    const total = evs.reduce((a, e) => a + num(e.montant), 0);
    const nb = evs.reduce((a, e) => a + (e.docs || []).length, 0);
    const effet = d.effet ? calculer(situation(yd, new Set(evs.map((e) => e.id)))).impotNet - r0.impotNet : null;
    const cases = [...new Set(evs.map((e) => J.cas(e)))].join(", ");
    blocs.push({ t: `• ${T.label} (case ${cases}) : ${fmt(total, 2)} · ${evs.length} opération${evs.length > 1 ? "s" : ""} · ${nb} justificatif${nb > 1 ? "s" : ""}${effet !== null ? ` · effet sur l'impôt ${fmt(-effet)}` : ""}`, retrait: 4 });
    corps.push(`- ${T.label} (case ${cases}) : ${fmt(total, 2)}, ${evs.length} opération${evs.length > 1 ? "s" : ""}`);
    const sec = [{ t: `${T.label} · case ${cases}`, taille: 13, gras: true, avant: 16 }, { t: `Total ${fmt(total, 2)}${effet !== null ? ` · effet sur l'impôt ${annee} : ${fmt(-effet)}` : ""}`, taille: 9.5, couleur: [0.42, 0.45, 0.5] }, { filet: true }];
    for (const ev of evs) {
      sec.push({ t: `${dateFr(ev.date)} · ${ev.benef || "bénéficiaire non précisé"} · ${fmt(num(ev.montant), 2)}`, gras: true, avant: 6 });
      if (ev.commentaire) sec.push({ t: `Commentaire : ${ev.commentaire}`, retrait: 10 });
      const docs = ev.docs || [];
      if (!docs.length) sec.push({ t: "Aucun justificatif joint", retrait: 10, couleur: [0.75, 0.4, 0.05] });
      for (let k = 0; k < docs.length; k++) {
        const doc = await docsGet(docs[k].id).catch(() => null);
        if (!doc) { sec.push({ t: `Justificatif introuvable sur cet appareil : ${docs[k].nom}`, retrait: 10, couleur: [0.75, 0.2, 0.1] }); continue; }
        const m = String(Math.round(num(ev.montant) * 100) / 100).replace(".", ",");
        let base = [ev.date || annee, J.court, ev.benef ? nomPropre(ev.benef) : "", m + "€"].filter(Boolean).join("_") + (docs.length > 1 ? `_${k + 1}` : "");
        let nom = `${base}.${extension(doc.nom, doc.type)}`, n = 2;
        while (noms.has(nom)) nom = `${base}-${n++}.${extension(doc.nom, doc.type)}`;
        noms.add(nom);
        fichiers.push({ nom, blob: doc.blob, type: doc.type });
        sec.push({ t: `Justificatif : ${nom}`, retrait: 10, couleur: [0.25, 0.3, 0.38] });
      }
    }
    sections.push(...sec);
  }
  blocs.push(...sections, { t: "Montants saisis par le contribuable. Les cases indiquées sont celles de la déclaration de revenus (formulaire 2042 et annexes). Les effets sur l'impôt sont calculés par Silo selon le barème en vigueur ou projeté.", taille: 8.5, couleur: [0.42, 0.45, 0.5], avant: 18 });
  const recapNom = `Recapitulatif_justificatifs_${annee}.pdf`;
  const recap = new File([pdfTexte(blocs, { titre: `Justificatifs fiscaux - revenus ${annee}`, pied: `Silo · revenus ${annee}` })], recapNom, { type: "application/pdf" });
  const tous = [recap, ...fichiers.map((f) => new File([f.blob], f.nom, { type: f.type || "application/octet-stream" }))];
  let files = tous;
  if (d.format === "zip") {
    const contenu = await Promise.all(tous.map(async (f) => ({ nom: f.name, data: new Uint8Array(await f.arrayBuffer()) })));
    files = [new File([zip(contenu)], `Justificatifs_${annee}.zip`, { type: "application/zip" })];
  }
  const sujet = `Justificatifs fiscaux – revenus ${annee}${prenom && prenom !== "Vous" ? ` – ${prenom}` : ""}`;
  const texte = `Bonjour,\n\nVous trouverez ci-joint mes justificatifs fiscaux pour les revenus ${annee} :\n${corps.join("\n")}\n\nLe récapitulatif PDF détaille chaque opération et le nom du justificatif correspondant.\n\nCordialement`;
  d.pret = { files, sujet, corps: texte, liste: d.format === "zip" ? [files[0].name, ...tous.map((f) => "   · " + f.name)] : tous.map((f) => f.name) };
  render();
}
function telecharger(files) {
  files.forEach((f, i) => setTimeout(() => { const a = document.createElement("a"); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); }, i * 400));
}

// ----- Calcul -----
function vueCalcul(r) {
  const R = RULES[S.annee];
  const tr = R.bareme.tranches;
  const q = r.rni / r.parts;
  const parts = [];
  let bas = 0;
  const cols = ["#B9C0CE", "var(--sal)", "var(--per)", "var(--don)", "var(--imm)"];
  tr.forEach((t, i) => { const h = Math.min(q, t.jusqua); if (h > bas) parts.push({ w: h - bas, t: t.taux, c: cols[i] }); bas = t.jusqua; });
  const tot = parts.reduce((a, p) => a + p.w, 0) || 1;
  const pour100 = r.revenusDeclares > 0 ? (Math.max(0, r.impotNet) / r.revenusDeclares) * 100 : 0;
  const couleur = (l) => l.cle.startsWith("sal") ? "var(--sal)" : l.cle.startsWith("per") ? "var(--per)" : l.cle.startsWith("don") ? "var(--don)" : l.cle.startsWith("ed") || l.cle.startsWith("garde") ? "var(--fam)" : l.cle.startsWith("pa_") ? "var(--imm)" : l.total ? "var(--ink)" : "#B9C0CE";
  const lignes = r.trace.map((l, i) => {
    const op = ui.open[l.cle];
    const det = l.detail || l.source || l.case;
    const val = l.unite === "parts" ? `${l.montant.toLocaleString("fr-FR")} part${l.montant > 1 ? "s" : ""}` : fmt(l.montant);
    return `<div class="line ${l.total ? "tot" : ""}" ${det ? `data-open="${l.cle}" role="button"` : ""}>
      <div class="h"><i class="dot" style="background:${couleur(l)}"></i><span>${esc(l.libelle)}${l.case ? `<small>case ${esc(l.case)}${det && !op ? " · touchez pour le détail" : ""}</small>` : det && !op ? `<small>touchez pour le détail</small>` : ""}</span><span class="v ${l.montant < 0 && l.unite !== "parts" ? "g" : ""}">${val}</span></div>
      ${op ? `<div class="open">${esc(l.detail || "")}${l.source ? `<div class="src">${esc(l.source)}</div>` : ""}${l.param && l.param.statut !== "definitif" ? `<div class="src" style="color:var(--warn)">Paramètre ${l.param.statut === "projet" ? "en projet" : "hypothétique"}</div>` : ""}</div>` : ""}
    </div>`;
  }).join("");
  const cases = casesDeclaration(situation(), r).map(([c, l, v]) => `<span class="c">${c}</span><span>${esc(l)}</span><b>${v ? fmt(v) : "à cocher"}</b>`).join("");
  return `${enTete("Le calcul", `${R.libelle} · ${r.parts.toLocaleString("fr-FR")} part${r.parts > 1 ? "s" : ""}`)}
  <div class="card">
    <div class="hi">Sur 100 € de revenus déclarés, vous payez</div>
    <div class="row" style="justify-content:space-between"><div style="font-size:34px;font-weight:700;letter-spacing:-.8px">${pour100.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}&nbsp;€</div>${badge(statutAffiche(r))}</div>
    ${parts.length ? `<div class="stack">${parts.map((p) => `<i style="width:${(p.w / tot) * 100}%;background:${p.c}">${Math.round(p.t * 100)}&nbsp;%</i>`).join("")}</div>
    <div class="hi" style="font-size:11.5px;margin-top:6px">Votre revenu par part (${fmt(q)}) découpé par tranche du barème. Taux marginal : ${pct(r.tauxMarginal, 0)}.</div>` : ""}
  </div>
  ${noteSalaires()}
  ${r.alertes.map((a) => `<div class="alert">${esc(a)}</div>`).join("")}
  <div class="card" style="padding:4px 16px">${lignes}</div>
  ${cases ? `<div class="sect"><h2>Prêt à déclarer</h2><div class="card"><div class="cases">${cases}</div><div class="hi" style="margin-top:10px">Montants à reporter dans votre déclaration en ligne. Vérifiez les cases préremplies par l'administration.</div></div></div>` : ""}
  <div class="note">Moteur déterministe : chaque ligne s'ouvre sur sa formule, son arrondi et sa source. Règles : ${esc(R.sources.join(" · "))}.</div>`;
}

// Cases de la déclaration 2042 à reporter, à partir des montants saisis.
function casesDeclaration(s, r) {
  const out = [];
  const couple = estCouple(s.foyer);
  const decl = couple ? [0, 1] : [0];
  const L = ["A", "B"];
  for (const i of decl) {
    const d = s.declarants[i], p = d.prenom;
    if (num(d.salaires)) out.push([`1${L[i]}J`, `Salaires (${p})`, num(d.salaires)]);
    if (d.fraisReels !== null && d.fraisReels !== undefined && num(d.fraisReels)) out.push([`1${L[i]}K`, `Frais réels (${p})`, num(d.fraisReels)]);
    if (num(d.pensions)) out.push([`1${L[i]}S`, `Pensions, retraites (${p})`, num(d.pensions)]);
    if (num(d.per)) out.push([i ? "6NT" : "6NS", `Versements PER (${p})`, num(d.per)]);
    const dern = salaires()[i]?.dernier;
    if (dern && dern.mois === 12 && num(dern.cumulHSExo)) out.push([i ? "1HH" : "1GH", `Heures sup. exonérées (${p})`, Math.round(num(dern.cumulHSExo))]);
  }
  const a = s.autres;
  if (num(a.foncierMicroBrut)) out.push(["4BE", "Loyers bruts, micro-foncier", num(a.foncierMicroBrut)]);
  if (num(a.dividendes)) out.push(["2DC", "Dividendes", num(a.dividendes)]);
  if (num(a.interets)) out.push(["2TR", "Intérêts et autres produits", num(a.interets)]);
  if (a.optionBareme && num(a.dividendes) + num(a.interets)) out.push(["2OP", "Option pour le barème (case à cocher)", 0]);
  if (num(a.csgDeductible)) out.push(["6DE", "CSG déductible", num(a.csgDeductible)]);
  const pe = (s.charges.pensionsEnfantsMajeurs || []).reduce((x, y) => x + num(y), 0);
  if (pe) out.push(["6EL", "Pensions aux enfants majeurs", pe]);
  if (num(s.charges.pensionsAutres)) out.push(["6GU", "Autres pensions alimentaires", num(s.charges.pensionsAutres)]);
  if (num(s.dons.aidePersonnes)) out.push(["7UD", "Dons aux organismes d'aide aux personnes", num(s.dons.aidePersonnes)]);
  if (num(s.dons.general)) out.push(["7UF", "Autres dons", num(s.dons.general)]);
  if (num(s.credits.emploiDomicile)) out.push(["7DB", "Emploi d'un salarié à domicile", num(s.credits.emploiDomicile)]);
  if (num(s.credits.gardeEnfants)) out.push(["7GA", "Frais de garde (enfant de moins de 6 ans)", num(s.credits.gardeEnfants)]);
  return out;
}

// ----- Et si… -----
const SIMS = {
  augmentation: { label: "J'ai une augmentation", min: 0, max: 30, step: 1, def: 5, unit: "%", titre: "Augmentation de salaire", c: "var(--sal)" },
  per: { label: "Je verse sur un PER", min: 0, max: 10000, step: 100, def: 1000, unit: "€", titre: "Versement PER supplémentaire", c: "var(--per)" },
  don: { label: "Je fais un don", min: 0, max: 3000, step: 50, def: 200, unit: "€", titre: "Don à une association", c: "var(--don)" },
  mariage: { label: "Je me marie / me pacse", min: 0, max: 120000, step: 1000, def: 30000, unit: "€", titre: "Salaires nets imposables du conjoint", c: "var(--fam)" },
  enfant: { label: "Un enfant en plus", min: 1, max: 3, step: 1, def: 1, unit: "", titre: "Nombre d'enfants en plus", c: "var(--fam)" },
};
function scenario(type, v) {
  const s = situation();
  if (type === "augmentation") s.declarants.forEach((d) => (d.salaires = Math.round(num(d.salaires) * (1 + v / 100))));
  if (type === "per") s.declarants[0].per = num(s.declarants[0].per) + v;
  if (type === "don") s.dons.general = num(s.dons.general) + v;
  if (type === "mariage") { s.foyer.situation = "marie"; s.foyer.parentIsole = false; s.declarants[1].salaires = v; s.declarants[1].per = 0; }
  if (type === "enfant") s.foyer.enfants = (s.foyer.enfants || 0) + v;
  return s;
}
function vueSim(r) {
  const t = ui.sim, C = SIMS[t];
  const v = ui.simVal[t] ?? C.def;
  const s2 = scenario(t, v);
  const r2 = calculer(s2);
  const d = r2.impotNet - r.impotNet;
  let phrase = "";
  if (t === "augmentation") { const gain = s2.declarants.reduce((a, x) => a + num(x.salaires), 0) - situation().declarants.reduce((a, x) => a + num(x.salaires), 0); phrase = `Sur <b>${fmt(gain)}</b> de salaire imposable en plus, <b>${fmt(d)}</b> partent en impôt. Il vous reste <b class="g">${fmt(gain - d)}</b>.`; }
  if (t === "per") phrase = `Verser <b>${fmt(v)}</b> réduit votre impôt de <b class="g">${fmt(-d)}</b>. Coût réel : <b>${fmt(v + d)}</b>, mais cet argent est bloqué jusqu'à la retraite et sera imposé à la sortie.`;
  if (t === "don") phrase = `Un don de <b>${fmt(v)}</b> vous coûte réellement <b>${fmt(v + d)}</b> après réduction d'impôt de <b class="g">${fmt(-d)}</b>.`;
  if (t === "mariage") { const seul = clone(situation()); const conj = situationVide(S.annee); conj.declarants[0].salaires = v; const sep = r.impotNet + calculer(conj).impotNet; phrase = `Imposés séparément, vous paieriez <b>${fmt(sep)}</b> à deux. Ensemble : <b>${fmt(r2.impotNet)}</b>, soit <b class="${r2.impotNet <= sep ? "g" : "w"}">${fmt(r2.impotNet - sep)}</b>. L'année de l'union, vous pouvez choisir l'imposition séparée si elle est plus favorable.`; }
  if (t === "enfant") phrase = `Avec ${v} enfant${v > 1 ? "s" : ""} de plus à charge, votre impôt varie de <b class="${d <= 0 ? "g" : "w"}">${fmt(d)}</b>${r2.plafonnement > 0 ? " (avantage plafonné)" : ""}.`;
  const p = ((v - C.min) / (C.max - C.min)) * 100;
  return `${enTete("Et si…", "Testez sans toucher à vos données")}
  <div class="pills">${Object.entries(SIMS).map(([k, x]) => `<button class="${k === t ? "on" : ""}" data-sim="${k}">${x.label}</button>`).join("")}</div>
  <div class="card" style="text-align:center">
    <div class="hi">${C.titre}</div>
    <div class="big" id="simv">${C.unit === "%" ? "+ " + v + " %" : C.unit === "€" ? fmt(v) : "+ " + v}</div>
    <input type="range" min="${C.min}" max="${C.max}" step="${C.step}" value="${v}" data-range="${t}" style="--c:${C.c};--p:${p}%" aria-label="${esc(C.titre)}">
    <div class="row hi" style="justify-content:space-between;font-size:11.5px"><span>${C.min}${C.unit ? " " + C.unit : ""}</span><span>${C.max.toLocaleString("fr-FR")}${C.unit ? " " + C.unit : ""}</span></div>
  </div>
  <div class="vs"><div>Aujourd'hui<b>${fmt(r.impotNet)}</b><span class="hi">d'impôt</span></div><div style="background:var(--sal-l)">Scénario<b>${fmt(r2.impotNet)}</b><span class="hi">${badge(r2.statut)}</span></div></div>
  <div class="card" style="background:var(--fam-l)"><div style="font-size:14.5px;line-height:1.55">${phrase}</div>
  ${r2.tauxMarginal !== r.tauxMarginal ? `<div class="hi" style="margin-top:8px">Votre taux marginal passe de ${pct(r.tauxMarginal, 0)} à ${pct(r2.tauxMarginal, 0)}.</div>` : ""}</div>
  ${t === "per" || t === "don" ? `<button class="btn" data-a="simapply">Enregistrer ce ${t === "per" ? "versement" : "don"} dans mon année</button>` : ""}`;
}

// ----- Objectifs -----
const anneau = (p, c, l) => `<div class="ring" style="background:conic-gradient(${c} 0 ${Math.min(100, p)}%,${l} ${Math.min(100, p)}% 100%)"><span>${Math.round(p)}&nbsp;%</span></div>`;
function vueObjectifs(r) {
  const s = situation(), R = RULES[S.annee];
  const fin = new Date(`${S.annee}-12-31T23:59`);
  const j = Math.ceil((fin - new Date()) / 864e5);
  const items = [];
  const d0 = s.declarants[0];
  if (S.profil.depenses.per) {
    if (d0.perPlafond != null && d0.perPlafond !== "") { const pl = num(d0.perPlafond), u = num(d0.per); items.push(`<div class="cr">${anneau(pl ? (u / pl) * 100 : 0, "var(--per)", "var(--per-l)")}<div class="t">Plafond PER<small>${fmt(u)} versés sur ${fmt(pl)}<br>Reste ${fmt(Math.max(0, pl - u))}</small></div></div>`); }
    else items.push(`<div class="cr">${anneau(0, "var(--per)", "var(--per-l)")}<div class="t">Plafond PER<small>Renseignez-le dans « Mon année »<br>(dernier avis d'imposition)</small></div></div>`);
  }
  if (S.profil.depenses.dons) { const lim = Math.round(r.rni * 0.2), u = num(s.dons.general) + num(s.dons.aidePersonnes); items.push(`<div class="cr">${anneau(lim ? (u / lim) * 100 : 0, "var(--don)", "var(--don-l)")}<div class="t">Dons<small>${fmt(u)} sur ${fmt(lim)} ouvrant droit<br>à réduction cette année</small></div></div>`); }
  const dejaPaye = num(s.prelevements.pasPreleve) + num(s.prelevements.acomptes);
  items.push(`<div class="cr">${anneau(r.impotNet > 0 ? (dejaPaye / r.impotNet) * 100 : 100, "var(--sal)", "var(--sal-l)")}<div class="t">Impôt déjà payé<small>${r.solde > 0 ? `Reste ${fmt(r.solde)} à payer en septembre` : r.solde < 0 ? `${fmt(-r.solde)} vous seront remboursés` : "Rien à régulariser"}</small></div></div>`);
  const pistes = [];
  const essai = (mut) => { const x = clone(s); mut(x); return calculer(x).impotNet - r.impotNet; };
  if (S.profil.depenses.per && (d0.perPlafond == null || d0.perPlafond === "" || num(d0.perPlafond) - num(d0.per) >= 1000)) { const d = essai((x) => (x.declarants[0].per = num(x.declarants[0].per) + 1000)); if (d < 0) pistes.push(["var(--per)", "P", "1 000 € de plus sur le PER", `coût réel ${fmt(1000 + d)} · argent bloqué`, d]); }
  if (S.profil.depenses.dons) { const d = essai((x) => (x.dons.aidePersonnes = num(x.dons.aidePersonnes) + 200)); if (d < 0) pistes.push(["var(--don)", "♥", "200 € d'aide aux personnes", `coût réel ${fmt(200 + d)}`, d]); }
  if (S.profil.depenses.emploi) { const d = essai((x) => (x.credits.emploiDomicile = num(x.credits.emploiDomicile) + 1000)); pistes.push(["var(--fam)", "⌂", "1 000 € d'emploi à domicile", `coût réel ${fmt(1000 + d)}`, d]); }
  if (S.profil.revenus.salaires && num(d0.salaires) > 0 && (d0.fraisReels === null || d0.fraisReels === undefined)) pistes.push(["var(--imm)", "?", "Frais réels ou forfait ?", "Testez vos frais réels dans « Mon année »", null]);
  return `<div class="top"><div><div class="hi">${j > 0 ? `Avant le 31 décembre ${S.annee} · J-${j}` : `Année ${S.annee} terminée`}</div><h1>Vos objectifs</h1></div>
    <div class="year">${ANNEES.map((a) => `<button class="${S.annee === a ? "on" : ""}" data-year="${a}">${a}</button>`).join("")}</div></div>
  <div class="card" style="display:flex;flex-direction:column;gap:8px">${items.join("")}</div>
  ${pistes.length ? `<div class="card" style="padding:8px 16px"><h2 style="font-size:14px;margin:6px 0 2px">Pistes chiffrées</h2>${pistes.map(([c, ic, t, sub, d]) => `<div class="ev"><div class="ic" style="background:${c}">${ic}</div><div class="t">${t}<small>${sub}</small></div>${d === null ? `<span class="badge b-projection">À tester</span>` : `<span class="a g">${fmt(d)}</span>`}</div>`).join("")}</div>` : ""}
  <div class="note">Une réduction d'impôt n'est pas un gain : une dépense de 1 000 € qui réduit l'impôt de 660 € vous coûte toujours 340 €. Silo affiche toujours le coût réel.</div>`;
}

// ----- Feuille d'ajout -----
function typesDisponibles() {
  return Object.entries(TYPES).filter(([k, T]) => !T.dep || S.profil.depenses[T.dep]).map(([k]) => k);
}
function vueSheet() {
  const sh = ui.sheet;
  const T = TYPES[sh.type];
  const couple = estCouple(Y().base.foyer);
  const v = num(sh.montant);
  const sit = situation();
  const avec = clone(sit);
  applyEvent(avec, { ...sh, montant: v });
  const ra = calculer(sit), rb = calculer(avec);
  const d = rb.impotNet - ra.impotNet;
  const p = Math.min(100, (v / T.max) * 100);
  const contrepartie = { per: "Argent bloqué jusqu'à la retraite (sauf cas de déblocage), puis imposé à la sortie. L'économie est réelle, mais ce n'est pas de l'argent gratuit.", donGeneral: "Le don reste une dépense : la réduction d'impôt en rembourse seulement une partie.", donAide: "Organismes d'aide aux personnes en difficulté (repas, soins, logement) : réduction de 75 % dans la limite légale, puis 66 %.", emploi: "Crédit d'impôt : remboursé même si vous ne payez pas d'impôt. Conservez les attestations.", garde: "Pour les enfants de moins de 6 ans au 1er janvier, gardés hors du domicile.", pensionEnfant: "Déductible dans la limite légale par enfant majeur non rattaché ; l'enfant la déclare en revenu.", pensionAutre: "Déductible si le parent est dans le besoin et si le montant est proportionné à vos ressources ; il la déclare en revenu.", pas: "Ajoutez ce qui a été retenu sur votre bulletin de salaire." }[sh.type];
  const anim = !ui.sheet.vu; ui.sheet.vu = true;
  return `<div class="sheet-bg ${anim ? "anim" : ""}" data-a="close"><div class="sheet" role="dialog" aria-label="Ajouter un événement">
    <div class="grab"></div>
    <div class="row" style="justify-content:space-between"><h1 style="font-size:24px">Ajouter</h1><button class="hi" data-a="close" style="font-size:15px">Fermer</button></div>
    <div class="tiles">${typesDisponibles().map((k) => { const X = TYPES[k]; return `<button class="tile ${k === sh.type ? "sel" : ""}" style="background:${X.l};--c:${X.c}" data-type="${k}"><div class="ic" style="background:${X.c}">${X.ic}</div><div>${X.label}<small>${X.sub}</small></div></button>`; }).join("")}</div>
    <div class="card" style="text-align:center">
      <div class="hi">${T.q}</div>
      <input class="big" id="amount" type="text" inputmode="decimal" value="${v ? fmt(v) : ""}" placeholder="0 €" data-amount aria-label="Montant en euros">
      <input type="range" min="0" max="${T.max}" step="${T.max > 5000 ? 100 : 10}" value="${Math.min(v, T.max)}" data-slide style="--c:${T.c};--p:${p}%" aria-label="Montant">
      <div class="row" style="justify-content:space-between;gap:8px;margin-top:8px">
        <input type="date" value="${sh.date}" data-date style="border:0;background:var(--soft);border-radius:10px;padding:8px;font-size:14px">
        ${couple && sh.type === "per" ? `<div class="seg" style="flex:1">${[0, 1].map((i) => `<button class="${(sh.decl || 0) === i ? "on" : ""}" data-decl="${i}">${esc(Y().base.declarants[i].prenom)}</button>`).join("")}</div>` : ""}
        ${sh.type === "pensionEnfant" ? `<div class="seg" style="flex:1">${[1, 2, 3].map((i) => `<button class="${(sh.enfant || 1) === i ? "on" : ""}" data-enf="${i}">Enfant ${i}</button>`).join("")}</div>` : ""}
      </div>
    </div>
    ${sh.type === "pas" ? "" : `<div class="res" id="res"><div style="background:var(--fam-l)">Impôt en ${d <= 0 ? "moins" : "plus"}<b class="${d <= 0 ? "g" : "w"}">${fmt(d)}</b></div><div>Coût réel<b>${fmt(Math.max(0, v + d))}</b></div></div>`}
    ${sh.type === "pas" ? "" : `<div class="card" style="padding:4px 16px">
      ${JUSTIF[sh.type].benef ? `<div class="field"><label for="sh.benef">${JUSTIF[sh.type].benef}</label><input class="txt" type="text" id="sh.benef" data-shf="benef" value="${esc(sh.benef || "")}" placeholder="facultatif"></div>` : ""}
      <div class="field"><label for="sh.commentaire">Commentaire</label><input class="txt" type="text" id="sh.commentaire" data-shf="commentaire" value="${esc(sh.commentaire || "")}" placeholder="facultatif"></div>
      <div class="field"><label>Justificatif<small>${(sh.files || []).length ? sh.files.map((f) => esc(f.name || "photo")).join(", ") : esc(JUSTIF[sh.type].piece)}</small></label><label class="btn sec" style="cursor:pointer;padding:8px 12px;font-size:13.5px;width:auto;flex:none;white-space:nowrap">📎 Joindre<input type="file" multiple accept="application/pdf,image/*" data-act="shdoc" hidden></label></div>
    </div>`}
    <div class="note">💡 ${contrepartie}</div>
    <button class="btn" data-a="save" ${v > 0 ? "" : "disabled style='opacity:.4'"}>Enregistrer</button>
  </div></div>`;
}
function applyEvent(s, ev) {
  const yd = { base: s, events: [{ ...ev, id: "tmp" }] };
  const r = situation(yd);
  Object.assign(s, r);
}

// ----- Premier lancement -----
function vueBienvenue() {
  const P = S.profil, f = S.annees[S.annee].base.foyer;
  return `<div class="welcome">
    <div class="logo">S</div>
    <div><h1>Bienvenue dans Silo</h1><div class="hi" style="font-size:15px;margin-top:6px;line-height:1.5">Votre impôt sur le revenu, calculé au fil de l'année, selon les règles officielles. Vos données restent sur cet appareil.</div></div>
    <div class="card" style="display:flex;flex-direction:column;gap:12px">
      <h2>Votre situation</h2>
      <div class="chips">${[["celibataire", "Célibataire"], ["marie", "Marié(e)"], ["pacse", "Pacsé(e)"], ["divorce", "Divorcé(e)"], ["veuf", "Veuf(ve)"]].map(([k, l]) => `<button class="${f.situation === k ? "on" : ""}" data-wsit="${k}">${l}</button>`).join("")}</div>
      <div class="field" style="border:0;padding:0"><label>Enfants à charge</label><div class="stepper"><button data-step="foyer.enfants" data-d="-1">−</button><span>${f.enfants || 0}</span><button data-step="foyer.enfants" data-d="1">+</button></div></div>
      <h2 style="margin-top:6px">Vos revenus</h2>
      <div class="chips">${[["salaires", "Salaires"], ["pensions", "Retraites"], ["foncier", "Loyers"], ["financier", "Placements"]].map(([k, l]) => `<button class="${P.revenus[k] ? "on" : ""}" data-prof="revenus.${k}">${l}</button>`).join("")}</div>
      <h2 style="margin-top:6px">Ce qui pourrait réduire votre impôt</h2>
      <div class="chips">${[["per", "PER"], ["dons", "Dons"], ["emploi", "Emploi à domicile"], ["garde", "Garde d'enfant"], ["pensions", "Pensions alimentaires"]].map(([k, l]) => `<button style="--c:var(--per)" class="${P.depenses[k] ? "on" : ""}" data-prof="depenses.${k}">${l}</button>`).join("")}</div>
    </div>
    <div class="note">Silo calcule l'impôt sur le revenu (barème, quotient familial, décote, réductions et crédits courants). Les situations non couvertes sont signalées, jamais estimées en silence.</div>
    <button class="btn" data-a="start">Commencer</button>
  </div>`;
}

// ---------- Interactions ----------
function setPath(obj, path, val) { const k = path.split("."); let o = obj; while (k.length > 1) o = o[k.shift()]; o[k[0]] = val; }
function getPath(obj, path) { return path.split(".").reduce((o, k) => o?.[k], obj); }
function majTousLesAns(fn) { for (const a of ANNEES) fn(S.annees[a].base); }

document.addEventListener("click", async (e) => {
  const askb = e.target.closest("[data-ask]");
  if (askb && ui.ask) { const a = ui.ask; const v = document.getElementById("askin")?.value; ui.ask = null; render(); a.resolve(askb.dataset.ask === "1" ? (a.saisie ? v || null : true) : null); return; }
  const t = e.target.closest("[data-tab],[data-year],[data-a],[data-type],[data-open],[data-sim],[data-sw],[data-step],[data-prof],[data-del],[data-decl],[data-enf],[data-wsit],[data-act],[data-ev]");
  if (!t) return;
  const D = t.dataset;
  if (D.a === "close" && e.target !== t) return; // clic à l'intérieur de la feuille
  if (D.act) {
    const i = +D.i, c = Y().sal[i];
    switch (D.act) {
      case "bulletin": case "shdoc": case "evdoc": return;
      case "deldoc": { const ev = Y().events.find((x) => x.id === ui.evd); ev.docs = ev.docs.filter((x) => x.id !== D.k); await docsDel(D.k).catch(() => {}); sauver(); break; }
      case "delev": if (await demander("Supprimer cette opération ?", "L'opération et ses justificatifs seront supprimés de cet appareil.", { bouton: "Supprimer", danger: true })) { await supprimerEvent(ui.evd); ui.evd = null; } break;
      case "dossier": { const cats = categories(); ui.dossier = { types: [...cats.keys()], effet: true, format: "zip", dest: (S.destinataires || [])[0] || "", pret: null }; break; }
      case "dtype": { const d = ui.dossier; d.types = d.types.includes(D.k) ? d.types.filter((x) => x !== D.k) : [...d.types, D.k]; d.pret = null; break; }
      case "deffet": ui.dossier.effet = !ui.dossier.effet; ui.dossier.pret = null; break;
      case "dformat": ui.dossier.format = D.k; ui.dossier.pret = null; break;
      case "ddest": ui.dossier.dest = D.k; break;
      case "dmemo": S.destinataires = [...(S.destinataires || []), ui.dossier.dest]; sauver(); toast("Adresse mémorisée sur cet appareil"); return;
      case "dprep": toast("Préparation du dossier…"); try { await preparerDossier(); } catch (e) { toast("Préparation impossible : " + (e.message || e)); } return;
      case "dshare": {
        const p = ui.dossier.pret, dest = ui.dossier.dest;
        if (dest && navigator.clipboard) navigator.clipboard.writeText(dest).catch(() => {});
        if (navigator.canShare && navigator.canShare({ files: p.files })) {
          try { await navigator.share({ files: p.files, title: p.sujet, text: p.corps }); toast("Dossier partagé"); }
          catch (e) { if (e.name !== "AbortError") telecharger(p.files); }
        } else { telecharger(p.files); toast("Partage indisponible : fichiers enregistrés"); }
        return;
      }
      case "ddl": telecharger(ui.dossier.pret.files); return; // le choix du fichier est traité à « change »
      case "salvue": ui.salVue = { ...(ui.salVue || {}), [i]: D.k }; break;
      case "clearnet": c.net = null; sauver(); break;
      case "addper": { const m = Math.min(12, Math.max(2, new Date().getMonth() + 1)); c.periodes = [...(c.periodes || []), { mois: m, brut: num(c.brut) }]; sauver(); break; }
      case "delper": c.periodes.splice(+D.k, 1); sauver(); break;
      case "addhausse": { const bs = (c.bulletins || []).filter((b) => b.annee === S.annee).sort((a, b) => b.mois - a.mois); const m = Math.min(12, (bs[0]?.mois || 0) + 1); c.hausse = { ancien: bs[0]?.brutMois ? Math.round(bs[0].brutMois * 12) : null, nouveau: null, mois: m, versement: m }; sauver(); break; }
      case "delhausse": c.hausse = null; sauver(); break;
      case "delbul": c.bulletins = c.bulletins.filter((b) => b.id !== D.k); sauver(); break;
      case "bulmanuel": ouvrirVerif(i, null, { periode: { mois: null, annee: S.annee }, champs: {}, fiabilite: {}, statut: null, alertes: [] }); return;
      case "verifclose": ui.verif = null; break;
      case "verifok": validerVerif(); return;
    }
    render(); return;
  }
  if (D.tab) { S.tab = D.tab; ui.sheet = null; sauver(); render(); scrollTo(0, 0); return; }
  if (D.year) { S.annee = +D.year; sauver(); render(); return; }
  if (D.type) { ui.sheet.type = D.type; render(); return; }
  if (D.open) { ui.open[D.open] = !ui.open[D.open]; render(); return; }
  if (D.sim) { ui.sim = D.sim; render(); return; }
  if (D.decl) { ui.sheet.decl = +D.decl; render(); return; }
  if (D.enf) { ui.sheet.enfant = +D.enf; render(); return; }
  if (D.wsit) { majTousLesAns((b) => (b.foyer.situation = D.wsit)); render(); return; }
  if (D.prof) { const v = !getPath(S.profil, D.prof); setPath(S.profil, D.prof, v); sauver(); render(); return; }
  if (D.step) { majTousLesAns((b) => setPath(b, D.step, Math.max(0, (getPath(b, D.step) || 0) + +D.d))); sauver(); render(); return; }
  if (D.del) { await supprimerEvent(D.del); render(); return; }
  if (D.ev) { ouvrirDetail(D.ev); return; }
  if (D.sw) {
    const b = Y().base;
    if (D.sw === "foyer.parentIsole") majTousLesAns((x) => (x.foyer.parentIsole = !x.foyer.parentIsole));
    else if (D.sw === "a.optionBareme") b.autres.optionBareme = !b.autres.optionBareme;
    else if (/^s\d\.cadre$/.test(D.sw)) { const c = Y().sal[+D.sw[1]]; c.cadre = c.cadre === false; }
    else if (/^d\d\.fr$/.test(D.sw)) { const d = b.declarants[+D.sw[1]]; d.fraisReels = d.fraisReels === null || d.fraisReels === undefined ? 0 : null; }
    sauver(); render(); return;
  }
  switch (D.a) {
    case "start": S.onboarded = true; S.tab = "annee"; sauver(); render(); break;
    case "add": { const types = typesDisponibles(); ui.sheet = { type: types.find((k) => k !== "pas") || "pas", montant: 0, date: today(), decl: 0, enfant: 1 }; render(); break; }
    case "close": ui.sheet = null; ui.evd = null; ui.dossier = null; render(); break;
    case "save": if (num(ui.sheet.montant) > 0) {
      const sh = ui.sheet;
      const ev = { id: uid(), type: sh.type, montant: num(sh.montant), date: sh.date, decl: sh.decl || 0, enfant: sh.enfant || 1, benef: sh.type === "pas" ? "" : (sh.benef || "").trim(), commentaire: sh.type === "pas" ? "" : (sh.commentaire || "").trim(), docs: [] };
      try { for (const f of sh.files || []) ev.docs.push(await stockerDoc(f)); } catch (_) { toast("Justificatif non enregistré : stockage indisponible"); }
      Y().events.push(ev); ui.sheet = null; sauver(); toast("Enregistré");
    } break;
    case "simapply": { const v = ui.simVal[ui.sim] ?? SIMS[ui.sim].def; Y().events.push({ id: uid(), type: ui.sim === "per" ? "per" : "donGeneral", montant: v, date: today(), decl: 0 }); sauver(); S.tab = "accueil"; toast("Ajouté à votre année"); break; }
    case "export": await exporter(); break;
    case "reset": if (await demander("Effacer toutes vos données ?", "Toutes les années, saisies et événements seront supprimés de cet appareil. Exportez d'abord une sauvegarde si vous voulez les garder.", { bouton: "Tout effacer", danger: true })) { S = etatInitial(); await docsVider().catch(() => {}); sauver(); render(); } break;
  }
});

document.addEventListener("change", async (e) => {
  const t = e.target;
  if (t.dataset.f) { majChamp(t.dataset.f, t.value); sauver(); render(); }
  if (t.dataset.sel) { majTousLesAns((b) => setPath(b, t.dataset.sel, t.value)); sauver(); render(); }
  if (t.dataset.date !== undefined && ui.sheet) { ui.sheet.date = t.value; render(); }
  if (t.dataset.a === "import" && t.files[0]) await importer(t.files[0]);
  if (t.dataset.act === "shdoc" && ui.sheet) { ui.sheet.files = [...(ui.sheet.files || []), ...t.files]; render(); }
  if (t.dataset.act === "evdoc" && ui.evd && t.files.length) {
    const ev = Y().events.find((x) => x.id === ui.evd);
    try { for (const f of t.files) { const d = await stockerDoc(f); ev.docs = [...(ev.docs || []), d]; ui.evdUrls[d.id] = URL.createObjectURL(f); } sauver(); toast("Justificatif ajouté"); }
    catch (_) { toast("Justificatif non enregistré : stockage indisponible"); }
    render();
  }
  if (t.dataset.shf && ui.sheet) ui.sheet[t.dataset.shf] = t.value;
  if (t.dataset.evf && ui.evd) { const ev = Y().events.find((x) => x.id === ui.evd); const k = t.dataset.evf; ev[k] = k === "montant" ? num(t.value) : t.value.trim(); sauver(); render(); }
  if (t.dataset.df && ui.dossier) { ui.dossier[t.dataset.df] = t.value.trim(); render(); }
  if (t.dataset.act === "bulletin" && t.files[0]) { const f = t.files[0]; t.value = ""; await importerBulletin(f, +t.dataset.i); }
  if (t.dataset.hmois) { const [i, k] = t.dataset.hmois.split("."); const h = Y().sal[+i].hausse; h[k] = +t.value; if (k === "mois" && h.versement < h.mois) h.versement = h.mois; sauver(); render(); }
  if (t.dataset.salmois) { const [i, k] = t.dataset.salmois.split(".").map(Number); Y().sal[i].periodes[k].mois = +t.value; sauver(); render(); }
  if (t.dataset.vf && ui.verif) { const k = t.dataset.vf; ui.verif.champs[k] = t.value.trim() === "" ? null : num(t.value); ui.verif.fiabilite[k] = t.value.trim() === "" ? null : "saisi"; ui.verif.vu = true; render(); }
  if (t.dataset.vsel && ui.verif) { ui.verif.periode[t.dataset.vsel] = t.value ? +t.value : null; ui.verif.vu = true; render(); }
});

document.addEventListener("input", (e) => {
  const t = e.target;
  if (t.dataset.range) { ui.simVal[t.dataset.range] = +t.value; render(); const r = document.querySelector("[data-range]"); r && r.focus(); }
  if (t.dataset.slide !== undefined && ui.sheet) { ui.sheet.montant = +t.value; render(); const r = document.querySelector("[data-slide]"); r && r.focus(); }
  if (t.dataset.amount !== undefined && ui.sheet) {
    ui.sheet.montant = num(t.value);
    const pos = t.selectionStart; render();
    const a = document.getElementById("amount"); if (a) { a.focus(); try { a.setSelectionRange(pos, pos); } catch (_) {} }
  }
});

function majChamp(f, raw) {
  const b = Y().base;
  const v = raw.trim() === "" ? (f.endsWith("perPlafond") ? null : 0) : num(raw);
  let ms = f.match(/^s(\d)\.(net|brut|rappel|primes)$/);
  if (ms) { Y().sal[+ms[1]][ms[2]] = raw.trim() === "" && ms[2] !== "rappel" && ms[2] !== "primes" ? null : v; return; }
  ms = f.match(/^s(\d)\.h([na])$/);
  if (ms) { Y().sal[+ms[1]].hausse[ms[2] === "n" ? "nouveau" : "ancien"] = raw.trim() === "" ? null : v; return; }
  ms = f.match(/^s(\d)\.p(\d+)$/);
  if (ms) { Y().sal[+ms[1]].periodes[+ms[2]].brut = v; return; }
  const m = f.match(/^d(\d)\.(\w+)$/);
  if (m) { b.declarants[+m[1]][m[2]] = v; return; }
  const [g, k] = f.split(".");
  const grp = { a: "autres", p: "prelevements" }[g];
  b[grp][k] = v;
}

// ---------- Sauvegarde chiffrée (AES-GCM, clé dérivée du mot de passe) ----------
async function cle(mdp, sel) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(mdp), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt: sel, iterations: 250000, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
const b64 = (u) => { const a = new Uint8Array(u); let s = ""; for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode.apply(null, a.subarray(i, i + 32768)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
// Sauvegarde complète : un ZIP (état + justificatifs) chiffré par mot de passe.
async function exporter() {
  const mdp = await demander("Mot de passe de la sauvegarde", "Il chiffre le fichier (données et justificatifs) et vous sera demandé pour l'importer. Sans lui, la sauvegarde est illisible, y compris pour vous.", { saisie: true, bouton: "Chiffrer" });
  if (!mdp) return;
  toast("Préparation de la sauvegarde…");
  const docs = await docsTous().catch(() => []);
  const enc = new TextEncoder();
  const entrees = [{ nom: "etat.json", data: enc.encode(JSON.stringify(S)) }, { nom: "docs.json", data: enc.encode(JSON.stringify(docs.map(({ blob, ...m }) => m))) }];
  for (const d of docs) entrees.push({ nom: "docs/" + d.id, data: new Uint8Array(await d.blob.arrayBuffer()) });
  const sel = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await cle(mdp, sel), zip(entrees));
  const nom = `silo-sauvegarde-${today()}.silo`;
  const file = new File([JSON.stringify({ silo: 2, sel: b64(sel), iv: b64(iv), data: b64(data) })], nom, { type: "application/octet-stream" });
  // Nouveau geste de l'utilisateur pour ouvrir le menu Partager (exigé par iOS après un traitement long).
  if (!(await demander("Sauvegarde prête", `${docs.length} justificatif${docs.length > 1 ? "s" : ""} inclus · ${(file.size / 1048576).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Mo. Sur iPhone : « Enregistrer dans Fichiers » puis iCloud Drive.`, { bouton: "Enregistrer" }))) return;
  S.derniereSauvegarde = today(); sauver();
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: "Sauvegarde Silo" }); render(); return; } catch (e) { if (e.name === "AbortError") return; } }
  telecharger([file]); render();
}
async function importer(file) {
  try {
    const env = JSON.parse(await file.text());
    const mdp = await demander("Mot de passe de la sauvegarde", "Saisissez le mot de passe choisi lors de l'export.", { saisie: true, bouton: "Importer" });
    if (!mdp) return;
    const clair = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(env.iv) }, await cle(mdp, unb64(env.sel)), unb64(env.data)));
    let s, docs = [];
    if (env.silo === 2) {
      const ent = dezip(clair), dec = new TextDecoder();
      const lire = (n) => ent.find((e) => e.nom === n);
      s = JSON.parse(dec.decode(lire("etat.json").data));
      for (const m of JSON.parse(dec.decode(lire("docs.json").data))) { const e = lire("docs/" + m.id); if (e) docs.push({ ...m, blob: new Blob([e.data], { type: m.type }) }); }
    } else s = JSON.parse(new TextDecoder().decode(clair));
    if (!s.annees) throw new Error("format");
    await docsVider().catch(() => {});
    for (const d of docs) await docsPut(d);
    S = charger(s); S.derniereSauvegarde = S.derniereSauvegarde || today(); sauver(); toast(`Sauvegarde importée${docs.length ? ` · ${docs.length} justificatif${docs.length > 1 ? "s" : ""}` : ""}`); render();
  } catch (e) { toast("Import impossible : mot de passe ou fichier incorrect"); }
}
// Demande au navigateur de ne pas effacer les données de Silo (justificatifs compris).
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

render();
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) navigator.serviceWorker.register("sw.js").catch(() => {});

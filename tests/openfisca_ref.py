"""Calcule l'impôt de référence avec OpenFisca-France pour chaque cas de tests/cases.json.

Usage : python openfisca_ref.py cases.json reference.json
OpenFisca-France est un modèle libre et indépendant du système socio-fiscal français ;
il sert de second avis automatisé pour les revenus 2025 (législation définitive).
"""
import json
import sys

from openfisca_core.simulation_builder import SimulationBuilder
from openfisca_france import FranceTaxBenefitSystem

TBS = FranceTaxBenefitSystem()


def to_openfisca(case):
    y = str(case["annee"])
    f = case["foyer"]
    couple = f["situation"] in ("marie", "pacse")
    statut = {"celibataire": "celibataire", "marie": "marie", "pacse": "pacse", "divorce": "divorce", "veuf": "veuf"}[f["situation"]]
    ind = {}
    decl = case["declarants"][: 2 if couple else 1]
    names = []
    for i, d in enumerate(decl):
        name = f"d{i}"
        names.append(name)
        ind[name] = {
            "date_naissance": {"ETERNITY": "1985-01-01"},
            "statut_marital": {f"{y}-{m:02d}": statut for m in range(1, 13)},
            "salaire_imposable": {y: d.get("salaires", 0) or 0},
            "retraite_imposable": {y: d.get("pensions", 0) or 0},
        }
        if d.get("fraisReels") not in (None, ""):
            ind[name]["frais_reels"] = {y: d["fraisReels"]}
    kids = []
    moins6 = f.get("enfantsMoins6", 0)
    k = 0
    for j in range(f.get("enfants", 0)):
        name = f"e{k}"; k += 1
        birth = "2022-01-01" if j < moins6 else "2012-01-01"
        ind[name] = {"date_naissance": {"ETERNITY": birth}}
        kids.append(name)
    for j in range(f.get("enfantsAlternes", 0)):
        name = f"e{k}"; k += 1
        ind[name] = {"date_naissance": {"ETERNITY": "2012-01-01"}, "garde_alternee": {f"{y}-{m:02d}": True for m in range(1, 13)}}
        kids.append(name)
    ff = {"declarants": names, "personnes_a_charge": kids}
    a = case.get("autres", {})
    dons = case.get("dons", {})
    cr = case.get("credits", {})
    ch = case.get("charges", {})
    vals = {
        "caseT": f.get("parentIsole", False) and not couple,
        "f4be": a.get("foncierMicroBrut", 0),
        "f2dc": a.get("dividendes", 0),
        "f2tr": a.get("interets", 0),
        "f2op": a.get("optionBareme", False),
        "f6de": a.get("csgDeductible", 0),
        "f7ud": dons.get("aidePersonnes", 0),
        "f7uf": dons.get("general", 0),
        "f7db": cr.get("emploiDomicile", 0),
        "f6gu": ch.get("pensionsAutres", 0),
        "f6el": sum(ch.get("pensionsEnfantsMajeurs", [])[:1]),
    }
    if cr.get("gardeEnfants"):
        vals["f7ga"] = cr["gardeEnfants"]
    for kname, v in vals.items():
        ff[kname] = {y: v}
    sit = {
        "individus": ind,
        "foyers_fiscaux": {"ff": ff},
        "familles": {"fa": {"parents": names, "enfants": kids}},
        "menages": {"me": {"personne_de_reference": names[:1], "conjoint": names[1:2], "enfants": kids}},
    }
    return sit


def main(src, dst):
    cases = json.load(open(src))
    out = {}
    for c in cases:
        sim = SimulationBuilder().build_from_entities(TBS, to_openfisca(c))
        y = str(c["annee"])
        r = {}
        for v in ["rni", "nbptr", "ir_plaf_qf", "decote", "ip_net", "reductions", "credits_impot", "impot_revenu_restant_a_payer"]:
            try:
                r[v] = float(sim.calculate(v, y)[0])
            except Exception as e:  # noqa
                r[v] = None
        out[c["id"]] = r
    json.dump(out, open(dst, "w"), indent=1)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])

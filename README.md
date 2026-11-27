# Silo · simulateur d'impôt sur le revenu

Application web installable (PWA), hors ligne, qui calcule l'impôt sur le revenu d'un foyer selon les règles officielles. Toutes les données restent sur l'appareil.

## Organisation

| Fichier | Rôle |
| --- | --- |
| `engine/rules.js` | Référentiel des paramètres fiscaux, une entrée par année de revenus, chaque valeur avec sa source et son statut (définitif, projet, hypothèse) |
| `engine/engine.js` | Moteur de calcul déterministe : `calculer(situation)` rend le résultat et la trace ligne par ligne |
| `app.js`, `styles.css`, `index.html` | Interface (aucun calcul fiscal) |
| `sw.js`, `manifest.webmanifest`, `icons/` | Installation sur l'écran d'accueil et fonctionnement hors ligne |
| `tests/unit.test.mjs` | Tests unitaires (exemples de la brochure DGFiP, règles isolées) |
| `tests/gen_cases.mjs`, `tests/openfisca_ref.py`, `tests/compare.mjs` | Comparaison avec OpenFisca-France sur plus de 300 cas |
| `tools/build-artifact.mjs` | Version « fichier unique » pour un aperçu en ligne |

## Périmètre couvert (version 1)

Salaires (abattement 10 % ou frais réels), pensions et retraites, micro-foncier, revenus de capitaux mobiliers (PFU 12,8 % ou option barème), CSG déductible, versements PER, pensions alimentaires, quotient familial et son plafonnement (y compris parent isolé et résidence alternée), décote, réductions pour dons (75 % et 66 %), crédits emploi à domicile et frais de garde, seuils de recouvrement, prélèvement à la source, acomptes et avance de janvier.

Signalé comme hors périmètre, jamais estimé en silence : veuf avec enfants à charge, contribution sur les hauts revenus, micro-foncier au-delà de 15 000 €. Non traités : prélèvements sociaux, plus-values, revenus exceptionnels (système du quotient), invalidité et anciens combattants, revenus étrangers, IFI.

## Années

- **Revenus 2025** : législation définitive (loi n° 2026-103 du 19 février 2026, brochure pratique IR 2026). Statut « Exact ».
- **Revenus 2026** : barème du PLF 2027 (non adopté) ; autres seuils indexés de 2,1 % par hypothèse. Statut « Projection ».

## Tests

```
node --test tests/unit.test.mjs
node tests/gen_cases.mjs
python tests/openfisca_ref.py tests/cases.json tests/reference.json   # nécessite pip install openfisca-france
node tests/compare.mjs
```

État au 27 novembre 2026 : 12 tests unitaires réussis ; 307 cas sur 307 concordants avec OpenFisca (dont 28 à 1 € près, dus aux arrondis d'OpenFisca qui ne suit pas l'arrondi à l'euro le plus proche de la DGFiP).

## Mettre à jour les règles (une à deux fois par an)

1. Quand la loi de finances est promulguée, ouvrir `engine/rules.js`.
2. Pour l'année concernée, remplacer chaque valeur par la valeur officielle (brochure pratique IR, BOFiP), mettre à jour `source` et passer `statut` à `"definitif"`.
3. Pour une nouvelle année, copier l'entrée précédente sous la nouvelle clé avec `statut: "projet"` ou `"hypothese"`.
4. Lancer les tests. Ajouter au moins un cas réel (votre avis d'imposition) dans `tests/unit.test.mjs`.
5. Changer `VERSION` dans `sw.js`, puis republier les fichiers. L'application se met à jour à sa prochaine ouverture avec réseau.

## Installer sur iPhone

Publier le dossier sur un hébergement statique HTTPS gratuit (par exemple GitHub Pages), ouvrir l'adresse dans Safari, puis Partager > « Sur l'écran d'accueil ». L'hébergeur ne sert que le code : la page interdit toute connexion sortante (`connect-src 'none'`).

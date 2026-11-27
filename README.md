# Silo · simulateur d'impôt sur le revenu

Application web installable (PWA), hors ligne, qui calcule l'impôt sur le revenu d'un foyer selon les règles officielles. Toutes les données restent sur l'appareil.

## Organisation

| Fichier | Rôle |
| --- | --- |
| `engine/rules.js` | Référentiel des paramètres fiscaux, une entrée par année de revenus, chaque valeur avec sa source et son statut (définitif, projet, hypothèse) |
| `engine/bulletin.js` | Lecture d'un bulletin de paie (texte du PDF) et projection du salaire net imposable annuel |
| `vendor/pdfjs/` | pdf.js (Mozilla, licence Apache 2.0) embarqué pour lire les PDF sur l'appareil, sans réseau |
| `docs.js` | Justificatifs : stockage local (IndexedDB), ZIP et PDF récapitulatif générés sur l'appareil |
| `engine/engine.js` | Moteur de calcul déterministe : `calculer(situation)` rend le résultat et la trace ligne par ligne |
| `app.js`, `styles.css`, `index.html` | Interface (aucun calcul fiscal) |
| `sw.js`, `manifest.webmanifest`, `icons/` | Installation sur l'écran d'accueil et fonctionnement hors ligne |
| `tests/unit.test.mjs` | Tests unitaires (exemples de la brochure DGFiP, règles isolées) |
| `tests/gen_cases.mjs`, `tests/openfisca_ref.py`, `tests/compare.mjs` | Comparaison avec OpenFisca-France sur plus de 300 cas |
| `tools/build-artifact.mjs` | Version « fichier unique » pour un aperçu en ligne |

## Périmètre couvert (version 1)

Salaires (abattement 10 % ou frais réels), pensions et retraites, micro-foncier, revenus de capitaux mobiliers (PFU 12,8 % ou option barème), CSG déductible, versements PER, pensions alimentaires, quotient familial et son plafonnement (y compris parent isolé et résidence alternée), décote, réductions pour dons (75 % et 66 %), crédits emploi à domicile et frais de garde, seuils de recouvrement, prélèvement à la source, acomptes et avance de janvier.

Signalé comme hors périmètre, jamais estimé en silence : veuf avec enfants à charge, contribution sur les hauts revenus, micro-foncier au-delà de 15 000 €. Non traités : prélèvements sociaux, plus-values, revenus exceptionnels (système du quotient), invalidité et anciens combattants, revenus étrangers, IFI.

## Salaire : quatre façons de le saisir

Priorité : net imposable saisi > dernier bulletin > brut.

1. **Net imposable annuel** : exact.
2. **Brut annuel** : net imposable estimé avec un ratio standard (78 % cadre, 80 % non-cadre), affiché « Estimation ».
3. **Brut modifié en cours d'année** : nouveau brut à partir d'un mois donné, prorata, rappel éventuel.
4. **Bulletin PDF** (texte, pas scan), lu localement : cumuls brut et net imposable, prélèvement à la source. Projection : cumul à fin de mois + mois restants × brut du mois × ratio personnel (cumul net imposable / cumul brut). Le bulletin le plus récent sert de base ; celui de décembre rend le salaire exact. « Mon salaire change » ajoute une augmentation pas encore visible sur le dernier bulletin (nouveau et ancien brut annuel, date d'effet, bulletin du premier versement) : mois restants plus rappel éventuel, au ratio standard ; elle n'est plus comptée dès qu'un bulletin postérieur au premier versement est importé. Un écran de vérification indique pour chaque montant « Lu », « À vérifier » (déduit) ou « Non trouvé », et tout se corrige à la main. Seuls les montants validés sont gardés, pas le fichier.

Formats reconnus (tests sur textes fictifs) : cumuls en bas de page sur deux colonnes, colonnes « Mois / Cumul annuel », tableau « Période / Année », valeurs sous les libellés, libellés « Net imposable », « Net fiscal », « Montant net imposable », « Cumul imposable », « Brut fiscal », « Brut cumulé »…

## Justificatifs et dossier par e-mail

- Chaque opération (don, pension, PER, emploi à domicile, garde) peut recevoir un bénéficiaire, un commentaire et un ou plusieurs justificatifs (PDF ou photo), stockés dans IndexedDB sur l'appareil. Touchez une opération du journal pour la modifier ou compléter ses justificatifs.
- « Mon année › Justificatifs » : synthèse par catégorie avec la case de déclaration et les opérations sans justificatif.
- « Préparer un dossier à envoyer » : choix des catégories, effet sur l'impôt facultatif, ZIP ou fichiers séparés. Silo produit un récapitulatif PDF et renomme chaque justificatif (`2026-03-12_Don_Croix-Rouge_150€.pdf`), puis ouvre le menu Partager (Mail…) avec objet et message préremplis. L'adresse saisie est copiée pour être collée dans « À » ; les adresses mémorisées restent sur l'appareil.
- Sauvegarde complète : un fichier `.silo` chiffré (AES-GCM, mot de passe) qui contient l'état et tous les justificatifs, à enregistrer dans iCloud Drive. iOS peut effacer les données d'une app web inutilisée plusieurs semaines ; Silo demande un stockage persistant et rappelle de sauvegarder.

## Années

- **Revenus 2025** : législation définitive (loi n° 2026-103 du 19 février 2026, brochure pratique IR 2026). Statut « Exact ».
- **Revenus 2026** : barème du PLF 2027 (non adopté) ; autres seuils indexés de 2,1 % par hypothèse. Statut « Projection ».

## Tests

```
node --test tests/unit.test.mjs tests/bulletin.test.mjs tests/docs.test.mjs
node tests/gen_cases.mjs
python tests/openfisca_ref.py tests/cases.json tests/reference.json   # nécessite pip install openfisca-france
node tests/compare.mjs
```

État au 27 novembre 2026 : 26 tests unitaires réussis (dont 11 sur les bulletins et 3 sur les justificatifs) ; 307 cas sur 307 concordants avec OpenFisca (dont 28 à 1 € près, dus aux arrondis d'OpenFisca qui ne suit pas l'arrondi à l'euro le plus proche de la DGFiP).

## Mettre à jour les règles (une à deux fois par an)

1. Quand la loi de finances est promulguée, ouvrir `engine/rules.js`.
2. Pour l'année concernée, remplacer chaque valeur par la valeur officielle (brochure pratique IR, BOFiP), mettre à jour `source` et passer `statut` à `"definitif"`.
3. Pour une nouvelle année, copier l'entrée précédente sous la nouvelle clé avec `statut: "projet"` ou `"hypothese"`.
4. Lancer les tests. Ajouter au moins un cas réel (votre avis d'imposition) dans `tests/unit.test.mjs`.
5. Changer `VERSION` dans `sw.js`, puis republier les fichiers. L'application se met à jour à sa prochaine ouverture avec réseau.

## Installer sur iPhone

Publier le dossier sur un hébergement statique HTTPS gratuit (par exemple GitHub Pages), ouvrir l'adresse dans Safari, puis Partager > « Sur l'écran d'accueil ». L'hébergeur ne sert que le code : la page interdit toute connexion sortante (`connect-src 'none'`).

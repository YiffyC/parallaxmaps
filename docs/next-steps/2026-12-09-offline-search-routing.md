# Next steps — recherche et itinéraire lents, maximum hors ligne (2026-12-09)

Objectif : que la recherche et le calcul d'itinéraire tournent au maximum sur le
téléphone, sans internet.

## Constats (relevés sur l'iPhone, build release Parallax Maps)

- `regions/_routing/` est **vide** : aucun graphe Valhalla installé alors que
  GitHub publie `europe-france-bourgogne`, `europe-france-centre`,
  `europe-germany-hessen` et `fr-paris` en `*-routing.tar`. Journal de l'app :
  `routing graphs skipped for europe-france-bourgogne: no-metro-coverage`.
  Cause : `routingCatalogTargets` ne cherchait que dans `REGION_CATALOG`
  (43 entrées compilées, métropoles seulement).
- **Photon** (`photon.komoot.io/api`) ne répondait plus (plus de 10-15 s depuis
  le Mac, 3 essais). L'app attend 5 s à chaque recherche, sans pause après
  échec, et les résultats par catégorie attendent Photon
  (`unifiedSearch.ts`, `maybeEmitStages`).
- **Overpass** : tous les serveurs en échec toute la journée (502/504/403/réponse
  invalide). La recherche ne l'interroge qu'après les autres sources, et le
  résultat final l'attend.
- OSRM répond en 0,2-0,3 s et FOSSGIS en 0,5-0,6 s depuis le Mac. Hypothèse
  **non vérifiée** pour la lenteur de l'itinéraire : `getCurrentPositionAsync`
  sans `maximumAge` ni délai maximal avant le calcul
  (`FloatingSearchPanel.tsx`, `LocationActionPanel.tsx`).
- L'app ne mesure aucune durée de recherche ni d'itinéraire.

## Fait (non commité)

- `routingGraphs.ts` : repli sur le graphe publié sous l'id du pack quand aucune
  métropole du catalogue ne correspond ; liste et nettoyage des graphes lus
  depuis le disque (`regions/_routing/*`) et non plus depuis le seul catalogue
  compilé ; `regionMissingRoutingGraph()`.
- `packRepair.ts` : au lancement, télécharge le graphe manquant de chaque région
  installée (mêmes règles que les autres téléchargements automatiques :
  pas en réseau mobile facturé sans autorisation, jamais en mode hors ligne).
- `photonGeocoder.ts` : pause de 2 min après un échec (`PhotonCoolingDownError`),
  donc plus d'attente de 5 s à chaque recherche quand Photon est en panne.
- `routeOrigin.ts` : position de départ = dernière position de moins de 30 s
  (précision ≤ 100 m), sinon nouvelle position avec un délai maximal de 5 s,
  sinon la dernière connue. Utilisé dans `FloatingSearchPanel` (×2) et
  `LocationActionPanel` ; le recalcul avec étapes charge aussi le graphe local.
- Journal de l'app : `routing / route timing` (ms, niveau de routage, raison) et
  `search / search timings` (ms par source, sources en échec).
- Communes hors ligne : les packs ne contiennent aucun nœud ville/village et
  la liste intégrée s'arrête aux ~6 000 plus grandes villes, donc « Jouy en j »
  donnait « No places match ». `searchIndex.searchLocalLocalities` reconstruit
  la commune à partir des adresses (`search_docs`, filtre FTS sur la colonne
  `city`, centre des adresses trouvées) et l'ajoute à l'étape `cities` de
  `unifiedSearch`. Sur la base copiée du téléphone : Jouy-en-Josas trouvée en
  30 ms ; « pa », « saint » < 100 ms (Mac). Test d'intégration
  `localLocalities` (SQLite réel) + 2 tests `unifiedSearch`.
- Tests : `routeOrigin`, `photonGeocoder` (pause), `packRepair` (étape routage),
  `routingGraphsInstall` (graphes par pack). Vérification de types, lint et
  Prettier OK ; 140 tests unitaires concernés OK.

## À faire

1. [ ] Vérifier sur l'iPhone : la réparation installe les graphes (journal
       `pack repair` → `routing`), puis **itinéraire en mode avion** ; relever
       `route timing` et `search timings`.
2. [ ] Overpass : ne pas faire attendre le résultat final de la recherche quand
       l'index local a déjà répondu.
3. [ ] Données : ajouter les nœuds `place=*` (ville/village/hameau) aux packs
       `search.sqlite` pour couvrir les communes sans adresses, et publier une
       vraie base GeoNames (`EXPO_PUBLIC_GEONAMES_DB_URL` pointe encore vers
       `cdn.example.com`).
4. [ ] Résultats par catégorie : ne plus attendre Photon du tout (aujourd'hui
       seule la pause après échec limite l'attente).

## Écran de téléchargement de région (demandé le 2026-12-09)

1. [ ] Barre de progression **par étape** avec un compteur visible
       (« Étape 3/6 — Import des index de recherche »), pour les étapes de
       `downloadService.downloadRegion` : fond de carte, détails des lieux,
       index de recherche (téléchargement + import), fragments, graphe de
       routage, adresses.
2. [ ] Faire avancer les barres existantes (`DownloadProgressBar.tsx`) :
       `finalizing`, `unpack` et tout `percent >= 100` passent en mode
       indéterminé ; les imports (`indices`, `places`) n'émettent pas de
       pourcentage réel. Vu sur l'iPhone : longue attente sur « import des
       index de recherche » sans progression.
3. [ ] Libellés : `geocoding` affiche « Downloading search index… » alors que
       c'est le paquet d'adresses ; `error` construit « Error: … » en dur.
4. [ ] Traduire l'écran d'accueil des régions : `RegionGate.tsx` (l. ~115,
       « One download gives you offline maps, routing and local search… »)
       est en anglais en dur au lieu de passer par `t()` / `src/i18n/fr.ts`.
       Faire le tour des autres textes en dur de `src/components/regions/`.

## Autres constats du 2026-12-09 (soir)

- Le calcul d'itinéraire lui-même : 277 ms (OSRM). Les ~40 s étaient ailleurs ;
  mesures ajoutées (`routing / route request` : permission, GPS, graphe,
  calcul) — à relire après un itinéraire réel.
- `fetchAndSeedCatalog` lancé 6 à 8 fois en parallèle au démarrage (4
  appelants × cache + réseau), une exécution réécrivant 355 régions (7,6 s).
  Corrigé (lecture unique + écriture des seules lignes modifiées + appels
  simultanés regroupés) — la dernière partie n'est **pas encore installée**.
- Le fond de carte Bourgogne a été téléchargé deux fois en parallèle
  (20:41:12 et 20:41:42) lors d'un retéléchargement : chercher le double
  déclenchement (auto-download + action manuelle ?).

## Communes et codes postaux (2026-12-09, soir)

- « poil » (Poil, 58170, Nièvre) ne trouvait que des commerces de Decize : la
  commune n'a **qu'une** fiche locale (« 16 Auberge de Poil », type `place`),
  et la recherche de communes ne lisait que les `address`. Corrigé : les
  catégories `address`, `admin` et `poi` comptent (`searchLocalLocalities`).
- Couverture faible : Bourgogne = 213 533 adresses, dont 21 605 seulement avec
  un code postal. Beaucoup de villages n'ont aucune fiche → introuvables hors
  ligne. Solution durable : ajouter les nœuds OSM `place=*`
  (city/town/village/hamlet) aux packs `search.sqlite`, ou une liste officielle
  des communes (COG + centres, Licence Ouverte) par pays.
- [ ] Recherche par code postal (« 58170 » → Poil, Luzy, Chiddes, Millay…).
- Graphes de routage : l'extraction passait par le worklet Hyperdrive, désactivé
  (`EXPO_PUBLIC_BARE_HYPERDRIVE_WORKLET`, addons natifs non embarqués) →
  « Hyperdrive worklet not available » pour **tous** les graphes. Remplacé par
  `src/utils/tarExtract.ts` (tar en JS) ; identique octet pour octet à Python
  sur `europe-france-bourgogne-routing.tar` (99 fichiers, 156 Mo).

## Proposition : le pays comme unité par défaut (2026-12-09)

Idée de l'utilisateur : télécharger un pays entier par défaut (la France
d'abord), garder les régions comme découpe interne.

Existant : `countryPacks.ts` regroupe déjà les sous-régions Geofabrik d'un pays
pour un téléchargement « pays entier » en un geste (`RegionsContent.tsx`).

Taille France métropolitaine (22 régions, releases `map-data-2026-12-*`) :
routage 4,08 Go · adresses 1,28 Go · recherche 0,75 Go · fragments 0,73 Go ·
fond de carte 0,49 Go — **≈ 7,5 Go** au total (transit retiré).

Points à trancher :

1. **Routage entre régions** : Valhalla est initialisé sur _un_ dossier de
   graphe (`initRouting(dir)`), et chaque graphe régional est coupé à la
   frontière de sa région. Un trajet Decize → Paris (Bourgogne → Centre →
   Île-de-France) ne peut donc pas se calculer sur l'appareil. Il faut un
   graphe **par pays**, construit à partir de l'extrait du pays entier :
   fusionner des tuiles régionales laisse des trous aux frontières.
2. Ordre de téléchargement : la région où l'on se trouve d'abord, puis le reste
   du pays en Wi-Fi (et en charge ?), avec une progression par étape.
3. Stockage : proposer « pays complet » vs « régions choisies » quand la place
   manque ; les adresses (1,3 Go) et le routage (4 Go) dominent.
4. Le pays par défaut se déduit de la position au premier lancement.

## Cartes proposées selon l'itinéraire (demandé le 2026-12-09)

Garder la région de base détectée par le téléphone. Pour un itinéraire
(ex. Nevers → Strasbourg), proposer uniquement les régions **traversées** qui
manquent : intersecter la géométrie de l'itinéraire (déjà calculé, en ligne si
besoin) avec les emprises du catalogue (`getCatalogRegionBounds`, ou mieux les
contours réels), dédupliquer, trier dans l'ordre du trajet, afficher la taille.
Dépend du routage entre régions (graphe pays ou « grands axes ») pour que le
trajet entier se calcule ensuite hors ligne.

## Place disque — piste 1 faite (2026-12-09)

- Supprimé les index d'adresses en double `geocoding_entries` et
  `geocoding_trigram` (plus aucune requête ne les lisait ; reconstruits après
  chaque import). Sur la base copiée du téléphone : **578 Mo libérés sur
  2,4 Go**, suppression en 4 s (Mac) → lancée après le démarrage
  (`dropLegacyAddressIndexes`, `app/_layout.tsx`), pas dans `getDatabase()`.
- Les pages libérées sont réutilisées par SQLite mais le fichier ne rétrécit
  pas sans `VACUUM` (réécriture complète, ~2 Go d'espace temporaire) : à faire
  à un moment calme (en charge ?), ou passer en `auto_vacuum=INCREMENTAL`.
- Reste : `search_docs_trigram` (408 Mo) couvre aussi les 2,3 M d'adresses ;
  le limiter aux noms perdrait la tolérance aux fautes sur les rues.

## Écran de téléchargement (2026-12-09, soir)

- Barre vide alors que le % monte : `backgroundColor: undefined` placé après
  `styles.barFill` écrasait sa couleur au moment où RN aplatit le tableau de
  styles → remplissage transparent. Corrigé (couleur seulement en cas d'erreur),
  test de rendu `downloadProgressBar.test.tsx`.
- « Index de recherche à 0 % » : c'était l'**import des adresses**, une seule
  requête `INSERT … SELECT` sans progression, mal libellée « Téléchargement de
  l'index de recherche ». Libellés « Téléchargement / Import des adresses »,
  barre animée pendant l'import.
- **Bug grave** : chaque re-téléchargement d'une région **réempilait** toutes
  ses adresses (`geocoding_data` sans clé unique, `INSERT OR IGNORE` n'ignorait
  rien), avec l'indexation de chaque ligne. Corrigé : remplacement dans une
  transaction (`geocodingImport.ts`), et import sauté si la base contient déjà
  exactement les lignes du pack. Test `geocodingImport.test.ts` (vrai SQLite).
- Reste : progression réelle de l'import (le découper par lots de ~20 k lignes
  via `LIMIT/OFFSET` sur la base attachée).
- Double téléchargement simultané d'une même région (auto-download + écran) :
  `downloadRegion` regroupe maintenant les appels par région
  (`utils/coalesceByKey.ts`) ; le second rejoint le premier et reçoit sa
  progression. Cause de « cannot start a transaction within a transaction ».

## Cartes proposées selon l'itinéraire — fait côté app (2026-12-09)

- `scripts/build-region-shapes.mjs` → `src/constants/regionShapes.json`
  (contours Geofabrik simplifiés ~1 km, découpés au bbox, 357 régions, 531 Ko).
  À relancer quand le catalogue change.
- `services/regions/routeRegions.ts` : régions traversées (échantillon ~1 km),
  pack régional préféré au pack ville ; test Nevers → Strasbourg = Bourgogne,
  Franche-Comté, Alsace (pas la Lorraine).
- `components/regions/RouteRegionOffer.tsx` dans l'aperçu d'itinéraire :
  « Télécharger » met les régions en file dans l'ordre du trajet ;
  « Pas maintenant » masque l'offre pour la destination (session).
- **Pas encore compilé ni testé sur l'iPhone.**
- Reste (point 2) : graphe national « grands axes » + routes locales par région
  issus d'un même build Valhalla du pays (niveaux 0/1 nationaux, niveau 2 par
  région, assemblés dans un seul dossier sur le téléphone). Pipeline CI à écrire.

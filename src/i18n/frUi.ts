/**
 * French for UI strings that used to be hard-coded in English (labels,
 * accessibility labels, alerts). `fr.ts` spreads this in; its own entries win.
 */
export const FR_UI: Record<string, string> = {
  // Relay (Mac seed node)
  'Pin it from the Mac app once one is published.':
    'Épinglez-le depuis l’app Mac dès qu’il est publié.',
  'Status from {age}': 'État d’il y a {age}',
  'The Mac keeps seeding whether or not this screen can reach it — controls travel over the Gun relay, so if that is unreachable the relay is invisible here.':
    'Le Mac continue de partager, que cet écran le joigne ou non : les commandes passent par le relais Gun, et s’il est injoignable, le relais n’apparaît pas ici.',
  'Check the Mac: the antenna icon says whether it is serving. If it has never been installed, run':
    'Regardez le Mac : l’icône d’antenne indique s’il partage. S’il n’a jamais été installé, lancez',
  'Controls are signed and the Mac only obeys devices you authorize. Run this once on the Mac — or use the Mac app, which needs no authorization:':
    'Les commandes sont signées et le Mac n’obéit qu’aux appareils autorisés. Lancez ceci une fois sur le Mac, ou utilisez l’app Mac, qui n’a pas besoin d’autorisation :',
  Budgets: 'Budgets',
  'Pairing with the Mac…': 'Association avec le Mac…',
  'The Mac did not answer. The code is still valid for two minutes — try scanning again.':
    'Le Mac n’a pas répondu. Le code reste valable deux minutes : scannez à nouveau.',
  'Linked. This phone can now control the relay and trust its pack manifests.':
    'Associé. Ce téléphone peut maintenant piloter le relais et se fier à ses listes de cartes.',

  // Regions
  "Delete all offline data for {name}? You'll need to re-download to use it offline.":
    'Supprimer toutes les données hors ligne de {name} ? Il faudra les retélécharger pour l’utiliser sans réseau.',
  'Error: {error}': 'Erreur : {error}',
  'Stored offline': 'Disponible hors ligne',
  'Delete {name}, {scope}': 'Supprimer {name}, {scope}',
  Source: 'Source',
  'Download from {source}': 'Télécharger depuis {source}',
  'Searches the mesh for a peer or relay seeding this pack.':
    'Cherche sur le réseau un appareil ou un relais qui partage cette carte.',
  'One download gives you offline maps, routing and local search for your area. You can add more areas later in Settings → Download Regions.':
    'Un seul téléchargement vous donne la carte, les itinéraires et la recherche hors ligne pour votre région. Vous pourrez en ajouter d’autres dans Réglages → Télécharger des régions.',
  'Relay {name} has announced it — searching the swarm…':
    'Le relais {name} l’a annoncée : recherche sur le réseau…',
  'No pack matches “{query}”.': 'Aucune carte ne correspond à « {query} ».',

  // Places and lists
  'Could not add this place to OpenStreetMap: {error}':
    'Impossible d’ajouter ce lieu à OpenStreetMap : {error}',
  'This place isn’t stored on this device, so its details can’t be shown. It may have been removed or saved on another device.':
    'Ce lieu n’est pas enregistré sur cet appareil, ses détails ne peuvent donc pas s’afficher. Il a peut-être été supprimé ou enregistré sur un autre appareil.',
  Email: 'E-mail',
  'Connector: {count}': 'Prise : {count}',
  'Connectors: {count}': 'Prises : {count}',
  'Verify I’m Here proves you were within 100 m without revealing your exact position. Signed with your device key.':
    '« Je suis ici » prouve que vous étiez à moins de 100 m sans révéler votre position exacte. Signé avec la clé de votre appareil.',
  Photos: 'Photos',
  Description: 'Description',
  'Could not load place data: {error}': 'Impossible de charger les données du lieu : {error}',
  'Your new place has been submitted to OpenStreetMap.':
    'Votre nouveau lieu a été envoyé à OpenStreetMap.',
  'Your changes have been submitted to OpenStreetMap.':
    'Vos modifications ont été envoyées à OpenStreetMap.',
  'Enter {field}': 'Saisir : {field}',
  'Was: {value}': 'Avant : {value}',
  'Submit {count} change to OSM': 'Envoyer {count} modification à OSM',
  'Submit {count} changes to OSM': 'Envoyer {count} modifications à OSM',
  'Remove "{name}" from this list?': 'Retirer « {name} » de cette liste ?',
  'Address not available': 'Adresse indisponible',
  'Delete "{name}" and all its places?': 'Supprimer « {name} » et tous ses lieux ?',
  'Could not read file': 'Impossible de lire le fichier',
  'Could not read files': 'Impossible de lire les fichiers',
  'Could not parse data': 'Impossible de lire les données',
  'It has been 24 hours — Google has likely emailed your export link. Download and unzip it, then import your saved places and reviews.':
    'Cela fait 24 heures : Google vous a sûrement envoyé le lien de votre export par e-mail. Téléchargez-le, décompressez-le, puis importez vos lieux et vos avis.',
  '— or paste content —': '— ou collez le contenu —',
  'CSV, JSON, GeoJSON, KML, or GPX from a Google Maps export (Google Takeout → Maps → Saved places → export, then pick the file above):':
    'CSV, JSON, GeoJSON, KML ou GPX issu d’un export Google Maps (Google Takeout → Maps → Lieux enregistrés → exporter, puis choisissez le fichier ci-dessus) :',
  'Import {count} reviews': 'Importer {count} avis',
  'No places found': 'Aucun lieu trouvé',
  'Open photo {n}, {caption}': 'Ouvrir la photo {n}, {caption}',
  'Rating: {value} of 5': 'Note : {value} sur 5',
  'Review photo {n} of {total}': 'Photo d’avis {n} sur {total}',
  'Choose Icon': 'Choisir une icône',
  'Change icon for {name}': 'Changer l’icône de {name}',
  'Delete {name}': 'Supprimer {name}',
  'Save {name} to another list': 'Enregistrer {name} dans une autre liste',
  'Fee applies': 'Payant',
  'Capacity: {count}': 'Capacité : {count}',
  'Floor {level}': 'Étage {level}',
  '{label} unavailable': '{label} indisponible',
  "We couldn't open that link for this place.": 'Impossible d’ouvrir ce lien pour ce lieu.',
  "We couldn't open the menu for this place.": 'Impossible d’ouvrir le menu de ce lieu.',
  "This place is mapped as an OSM {type}, which can't be edited here.":
    'Ce lieu est cartographié comme un {type} OSM, qui ne peut pas être modifié ici.',
  "This place isn't mapped in OpenStreetMap yet.":
    'Ce lieu n’est pas encore cartographié dans OpenStreetMap.',
  'Operator: {name}': 'Opérateur : {name}',
  'Reviews ({count})': 'Avis ({count})',
  "Cuisine from {country}, according to the restaurant's website":
    'Cuisine de ce pays : {country}, d’après le site du restaurant',
  Facebook: 'Facebook',
  Instagram: 'Instagram',
  'X / Twitter': 'X / Twitter',
  Restaurant: 'Restaurant',
  Café: 'Café',
  Parking: 'Parking',
  'Car Rental': 'Location de voitures',
  'Amusement Park': 'Parc d’attractions',
  Aquarium: 'Aquarium',
  Zoo: 'Zoo',
  Bar: 'Bar',
  Cash: 'Espèces',
  Coins: 'Pièces',
  'Credit/Debit Card': 'Carte bancaire',
  'Credit Card': 'Carte de crédit',
  'Debit Card': 'Carte de débit',
  Contactless: 'Sans contact',
  'Fully Vegan': 'Entièrement végan',
  'Fully Vegetarian': 'Entièrement végétarien',
  'Gluten-Free': 'Sans gluten',
  'Lactose-Free': 'Sans lactose',

  // Imagery and dash cam
  'Capture date {date}, {source}. Open capture timeline':
    'Prise le {date}, {source}. Ouvrir la chronologie des prises',
  Captures: 'Prises de vue',
  'Share dash cam clip': 'Partager la vidéo de la dashcam',
  'Play clip from {date}': 'Lire la vidéo du {date}',
  'Set camera zoom to {zoom} times': 'Régler le zoom de la caméra sur {zoom} fois',
  'Camera zoom {zoom} times': 'Zoom de la caméra {zoom} fois',
  'The camera could not start. Stop other camera apps and try again.':
    'La caméra n’a pas pu démarrer. Fermez les autres apps qui utilisent la caméra et réessayez.',
  'Uploading to Mapillary…': 'Envoi vers Mapillary…',
  Mapillary: 'Mapillary',
  'Connect Mapillary in Settings to upload. You can still keep or delete this drive.':
    'Connectez Mapillary dans les Réglages pour envoyer. Vous pouvez toujours garder ou supprimer ce trajet.',
  'Mapillary upload is not configured in this build. You can still keep or delete this drive.':
    'L’envoi vers Mapillary n’est pas configuré dans cette version. Vous pouvez toujours garder ou supprimer ce trajet.',
  '{done} of {total} uploaded': '{done} sur {total} envoyées',
  '{count} failed': '{count} en échec',
  'Photos stay on this device until you upload or delete them. Mapillary blurs faces and plates on its servers.':
    'Les photos restent sur cet appareil jusqu’à ce que vous les envoyiez ou les supprimiez. Mapillary floute visages et plaques sur ses serveurs.',
  'Failed to load panorama': 'Impossible de charger le panorama',

  // Navigation and map
  'Search for a destination and start a route.':
    'Cherchez une destination et lancez un itinéraire.',
  'Find {category} along the route': 'Trouver : {category} sur le trajet',
  'Show all {count}': 'Tout afficher ({count})',
  'On {road}': 'Sur {road}',
  'Faster route available, saves {time}': 'Itinéraire plus rapide disponible, gain de {time}',
  'Use {active} of {total} lanes': 'Prenez {active} voies sur {total}',
  'Move {name} earlier': 'Avancer {name}',
  'Move {name} later': 'Reculer {name}',
  'Remove {name}': 'Retirer {name}',
  'Exit {number}': 'Sortie {number}',
  'Next turn: {instruction}, in {distance}': 'Prochaine manœuvre : {instruction}, dans {distance}',
  'Speed limit {speed}': 'Limitation {speed}',
  'Open {name} listing': 'Ouvrir la fiche {name}',
  Satellite: 'Satellite',
  'Name this place': 'Nommer ce lieu',
  'Could not compute route': 'Impossible de calculer l’itinéraire',
  'Stop {n}': 'Étape {n}',
  'Remove "{name}"?': 'Retirer « {name} » ?',
  'Removed "{name}"': '« {name} » retiré',
  'Map scale {distance}': 'Échelle de la carte {distance}',
  'Map view. {count} nearby places visible.': 'Carte. {count} lieux proches visibles.',
  Menu: 'Menu',
  'Parked {mins} min ago': 'Garée il y a {mins} min',
  'Parked {hours} h ago': 'Garée il y a {hours} h',
  'Parked {hours} h {mins} min ago': 'Garée il y a {hours} h {mins} min',
  'Traffic coverage: {label}. Sources: {sources}':
    'Couverture trafic : {label}. Sources : {sources}',
  'Traffic coverage: {label}': 'Couverture trafic : {label}',

  // Search, settings, onboarding
  'Filters and sort, {count} active': 'Filtres et tri, {count} actifs',
  'Filters and sort': 'Filtres et tri',
  'Search for an address...': 'Rechercher une adresse…',
  Distance: 'Distance',
  '{minutes} min': '{minutes} min',
  Premium: 'Premium',
  Auto: 'Auto',
  CarPlay: 'CarPlay',
  OpenStreetMap: 'OpenStreetMap',
  Transport: 'Transport',
  'Scores a place against your own tastes using its listing data. Category by category, and per occasion for restaurants.':
    'Note un lieu selon vos goûts, à partir de ses propres données. Catégorie par catégorie, et par occasion pour les restaurants.',
  'Used by the Source picker on Download More Maps, so a mirror can be tested before every client is pointed at it. Autofilled from the newest published item; clear it to fall back to this month.':
    'Utilisé par le choix de source dans Télécharger d’autres cartes, pour tester un miroir avant d’y diriger tous les appareils. Prérempli avec la dernière publication ; videz-le pour revenir à ce mois-ci.',
  'No resolution yet': 'Pas encore déterminé',
  'Jump to {section} settings': 'Aller aux réglages : {section}',
  'No accounts — this secp256k1 key in your secure enclave is your identity. Actions are Schnorr-signed; reputation builds from contributions.':
    'Aucun compte : cette clé secp256k1, gardée dans la puce sécurisée, est votre identité. Vos actions sont signées (Schnorr) et votre réputation vient de vos contributions.',
  'Step {step} of {total}': 'Étape {step} sur {total}',
  "These are on to give you the full experience. Turn off anything you'd rather keep private.":
    'Ces options sont activées pour profiter de toute l’app. Désactivez celles que vous préférez garder privées.',
  'Map tiles, routing, and local search — ready before you lose signal. Download a region anytime from Profile → Manage Regions.':
    'Carte, itinéraires et recherche locale, prêts avant de perdre le réseau. Téléchargez une région quand vous voulez depuis Profil → Gérer les régions.',
  'Every phone is a node, not just a client — you seed map tiles, traffic probes, places, and imagery to nearby peers over an encrypted P2P mesh.':
    'Chaque téléphone est un nœud, pas un simple client : vous partagez cartes, données de trafic, lieux et images avec les appareils proches, sur un réseau pair-à-pair chiffré.',
  'Parallax Maps': 'Parallax Maps',
  Version: 'Version',
  'Developer mode is already on.': 'Le mode développeur est déjà activé.',
  'Developer mode is on.': 'Mode développeur activé.',
  '1 more tap to turn on developer mode.': 'Encore 1 appui pour activer le mode développeur.',
  '{count} more taps to turn on developer mode.':
    'Encore {count} appuis pour activer le mode développeur.',
};

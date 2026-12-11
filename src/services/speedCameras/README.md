# speedCameras

Speed-camera **control zones** (zones de contrôle) announced during driving
navigation.

## Why zones, not points

French law (décret n° 2012-3) forbids driver-assistance apps from showing the
exact position of a speed camera. Apps comply by announcing a fixed-length zone
that contains the camera. Polaris follows the same convention everywhere:

| Enforced limit (OSM `maxspeed`) | Zone length |
| ------------------------------- | ----------- |
| ≥ 110 km/h (motorway)           | 4 km        |
| ≤ 50 km/h (built-up)            | 300 m       |
| anything else, or unknown       | 2 km        |

The camera sits at a stable, id-derived fraction (10–90 %) of its zone, so the
zone edges do not point at it. Overlapping zones are merged. **Camera
coordinates never leave `controlZones.ts`**: callers only receive route-distance
intervals, and no map layer plots cameras.

## Contract

`controlZones.ts` (pure):

| Export                             | Purpose                                                   |
| ---------------------------------- | --------------------------------------------------------- |
| `parseSpeedCameras(payload)`       | Overpass JSON → `SpeedCamera[]`; malformed input → `[]`   |
| `parseMaxspeedKmh(raw)`            | `"90"`, `"110 km/h"`, `"55 mph"` → km/h; symbolic → null  |
| `zoneLengthMeters(maxspeedKmh)`    | Zone length from the table above                          |
| `cameraPositionFraction(id)`       | Stable position of the camera inside its zone, [0.1, 0.9] |
| `buildControlZones(route, cams)`   | On-route cameras (≤ 40 m) → merged `ControlZone[]`        |
| `controlZoneStatus(zones, meters)` | `inside` / `approaching` (≤ 1 km) / null                  |

`cameraFetcher.ts`:

| Export                     | Purpose                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------ |
| `sampleRoute(coords)`      | A point every 500 m, both ends kept                                                  |
| `buildSpeedCameraQuery()`  | `node["highway"="speed_camera"](around:250, polyline)`                               |
| `chunkSamples(samples)`    | ≤ 300 points per query, chunks share their boundary point                            |
| `SpeedCameraCorridorCache` | Corridor store; queries only uncovered stretches; never throws                       |
| `sharedSpeedCameraCache()` | The session's cache, shared by preview and trip; restarts past 5 000 queried samples |

## Offline packs (opt-in)

`offlineCameraStore.ts` keeps every camera of a downloaded region on the device,
one JSON file per region under `<documents>/speed-cameras/`. It is **off by
default**: nothing is fetched or stored until the user turns on "Store offline"
(regions screen, "Speed check zones" section, or Settings → Navigation;
`speedCameraOfflineEnabled`).

| Export                               | Purpose                                                     |
| ------------------------------------ | ----------------------------------------------------------- |
| `buildRegionCameraQuery(bounds)`     | One Overpass bbox query for the whole region                |
| `downloadRegionCameras(region)`      | Fetch and store a region; throws on failure, keeps old pack |
| `downloadCamerasForRegions(regions)` | Sequential download, returns `{ stored, failed }`           |
| `listOfflineCameraPacks()`           | Summaries (count, size, date) for the regions screen        |
| `deleteRegionCameras` / `deleteAll…` | Remove one / every pack                                     |
| `packCovers`, `camerasNearSamples`   | Pure helpers used by the corridor cache                     |

**Whole country.** The section also offers the device's country (from the
locale region, `homeCountryCode()`; mainland boxes in `COUNTRY_BOUNDS`), so a
driver with no downloaded region can store every zone of the country:
`downloadCountryCameras(code, onProgress)` splits the box into tiles of at most
2.5° × 3.7° (France: 16) and fetches them one by one. A country pack records
the tiles that answered (`tiles`) and covers only those; on a refresh, a tile
that fails keeps its previous data. The box includes border areas of the
neighbours, whose cameras come along, so everything inside a covered tile is
known. France measured on 2026-12-02: 3 941 cameras in OSM.

`offlineCameraSync.ts` keeps packs in step: switching on downloads the packs of
every downloaded region, switching off deletes them all (after a confirmation),
a finished region download stores its pack when opted in, and deleting a
region deletes its pack.

`SpeedCameraCorridorCache` takes an optional pack source. Route samples inside
a stored region are answered from the pack, with no request, and count as
covered; only stretches outside every pack go to Overpass. The shared cache
reads packs only while the setting is on. Camera coordinates stay inside this
service, like the online path.

## Network behaviour

Data comes from OSM through the shared `overpassClient` (serialised, throttled,
per-mirror cooldown, remote kill switch). A route costs one request per ~150 km
of new corridor, at most 8 per route; the cache is shared for the session, so
starting a previewed route, or a reroute through an already-queried area,
costs none. A failed request leaves the stretch uncovered and is retried on the
next route change. Coverage is only as good as OSM's `highway=speed_camera`
tagging.

## Wiring

`usePreviewControlZones(geometry)` (`src/hooks/`, mounted in `app/(tabs)/index.tsx`)
draws every zone of the route being previewed, before Go, into
`trafficStore.previewControlZoneLines`: no banner, no voice.

`controlZoneSession.ts` drives the active trip outside React, so it also runs
for a trip started from CarPlay with no phone screen: `initControlZoneSession()`
(booted by `bootNavigation` and `app/_layout.tsx`) holds it during every
driving trip, and `useSpeedControlZones(enabled)` (`src/hooks/`) holds it too
and renders its status. The session
rebuilds zones when the tracking service swaps the route array, speaks the
approach prompt once per zone, publishes the zones still ahead to
`trafficStore.controlZoneLines` (drawn in violet by `SpeedControlZoneLayer`,
with a badge at each zone start), and returns the status rendered by
`ControlZoneBanner`. The whole feature is gated by the "Speed check zones"
setting (`speedCheckZonesEnabled`, on by default).

Three prompts per zone, each spoken once: on approach ("Zone de contrôle à
venir"), on entering ("Vous entrez dans une zone de contrôle. La vitesse est
limitée à 80 kilomètres heure." — the limit is the lowest OSM `maxspeed` of the
zone's cameras, `ControlZone.maxspeedKmh`, in the user's units; omitted when
untagged) and on leaving ("Vous sortez de la zone de contrôle."). An exit is not
announced while zones are being rebuilt after a reroute.

CarPlay: `carPlayManager.syncRouteTraffic` paints the zones ahead violet
(`CONTROL_ZONE_COLOR`, the phone's `nav.controlZone`) over the traffic colours
through the existing `updateRouteTraffic` ranges (`overlayControlZones` keeps
them a partition of the route).

`controlZoneText.ts` holds the wording: French when the device locale is
French ("Zone de contrôle dans 900 m", spoken "Zone de contrôle à venir"),
English otherwise. Distances follow the app's Units setting.
`app/(tabs)/navigation.tsx` enables it for driving modes only
(`modeCapabilities.speedLimit`).

## Observability

- Metro: `[SpeedZones] N cameras in corridor, M zones on route, K requests, S offline samples` and
  `[SpeedZones] approaching zone, X m`, `[SpeedZones] entering zone, limit N km/h`, `[SpeedZones] leaving zone`; on a preview,
  `[SpeedZones] preview: N cameras in corridor, M zones on route, K requests`.
- Diagnostics log, scope `speedCameras`: `corridor fetched`, `corridor fetch
failed`, `zones built`.

## Known limits

- The OSM `direction` tag is ignored: a camera facing the other carriageway
  still yields a zone (the conservative side).
- Mobile radars and average-speed sections are not covered.
- Metro: `[SpeedZones] offline pack <region>: N cameras, X KB, T ms` after each pack download.
- Metro: `[SpeedZones] country pack <code>: N cameras, done/total tiles, X KB, T ms`.

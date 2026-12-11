## Why

The app talks to three kinds of network: commercial or keyed APIs (TomTom, Google
street-level imagery, Mapillary/Meta, Apple MapKit and geocoding, Yelp/TripAdvisor
ratings, keyed transit APIs), open community services with no account (OpenFreeMap,
OSM Overpass/Nominatim/Photon, FOSSGIS Valhalla, Transitous, Mangrove, Overture on
S3, GitHub region releases), and the decentralised mesh (Hyperswarm, Hyperdrive,
Nostr and Gun relays). A user who does not want a commercial dependency, or no
network at all, has no way to say so: each service has its own remote kill switch,
none of them user-facing.

## What Changes

- A **Network** setting (Settings → Display… → "Réseau") with three modes:
  - **Normal** (`full`, default): today's behaviour.
  - **No APIs** (`open`): every commercial or keyed API is cut; the mesh and open
    community services stay.
  - **Offline** (`offline`): no network at all, except a download the user starts
    (region pack, speed-camera pack), which runs as in `open` while it lasts.
- A **native network gate** (`PolarisNetworkGate`, iOS): a `URLProtocol` inserted
  into every `NSURLSession` default/ephemeral configuration and the shared session at
  image load. It intercepts only requests the mode forbids and fails them with
  `NSURLErrorNotConnectedToInternet`; loopback (the tile server) is never blocked.
  This covers JS `fetch`, images, MapLibre tiles (phone and CarPlay) and file
  downloads in one place. The mode is persisted natively so it applies before JS.
- Paths outside `NSURLSession` are gated in JS: the P2P mesh (UDP and WebSockets)
  stops in `offline`; Apple MapKit search and `CLGeocoder` reverse geocoding, the
  rating WebViews, the TomTom traffic overlay and the Mapillary layer run only in
  `full`.
- In `offline`, the connectivity service reports "no connection", so the existing
  offline paths take over: downloaded-pack basemap style, no satellite, on-device
  Valhalla, local search; automatic downloads (region auto-download, GeoNames) do
  not start.

## Non-goals

- Android (the native gate is iOS-only; Android keeps working in `full`).
- Blocking out-of-process traffic iOS makes on the app's behalf (push, App Store,
  iCloud sync daemon).

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/app-icon-dark.png" />
  <img src="docs/app-icon-light.png" width="140" alt="Parallax Maps app icon" />
</picture>

# Parallax Maps

**Navigation that keeps working without a signal — and without a corporate cloud.**

Turn-by-turn navigation, CarPlay, speed limits and speed cameras, place search
and offline maps, computed on the phone and shared between devices.

[![iOS](https://img.shields.io/badge/iOS-16.4%2B-black?logo=apple&logoColor=white)](#-getting-started)
[![Expo SDK 57](https://img.shields.io/badge/Expo_SDK-57-4630EB?logo=expo&logoColor=white)](#tech-stack)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](#tech-stack)
[![License: MIT](https://img.shields.io/badge/license-MIT-6C5CE7.svg)](LICENSE)

[Website](https://parallaxmaps.voidnode.zip) · [Privacy](https://parallaxmaps.voidnode.zip/privacy/) · [Features](#-features) · [Getting started](#-getting-started)

</div>

<table align="center">
  <tr>
    <td align="center"><img src="docs/screenshots/search.jpg" width="220" alt="Search and category results" /><br /><sub><b>Search that stays out of the way</b></sub></td>
    <td align="center"><img src="docs/screenshots/satellite.jpg" width="220" alt="Satellite map with place markers" /><br /><sub><b>Satellite and traffic layers</b></sub></td>
    <td align="center"><img src="docs/screenshots/offline-regions.jpg" width="220" alt="Offline region download screen" /><br /><sub><b>Maps that work without a signal</b></sub></td>
  </tr>
</table>

---

## 💡 Why Parallax?

Mainstream map apps send every search, route and position to one company's
servers. Parallax does the opposite: download a region once and the map, the
search and the routing run **on the phone**, in airplane mode if need be. What
does go over the network — anonymous traffic speeds, place edits, map data —
is shared directly between devices over an encrypted peer-to-peer mesh.

No account, no tracking, no ads. The interface is available in French and
English.

---

## ✨ Features

Each heading links to the technical README of that service.

### 📥 [Offline regions →](src/services/regions/README.md)

One download per region (or a whole country) gives the vector map, places,
addresses, towns and villages with their postcodes, and the on-device routing
graph. Routes along which a region is missing offer to download it, and a
region whose routing graph is missing repairs itself at launch. Downloaded
regions are seeded back to nearby peers, so they can fetch them from you
instead of a CDN.

### 🧭 [Navigation & routing →](src/services/routing/README.md)

Turn-by-turn guidance with an on-device [Valhalla](https://github.com/valhalla/valhalla)
engine, lane guidance, snap-to-route, off-route detection and automatic
rerouting. ETAs follow live traffic. Spoken guidance in French or English,
with a choice of voice, lowering the music while it speaks.

### 🚘 [CarPlay →](src/services/carplay/README.md)

Full navigation on the car screen: maneuvers, lanes, traffic, speed limit,
route previews, the Dashboard and the instrument cluster. Search by voice, with
favorites, recents and nearby categories one tap away.

### 🚦 [Speed limits](src/services/speedLimits/README.md) & [speed cameras →](src/services/speedCameras/README.md)

Posted limits read on the phone from the offline routing graph (nothing leaves
the phone), with online OpenStreetMap sources as fallback. A speedometer and the
limit sign show while driving, with or without a route, and turn red with a
haptic warning when you go over. Fixed speed cameras and their
speed-check zones show on the map and during guidance, from an offline
database per country (mobile radars and
average-speed sections are not covered yet).

### 🚗 [Live traffic →](src/services/traffic/README.md)

Congestion fused from anonymous, signed speed probes broadcast by nearby
devices, free open feeds, and an optional cold-start bridge. Your phone only
contributes once you opt in.

### 🔎 [Search →](src/services/search/README.md)

Places, addresses, towns, villages and postcodes ("58170") answered from local
SQLite FTS5 indexes in milliseconds. Network sources only fill the gaps, and
never hold back local results.

### 📍 [Places →](src/services/poi/README.md) · ⭐ [Lists & favorites →](src/services/places/README.md) · ✏️ [OSM editing →](src/services/osm/README.md)

Place cards with hours and contact details, community reviews from
[Mangrove](https://mangrove.reviews), Home/Work and saved lists (import from
Google Takeout, iCloud sync), and direct OpenStreetMap edits.

### 📷 [Street-level imagery →](src/services/imagery/README.md)

Capture geotagged street photos with privacy blur and signed metadata, and
browse Panoramax and Mapillary panoramas.

### 🌐 Network modes

Switchable in the settings, enforced by a native gate on every request:

- **Normal**: everything, including commercial services (Mapillary imagery,
  Apple search, TomTom traffic if you turn it on).
- **No APIs**: no commercial or keyed service; the peer-to-peer network and
  open community services (OpenStreetMap, OpenFreeMap, Panoramax, Mangrove)
  keep working.
- **Offline**: no network at all; maps, routes and search come from downloaded
  regions. A download you start yourself still runs.

---

## 🔒 Privacy

- No account: identity is a secp256k1 keypair generated on the device and kept
  in the iOS Keychain.
- Traffic probes are only sent once you opt in, signed with short-lived
  identities, and the start and end of each trip are trimmed so they do not
  reveal where you live.
- Online search sends a position rounded to about 1 km; TomTom traffic is off
  unless you turn it on.
- Crash reports (when enabled at build time) carry **no personal data**: no
  user, IP, device name, position, search query or screenshot
  ([details](src/services/diagnostics/README.md)).

---

## 🏗 Architecture

```
┌─────────────────────────────────────────────────────────┐
│  Expo Router (app/)              React Native UI         │
├─────────────────────────────────────────────────────────┤
│  Components (src/components) · Zustand stores            │
├─────────────────────────────────────────────────────────┤
│  Services (src/services)                                 │
│  routing · search · regions · traffic · carplay          │
│  speedLimits · speedCameras · poi · places · osm         │
│  imagery · sync · identity · network · diagnostics       │
├─────────────────────────────────────────────────────────┤
│  On device: SQLite FTS5 · Valhalla · MapLibre · CarPlay  │
├─────────────────────────────────────────────────────────┤
│  Peer-to-peer                                            │
│  backend/        → Hyperswarm (Bare worklet, DHT)        │
│  nodejs-assets/  → Hyperdrive (region replication)       │
│  Gun.js          → CRDT sync (edits, reviews)            │
├─────────────────────────────────────────────────────────┤
│  Network fallbacks: Photon · Nominatim · Overpass · OSRM │
└─────────────────────────────────────────────────────────┘
```

How the peer-to-peer layer works: [docs/architecture.md](docs/architecture.md).

### Tech stack

| Layer     | Technology                                             |
| --------- | ------------------------------------------------------ |
| Framework | React Native 0.86 + Expo SDK 57 (bare workflow)        |
| Language  | TypeScript (strict)                                    |
| Maps      | MapLibre React Native + vector tiles from region packs |
| Routing   | Valhalla on device (graph tiles in region packs)       |
| Search    | SQLite FTS5 on device · Photon / Nominatim as fallback |
| State     | Zustand                                                |
| Storage   | expo-sqlite · react-native-mmkv · expo-secure-store    |
| P2P       | Hyperswarm · Hyperdrive · Hypercore · Gun.js           |
| Identity  | @noble/curves secp256k1 (Schnorr)                      |
| Crashes   | Sentry (anonymous, optional)                           |
| Testing   | Jest 29 · @testing-library/react-native                |

---

## 🚀 Getting started

### Prerequisites

- Node.js ≥ 20 (CI uses 22), pnpm ≥ 9
- Xcode with the iOS SDK, CocoaPods

### Install & run

```bash
git clone https://github.com/YiffyC/parallaxmaps.git
cd parallaxmaps
pnpm install
pnpm ios:pods
pnpm ios           # iOS Simulator
pnpm ios:device    # connected iPhone
```

### Environment

Copy `.env.example` to `.env` (never commit it). No key is required; all are
optional:

```env
EXPO_PUBLIC_TOMTOM_API_KEY=      # bounded cold-start traffic bridge
EXPO_PUBLIC_OPEN_TRAFFIC_FEEDS=  # comma-separated free traffic feeds
EXPO_PUBLIC_SENTRY_DSN=          # anonymous crash reports (Sentry or GlitchTip)
```

### Quality checks

```bash
pnpm check         # lint + format + typecheck + tests
pnpm test          # unit tests
```

### Releases

Versions follow [Conventional Commits](https://www.conventionalcommits.org/):
release-please opens a release PR on `main` (version, `CHANGELOG.md`), and
Fastlane builds and uploads to TestFlight. See [docs/ios-release.md](docs/ios-release.md).

---

## 🙏 Credits

Parallax Maps is a fork of [Polaris Maps](https://github.com/ghobs91/polaris-maps).
Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors;
French postcodes from La Poste (Licence Ouverte).

## 📄 License

[MIT](LICENSE)

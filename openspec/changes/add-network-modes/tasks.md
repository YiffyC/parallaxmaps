## 1. Native gate

- [ ] 1.1 `PolarisNetworkGate.m`: URLProtocol + session-configuration swizzle at `+load`, mode persisted in `NSUserDefaults`, `setMode`, `setUserDownloadActive`, `blockedCount`, `[NetworkGate]` log
- [ ] 1.2 `plugins/withNetworkGate.js` config plugin; register the file in the current Xcode project

## 2. Policy

- [ ] 2.1 `networkMode` setting (`full` | `open` | `offline`) in `settingsStore`
- [ ] 2.2 `src/services/network/networkMode.ts`: `allowsCommercialApis`, `allowsCommunityServices`, `allowsPeerNetwork`, `runUserInitiatedNetwork`, native sync
- [ ] 2.3 Unit tests for the policy and host classification

## 3. Gates outside NSURLSession

- [ ] 3.1 P2P mesh start/stop follows the mode (`app/_layout.tsx`)
- [ ] 3.2 Connectivity reports offline in `offline` mode
- [ ] 3.3 TomTom access, MapKit search, Apple reverse geocoding, rating WebViews, Mapillary layer: `full` only
- [ ] 3.4 Auto region download and GeoNames download: not in `offline`
- [ ] 3.5 Region and camera-pack downloads run inside `runUserInitiatedNetwork`

## 4. UI and verification

- [ ] 4.1 Settings row with the three modes and a one-line explanation of each
- [ ] 4.2 Device run: each mode, observe `[NetworkGate]` logs / blocked count

# App Store Connect — App Privacy answers

Reference answers for the App Store Connect **App Privacy** questionnaire. These
must match `ios/PolarisMaps/PrivacyInfo.xcprivacy` and the published policy at
https://parallaxmaps.voidnode.zip/privacy/ (source: `parallaxmaps/privacy/`).

## Data collection

**Do you or your third-party partners collect data from this app?** Yes.

## Tracking

**Do you use data for tracking?** No.

- No data is linked with third-party data for targeted advertising or shared with
  data brokers.
- `NSPrivacyTracking = false`; no `NSPrivacyTrackingDomains`.
- No advertising or analytics SDKs are present.

## Data types

Declare the following under **Data Linked to You** / **Data Not Linked to You**:

| Apple data type                     | Collected | Linked to you | Used for tracking | Purposes          |
| ----------------------------------- | --------- | ------------- | ----------------- | ----------------- |
| Location → Precise Location         | Yes       | **No**        | No                | App Functionality |
| Photos or Videos → Photos or Videos | Yes       | **Yes**       | No                | App Functionality |
| User Content → Other User Content   | Yes       | **Yes**       | No                | App Functionality |
| Identifiers → User ID               | Yes       | **Yes**       | No                | App Functionality |
| Diagnostics → Crash Data            | Yes       | **No**        | No                | App Functionality |

Notes:

- **Precise Location — not linked.** Traffic probes are signed with throwaway
  keys (memory only, new every 2.5 km or 10 minutes and at each trip), drop the
  first 800 m of every trip and the 800 m around the destination and stops
  (held back 800 m without a destination), round timestamps to 30 s, and carry
  no account or device identifier. The app joins the traffic mesh only while
  driving on mobile data; the Parallax relay node sees the IP of phones that
  connect to it and keeps only anonymous incident reports, for 2 h. TomTom (off by default) receives the viewed area and route
  only when the user turns it on.
- **Photos or Videos — linked.** Street-level imagery is on by default after
  onboarding and can be turned off in Settings → Privacy. Review photos are
  uploaded only when Review Photo Sharing is enabled. Uploads are attributed to
  the signed-in account when applicable.
- **Other User Content — linked.** Place reviews (public Mangrove Reviews), OpenStreetMap
  edits, and incident reports.
- **Crash Data — not linked.** Sentry, only when `EXPO_PUBLIC_SENTRY_DSN` is
  set: no default PII, no screenshots or view hierarchy, no performance
  tracing; coordinates, e-mails and URL queries are scrubbed, and user, device
  name and request data are dropped (`crashReporting.ts`). The Sentry SDK ships
  its own privacy manifest, merged into the app's.
- **User ID — linked.** OpenStreetMap username, only when the user signs in to
  edit the map (Bluesky sign-in was removed). Reviews are signed with an on-device key and carry no
  account identifier; the key is stable per install, so reviews by the same
  install are linked to each other.

### Possibly required (reviewer judgement)

- **Search History.** Search queries are sent to geocoding providers
  (Photon / Nominatim) when the region is not downloaded, with a position
  rounded to ~1 km; they are not retained by us or linked to an identity. If you prefer to be conservative, declare
  **Search History → Not Linked → App Functionality**.

## Data not collected

All other categories — Contacts, Health & Fitness, Financial Info, Browsing
History, Usage Data, other Diagnostics (performance, other diagnostic data),
Purchases, etc. — are **not collected**.

## Manual follow-ups

- Publish `parallaxmaps/` at https://parallaxmaps.voidnode.zip so `/privacy/`,
  `/terms/`, `/support/`, `/mapillary-callback/` and
  `/.well-known/apple-app-site-association` (served as `application/json`, no
  redirect) resolve, then set the App Store Connect **Privacy Policy URL** to
  https://parallaxmaps.voidnode.zip/privacy/.

## ADDED Requirements

### Requirement: User-selected network mode

The system SHALL offer three network modes — `full` (default), `open` and `offline` —
persisted across launches and applied before the first network request of a launch.

#### Scenario: Default

- **WHEN** the user has never chosen a mode
- **THEN** the mode is `full` and every service behaves as before

### Requirement: No commercial APIs in open mode

In `open` and `offline` modes the system MUST NOT contact a commercial or keyed API
(TomTom, Google, Mapillary/Meta, Apple MapKit and geocoding, Yelp, TripAdvisor,
keyed transit APIs).

#### Scenario: Traffic overlay in open mode

- **WHEN** the mode is `open`
- **THEN** no TomTom tile or flow request is made and the congestion overlay is hidden
- **AND** the P2P traffic mesh keeps running

### Requirement: No network in offline mode

In `offline` mode the system MUST NOT open any network connection other than
loopback, except while a download started by the user is running.

#### Scenario: Map in offline mode

- **WHEN** the mode is `offline` and a downloaded region covers the viewport
- **THEN** the basemap renders from the region pack over loopback

#### Scenario: User-started region download

- **WHEN** the mode is `offline` and the user starts a region download
- **THEN** the download runs, with commercial APIs still blocked
- **AND** blocking resumes when it ends

### Requirement: Observable blocking

The system SHALL count and log every request it blocks, with the host and the mode.

#### Scenario: Blocked request

- **WHEN** a request is blocked
- **THEN** `[NetworkGate] blocked <host> (<mode>)` is logged and the blocked counter grows

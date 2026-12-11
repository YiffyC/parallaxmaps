import { overpassFetch } from '../overpassClient';
import { logDiagnostic } from '../diagnostics/diagnosticsLog';
import { useSettingsStore } from '../../stores/settingsStore';
import { useNavigationStore } from '../../stores/navigationStore';
import { parseSpeedCameras } from './controlZones';
import { buildNearbyZoneLines, buildNearbyZoneQuery, parseZoneRoadWays } from './nearbyZones';

/** Radius of each fetch around the user. */
export const NEARBY_ZONE_RADIUS_METERS = 4_000;
/** Fetch again once the user is this far from the last fetch centre. */
export const NEARBY_ZONE_REFETCH_METERS = 2_500;
/** Wait after a failed fetch before trying again. */
export const NEARBY_ZONE_RETRY_MS = 60_000;
const QUERY_TIMEOUT_MS = 70_000;

type Fetch = (query: string) => Promise<unknown>;
type Lines = Array<Array<[number, number]>>;

/**
 * Speed-check zones around the user, shown with or without a trip on the phone
 * map and CarPlay. Fed by location updates (phone map puck, CarPlay idle
 * watch); one request at a time, refreshed as the user moves away. Gated by
 * the "Speed check zones" setting.
 */
export class NearbyZoneSession {
  private center: [number, number] | null = null;
  private inFlight = false;
  private retryAt = 0;
  private lines: Lines = [];
  private readonly listeners = new Set<() => void>();
  requests = 0;

  constructor(
    private readonly fetchZones: Fetch = (query) =>
      overpassFetch({ query, timeoutMs: QUERY_TIMEOUT_MS }),
    private readonly now: () => number = Date.now,
    private readonly enabled: () => boolean = () =>
      useSettingsStore.getState().speedCheckZonesEnabled,
    /**
     * No new fetch during a trip: the trip's own zone session covers the route,
     * and Overpass serves one request at a time app-wide, so this query only
     * delayed the trip's speed-limit and zone queries. Zones already drawn stay.
     */
    private readonly paused: () => boolean = () => useNavigationStore.getState().isNavigating,
  ) {}

  update(lat: number, lng: number): void {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    if (!this.enabled()) {
      if (this.lines.length > 0) this.publish([]);
      this.center = null;
      return;
    }
    const far =
      !this.center || distanceMeters(this.center, [lng, lat]) > NEARBY_ZONE_REFETCH_METERS;
    if (!far || this.inFlight || this.now() < this.retryAt || this.paused()) return;
    this.inFlight = true;
    this.requests += 1;
    const at: [number, number] = [lng, lat];
    void this.fetchZones(buildNearbyZoneQuery(lat, lng, NEARBY_ZONE_RADIUS_METERS))
      .then((payload) => {
        const cameras = parseSpeedCameras(payload);
        const lines = buildNearbyZoneLines(cameras, parseZoneRoadWays(payload));
        this.center = at;
        console.log(`[SpeedZones] nearby: ${cameras.length} cameras, ${lines.length} zones`);
        this.publish(lines);
      })
      .catch((error: unknown) => {
        this.retryAt = this.now() + NEARBY_ZONE_RETRY_MS;
        logDiagnostic('speedCameras', 'warn', 'nearby fetch failed', { error: String(error) });
      })
      .finally(() => {
        this.inFlight = false;
      });
  }

  getLines(): Lines {
    return this.lines;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private publish(lines: Lines): void {
    this.lines = lines;
    for (const listener of this.listeners) listener();
  }
}

function distanceMeters(a: [number, number], b: [number, number]): number {
  const kx = 111_320 * Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180));
  return Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 111_320);
}

/** The app-wide session (phone map and CarPlay share one area). */
export const nearbyZoneSession = new NearbyZoneSession();

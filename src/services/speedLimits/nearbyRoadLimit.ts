import { overpassFetch } from '../overpassClient';
import { logDiagnostic } from '../diagnostics/diagnosticsLog';
import {
  buildNearbyRoadLimitQuery,
  parseRoadLimitWays,
  roadLimitNear,
  type RoadLimitWay,
} from './osmRoadLimits';

/** Radius of each fetch around the car. */
export const NEARBY_RADIUS_METERS = 2_000;
/** Fetch again once the car is this far from the last fetch centre. */
export const REFETCH_DISTANCE_METERS = 1_200;
/** Wait after a failed fetch before trying again. */
export const NEARBY_RETRY_MS = 60_000;
const QUERY_TIMEOUT_MS = 70_000;

type Fetch = (query: string) => Promise<unknown>;

/**
 * OSM posted limit of the road under the car while driving without a trip
 * (the trip has `roadLimitSession`). Ways within NEARBY_RADIUS_METERS are
 * fetched around the car and refreshed as it moves away; one request at a
 * time. Feeds CarPlay's speed badge so it can turn red with no route.
 */
export class NearbyRoadLimit {
  private ways: RoadLimitWay[] = [];
  private center: [number, number] | null = null;
  private inFlight = false;
  private retryAt = 0;
  requests = 0;

  constructor(
    private readonly fetchWays: Fetch = (query) =>
      overpassFetch({ query, timeoutMs: QUERY_TIMEOUT_MS }),
    private readonly now: () => number = Date.now,
  ) {}

  /** Limit (km/h) at the car now, or null; tops up the area in the background. */
  update(lat: number, lng: number, headingDeg: number | null): number | null {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const far = !this.center || distanceMeters(this.center, [lng, lat]) > REFETCH_DISTANCE_METERS;
    if (far && !this.inFlight && this.now() >= this.retryAt) {
      this.inFlight = true;
      this.requests += 1;
      const at: [number, number] = [lng, lat];
      void this.fetchWays(buildNearbyRoadLimitQuery(lat, lng, NEARBY_RADIUS_METERS))
        .then((payload) => {
          this.ways = parseRoadLimitWays(payload);
          this.center = at;
          console.log(`[SpeedLimits] nearby: ${this.ways.length} ways around the car`);
        })
        .catch((error: unknown) => {
          this.retryAt = this.now() + NEARBY_RETRY_MS;
          logDiagnostic('speedLimits', 'warn', 'nearby fetch failed', { error: String(error) });
        })
        .finally(() => {
          this.inFlight = false;
        });
    }
    return roadLimitNear(this.ways, [lng, lat], headingDeg);
  }

  reset(): void {
    this.ways = [];
    this.center = null;
    this.retryAt = 0;
  }
}

function distanceMeters(a: [number, number], b: [number, number]): number {
  const kx = 111_320 * Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180));
  return Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 111_320);
}

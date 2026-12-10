import { overpassFetch } from '../overpassClient';
import { fetchTraceEdges, type TraceEdge } from './valhallaRoadLimits';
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

/** Trail vertices closer than this to the previous one are dropped. */
export const TRAIL_SPACING_METERS = 20;
/** Vertices kept in the trail (≈ 160 m of road at the spacing above). */
export const TRAIL_MAX_POINTS = 8;
/** Trace again once the car is this far from the last traced position. */
export const RETRACE_DISTANCE_METERS = 60;
/** Never trace more often than this. */
export const MIN_TRACE_INTERVAL_MS = 3_000;
/** A traced limit is trusted this far from where it was traced. */
export const TRACE_VALID_METERS = 250;

type Fetch = (query: string) => Promise<unknown>;
type Trace = (trail: Array<[number, number]>) => Promise<TraceEdge[]>;

/**
 * OSM posted limit of the road under the car while driving without a trip
 * (the trip has `roadLimitSession`). Feeds the phone's speed sign and
 * CarPlay's badge so they turn red with no route.
 *
 * First source: the car's last ~160 m of GPS trail map-matched by Valhalla
 * `trace_attributes` (FOSSGIS); the last matched edge is the road under the
 * car. Answers in under half a second, where the Overpass area query took
 * 20–70 s or never came back (all three public mirrors failed on 2026-12-09).
 * Fallback: OSM ways within NEARBY_RADIUS_METERS from Overpass, refreshed as
 * the car moves away, only fetched while the trace gives no limit.
 */
export class NearbyRoadLimit {
  private ways: RoadLimitWay[] = [];
  private center: [number, number] | null = null;
  private inFlight = false;
  private retryAt = 0;
  private trail: Array<[number, number]> = [];
  private traced: { at: [number, number]; kmh: number | null } | null = null;
  private traceInFlight = false;
  private lastTraceMs = -Infinity;
  /** The last trace failed or found no limit: Overpass may fill in. */
  private traceMissed = false;
  requests = 0;
  traces = 0;

  constructor(
    private readonly fetchWays: Fetch = (query) =>
      overpassFetch({ query, timeoutMs: QUERY_TIMEOUT_MS }),
    private readonly now: () => number = Date.now,
    private readonly traceTrail: Trace = (trail) =>
      fetchTraceEdges({ coords: trail, startMeters: 0, lengthMeters: 0 }),
  ) {}

  /** Limit (km/h) at the car now, or null; tops up the area in the background. */
  update(lat: number, lng: number, headingDeg: number | null): number | null {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const here: [number, number] = [lng, lat];
    this.extendTrail(here);
    this.maybeTrace(here);

    const traced =
      this.traced && distanceMeters(this.traced.at, here) <= TRACE_VALID_METERS
        ? this.traced.kmh
        : null;
    if (traced !== null) return traced;

    // Overpass only while the trace has no answer here.
    const far = !this.center || distanceMeters(this.center, [lng, lat]) > REFETCH_DISTANCE_METERS;
    if (far && this.traceMissed && !this.inFlight && this.now() >= this.retryAt) {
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
    this.trail = [];
    this.traced = null;
    this.lastTraceMs = -Infinity;
    this.traceMissed = false;
  }

  private extendTrail(here: [number, number]): void {
    const last = this.trail[this.trail.length - 1];
    if (last && distanceMeters(last, here) < TRAIL_SPACING_METERS) return;
    // A jump (tunnel exit, app resumed elsewhere) is a new trail.
    if (last && distanceMeters(last, here) > 500) this.trail = [];
    this.trail.push(here);
    if (this.trail.length > TRAIL_MAX_POINTS) this.trail.shift();
  }

  private maybeTrace(here: [number, number]): void {
    if (this.traceInFlight || this.trail.length < 2) return;
    if (this.now() - this.lastTraceMs < MIN_TRACE_INTERVAL_MS) return;
    if (this.traced && distanceMeters(this.traced.at, here) < RETRACE_DISTANCE_METERS) return;
    this.traceInFlight = true;
    this.lastTraceMs = this.now();
    this.traces += 1;
    const trail = [...this.trail];
    void this.traceTrail(trail)
      .then((edges) => {
        const kmh = edges[edges.length - 1]?.speedLimitKmh ?? null;
        this.traced = { at: here, kmh };
        this.traceMissed = kmh === null;
      })
      .catch((error: unknown) => {
        // Kept quiet past the first: the Overpass fallback takes over.
        if (this.traced !== null || this.traces === 1) {
          logDiagnostic('speedLimits', 'warn', 'nearby trace failed', { error: String(error) });
        }
        this.traced = null;
        this.traceMissed = true;
      })
      .finally(() => {
        this.traceInFlight = false;
      });
  }
}

function distanceMeters(a: [number, number], b: [number, number]): number {
  const kx = 111_320 * Math.cos(((a[1] + b[1]) / 2) * (Math.PI / 180));
  return Math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 111_320);
}

/**
 * The one instance shared by the phone map and CarPlay, so driving with both
 * on screen traces the road once, not twice.
 */
export const sharedNearbyRoadLimit = new NearbyRoadLimit();

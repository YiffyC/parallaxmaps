import { haversineMetersLngLat } from '../../utils/routeSnap';
import { overpassFetch } from '../overpassClient';
import { logDiagnostic } from '../diagnostics/diagnosticsLog';
import { parseSpeedCameras, type SpeedCamera } from './controlZones';
import {
  camerasNearSamples,
  loadOfflineCameraPacks,
  packCovers,
  type OfflineCameraPack,
} from './offlineCameraStore';
import { useSettingsStore } from '../../stores/settingsStore';

/**
 * Fetch OSM speed cameras (`highway=speed_camera`) along a route corridor
 * through the shared Overpass client, which already serialises, throttles and
 * cools down per mirror.
 */

/** Spacing of the sample points that describe the corridor to Overpass. */
export const SAMPLE_SPACING_METERS = 500;
/**
 * Search radius around the sampled polyline. Wider than the on-route filter
 * because a 500 m chord can cut a curve; `buildControlZones` then keeps only
 * cameras within 40 m of the real geometry.
 */
export const CORRIDOR_RADIUS_METERS = 250;
/** Sample points per Overpass query (~150 km of route). */
export const MAX_POINTS_PER_QUERY = 300;
/** Upper bound on queries for one route, protecting the volunteer mirrors. */
export const MAX_QUERIES_PER_ROUTE = 8;
/** A sample this close to an already-queried one is considered covered. */
export const COVERED_RADIUS_METERS = 400;

const QUERY_TIMEOUT_MS = 30_000;

/**
 * Points every {@link SAMPLE_SPACING_METERS} along the route, always including
 * the first and last vertex. Coordinates are [lng, lat].
 */
export function sampleRoute(
  coords: ReadonlyArray<[number, number]>,
  spacingMeters: number = SAMPLE_SPACING_METERS,
): Array<[number, number]> {
  if (coords.length === 0) return [];
  const samples: Array<[number, number]> = [coords[0]];
  let sinceLast = 0;
  for (let i = 1; i < coords.length; i++) {
    const [lng0, lat0] = coords[i - 1];
    const [lng1, lat1] = coords[i];
    sinceLast += haversineMetersLngLat(lng0, lat0, lng1, lat1);
    if (sinceLast >= spacingMeters) {
      samples.push(coords[i]);
      sinceLast = 0;
    }
  }
  const last = coords[coords.length - 1];
  if (samples[samples.length - 1] !== last) samples.push(last);
  return samples;
}

/** Overpass QL for the cameras within the radius of a sampled polyline. */
export function buildSpeedCameraQuery(
  samples: ReadonlyArray<[number, number]>,
  radiusMeters: number = CORRIDOR_RADIUS_METERS,
): string {
  const polyline = samples.map(([lng, lat]) => `${lat.toFixed(5)},${lng.toFixed(5)}`).join(',');
  return `[out:json][timeout:25];node["highway"="speed_camera"](around:${radiusMeters},${polyline});out body;`;
}

/** Split samples into overlapping query chunks so no gap opens between them. */
export function chunkSamples(
  samples: ReadonlyArray<[number, number]>,
  maxPoints: number = MAX_POINTS_PER_QUERY,
): Array<Array<[number, number]>> {
  const chunks: Array<Array<[number, number]>> = [];
  for (let start = 0; start < samples.length; start += maxPoints - 1) {
    const chunk = samples.slice(start, start + maxPoints);
    if (chunk.length >= 2 || chunks.length === 0) chunks.push(chunk);
    if (start + maxPoints >= samples.length) break;
  }
  return chunks;
}

export type OverpassQueryFn = (query: string) => Promise<unknown>;

const defaultQuery: OverpassQueryFn = (query) =>
  overpassFetch({ query, timeoutMs: QUERY_TIMEOUT_MS });

/** Stored region packs to answer from before asking Overpass. */
export type OfflineCameraSource = () => Promise<readonly OfflineCameraPack[]>;

const noOfflinePacks: OfflineCameraSource = () => Promise.resolve([]);

/** The user's stored packs, only while "store offline" is on. */
const settingsGatedPacks: OfflineCameraSource = () =>
  useSettingsStore.getState().speedCameraOfflineEnabled
    ? loadOfflineCameraPacks()
    : Promise.resolve([]);

/**
 * Per-trip camera store. `camerasFor(route)` queries only the stretches of the
 * route not covered by an earlier query, so a reroute through the same area
 * costs no request. Failures are logged and leave the stretch uncovered for a
 * later retry; this never throws.
 */
export class SpeedCameraCorridorCache {
  private readonly cameras = new Map<string, SpeedCamera>();
  private readonly queriedSamples: Array<[number, number]> = [];
  private requestCount = 0;
  private offlineCount = 0;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly query: OverpassQueryFn = defaultQuery,
    private readonly offline: OfflineCameraSource = noOfflinePacks,
  ) {}

  /** Number of Overpass requests sent so far (dev observability). */
  get requests(): number {
    return this.requestCount;
  }

  /** Corridor samples answered from stored region packs (dev observability). */
  get offlineSamples(): number {
    return this.offlineCount;
  }

  /**
   * Calls run one after another: a trip started while the preview's request
   * is still in flight waits for it and then finds the corridor covered,
   * instead of racing it (and losing to the mirror cooldown).
   */
  camerasFor(routeCoords: ReadonlyArray<[number, number]>): Promise<SpeedCamera[]> {
    const run = this.chain.then(() => this.fetchFor(routeCoords));
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** True when every stretch of the route has been queried successfully. */
  coversRoute(routeCoords: ReadonlyArray<[number, number]>): boolean {
    return this.uncoveredRuns(sampleRoute(routeCoords)).length === 0;
  }

  private async fetchFor(routeCoords: ReadonlyArray<[number, number]>): Promise<SpeedCamera[]> {
    const samples = sampleRoute(routeCoords);
    await this.answerFromOfflinePacks(samples);
    const uncovered = this.uncoveredRuns(samples);
    const chunks = uncovered.flatMap((run) => chunkSamples(run)).slice(0, MAX_QUERIES_PER_ROUTE);

    for (const chunk of chunks) {
      this.requestCount++;
      try {
        const found = parseSpeedCameras(await this.query(buildSpeedCameraQuery(chunk)));
        for (const camera of found) this.cameras.set(camera.id, camera);
        this.queriedSamples.push(...chunk);
        logDiagnostic('speedCameras', 'info', 'corridor fetched', {
          samples: chunk.length,
          cameras: found.length,
        });
      } catch (error) {
        logDiagnostic('speedCameras', 'warn', 'corridor fetch failed', {
          samples: chunk.length,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return [...this.cameras.values()];
  }

  /**
   * Stretches inside a stored region pack are answered from it, with no
   * request, and count as covered like a successful query.
   */
  private async answerFromOfflinePacks(samples: ReadonlyArray<[number, number]>): Promise<void> {
    let packs: readonly OfflineCameraPack[];
    try {
      packs = await this.offline();
    } catch {
      return;
    }
    if (packs.length === 0) return;
    const inPacks = samples.filter(
      (sample) => !this.isCovered(sample) && packs.some((pack) => packCovers(pack, sample)),
    );
    if (inPacks.length === 0) return;
    for (const camera of camerasNearSamples(packs, inPacks, CORRIDOR_RADIUS_METERS)) {
      this.cameras.set(camera.id, camera);
    }
    this.queriedSamples.push(...inPacks);
    this.offlineCount += inPacks.length;
  }

  /** Corridor samples queried so far (memory bound for the shared cache). */
  get coveredSamples(): number {
    return this.queriedSamples.length;
  }

  reset(): void {
    this.cameras.clear();
    this.queriedSamples.length = 0;
    this.requestCount = 0;
    this.offlineCount = 0;
  }

  /** Consecutive runs of samples that no earlier query covered. */
  private uncoveredRuns(samples: ReadonlyArray<[number, number]>): Array<Array<[number, number]>> {
    const runs: Array<Array<[number, number]>> = [];
    let current: Array<[number, number]> = [];
    for (const sample of samples) {
      if (this.isCovered(sample)) {
        if (current.length > 0) runs.push(current);
        current = [];
      } else {
        current.push(sample);
      }
    }
    if (current.length > 0) runs.push(current);
    return runs;
  }

  private isCovered([lng, lat]: [number, number]): boolean {
    return this.queriedSamples.some(
      ([qLng, qLat]) => haversineMetersLngLat(lng, lat, qLng, qLat) <= COVERED_RADIUS_METERS,
    );
  }
}

/**
 * Above this many queried samples (~2 500 km of corridor) the shared cache
 * starts afresh, bounding memory and the coverage scan.
 */
export const SHARED_CACHE_MAX_SAMPLES = 5000;

let shared: SpeedCameraCorridorCache | null = null;

/**
 * One cache for the session, shared by the route preview and the active trip:
 * the cameras fetched while previewing are already there when the trip
 * starts, so pressing Go costs no request.
 */
export function sharedSpeedCameraCache(): SpeedCameraCorridorCache {
  if (!shared || shared.coveredSamples > SHARED_CACHE_MAX_SAMPLES) {
    shared = new SpeedCameraCorridorCache(defaultQuery, settingsGatedPacks);
  }
  return shared;
}

/** Test hook: drop the shared cache. */
export function __resetSharedSpeedCameraCache(): void {
  shared = null;
}

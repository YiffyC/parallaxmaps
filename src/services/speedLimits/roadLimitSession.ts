import { useNavigationStore } from '../../stores/navigationStore';
import { useNavigationTrackingStore } from '../../stores/navigationTrackingStore';
import { getRouteCoords } from '../navigation/trackingService';
import { projectRouteDistance } from '../traffic/congestionAhead';
import { overpassFetch } from '../overpassClient';
import { logDiagnostic } from '../diagnostics/diagnosticsLog';
import { navigationModeCapabilities, navigationModeForCosting } from '../../utils/navigationMode';
import { chunkSamples, sampleRoute } from '../speedCameras/cameraFetcher';
import {
  QUERY_SAMPLE_SPACING_METERS,
  buildRoadLimitProfile,
  buildRoadLimitQuery,
  parseRoadLimitWays,
  roadLimitAt,
  type RoadLimitProfile,
  type RoadLimitWay,
} from './osmRoadLimits';
import { __resetRoadLimitStatus, setRoadLimitMph } from './roadLimitStatus';
import { ensureOfflineRoutingForPoints } from '../routing/offlineRouting';
import { speedLimitsAlong } from '../../native/valhalla';
import type { CostingModel } from '../../models/route';
import {
  applyTraceEdges,
  edgesFromDevice,
  emptyProfile,
  fetchTraceEdges,
  splitRouteForTrace,
  throughPoints,
  type TraceChunk,
  type TraceEdge,
} from './valhallaRoadLimits';

/** At most this many Overpass requests per route (~30 km of corridor each). */
export const MAX_QUERIES_PER_ROUTE = 12;
const QUERY_TIMEOUT_MS = 70_000;
/**
 * Wait this long after a new route before asking Overpass, so the speed-camera
 * corridor (same serialized client) is queued first: Overpass can take a
 * minute to answer, and the zones matter more than the limit. Counted on
 * fixes, not a timer, since timers do not fire on a locked phone.
 */
export const FETCH_DELAY_MS = 2_000;
/** Delay before retrying a route whose limits could not be fetched. */
export const RETRY_FAILED_MS = 60_000;

/**
 * Posted limits of the active driving trip from OSM (via Valhalla, else Overpass), outside React so they
 * also work for a trip started from CarPlay. On each new route (the tracking
 * service swaps the coords array) the corridor's tagged ways are fetched once
 * and turned into a profile; on each fix the limit at the car's route distance
 * is published to `roadLimitStatus`.
 */

let active = false;
let profile: RoadLimitProfile | null = null;
let profileRoute: ReadonlyArray<[number, number]> | null = null;
let retryAt: number | null = null;
let routeSeenAt = 0;
let fetched = false;
let unsubscribeTracking: (() => void) | null = null;
let unsubscribeNav: (() => void) | null = null;
let requests = 0;
/** Corridor chunks of the current route not fetched yet (null: not planned). */
let pendingChunks: Array<Array<[number, number]>> | null = null;
/** Tagged ways fetched so far for the current route. */
let routeWays: RoadLimitWay[] = [];

type Fetch = (query: string) => Promise<unknown>;
let fetchWays: Fetch = (query) => overpassFetch({ query, timeoutMs: QUERY_TIMEOUT_MS });
type TraceFetch = (chunk: TraceChunk) => Promise<TraceEdge[]>;
let fetchTrace: TraceFetch = (chunk) => fetchTraceEdges(chunk);
/** On-device limits along the route, or null when no offline graph covers it. */
type DeviceFetch = (
  route: ReadonlyArray<[number, number]>,
  costing: CostingModel,
) => Promise<TraceEdge[] | null>;
const fetchFromGraph: DeviceFetch = async (route, costing) => {
  const ends = [route[0], route[route.length - 1]].map(([lng, lat]) => ({ lat, lng }));
  if (!(await ensureOfflineRoutingForPoints(ends))) return null;
  return edgesFromDevice(await speedLimitsAlong(throughPoints(route), costing));
};
let fetchDevice: DeviceFetch = fetchFromGraph;
/** Where the current profile came from, for the log line. */
let source: 'device' | 'valhalla' | 'overpass' = 'device';

/**
 * First choice: the downloaded region's routing graph, on the phone — nothing
 * about the trip leaves the device. Resolves false when no graph covers the
 * route or the engine cannot follow it, so the caller asks the network.
 */
async function loadFromDevice(route: ReadonlyArray<[number, number]>): Promise<boolean> {
  const costing = useNavigationStore.getState().costing ?? 'auto';
  let edges: TraceEdge[] | null;
  try {
    edges = await fetchDevice(route, costing);
  } catch (error) {
    logDiagnostic('speedLimits', 'warn', 'on-device limits failed', { error: String(error) });
    return false;
  }
  if (!edges || edges.length === 0) return false;
  if (!active || profileRoute !== route) return true;
  const [chunk] = splitRouteForTrace(route, Number.POSITIVE_INFINITY);
  const next = emptyProfile(chunk.lengthMeters);
  applyTraceEdges(next, chunk, edges);
  profile = next;
  evaluate();
  return true;
}

/**
 * Primary source: Valhalla `trace_attributes` on the FOSSGIS servers, about a
 * second for a whole trip. Resolves false (profile untouched) when any chunk
 * fails, so the caller falls back to the Overpass corridor.
 */
async function loadFromValhalla(route: ReadonlyArray<[number, number]>): Promise<boolean> {
  const chunks = splitRouteForTrace(route);
  const total = chunks.reduce((sum, c) => sum + c.lengthMeters, 0);
  const next = emptyProfile(total);
  for (const chunk of chunks) {
    if (!active || profileRoute !== route) return true;
    requests += 1;
    try {
      applyTraceEdges(next, chunk, await fetchTrace(chunk));
    } catch (error) {
      logDiagnostic('speedLimits', 'warn', 'valhalla trace failed', { error: String(error) });
      return false;
    }
    if (!active || profileRoute !== route) return true;
    // The road under the car is in the first chunk: show it right away.
    profile = next;
    evaluate();
  }
  return true;
}

/** The phone first, then the FOSSGIS Valhalla, then the Overpass corridor. */
async function loadLimits(route: ReadonlyArray<[number, number]>): Promise<number> {
  if (pendingChunks === null && (await loadFromDevice(route))) {
    source = 'device';
    return 0;
  }
  if (!active || profileRoute !== route) return 0;
  if (pendingChunks === null && (await loadFromValhalla(route))) {
    source = 'valhalla';
    return 0;
  }
  if (!active || profileRoute !== route) return 0;
  source = 'overpass';
  return loadProgressively(route);
}

/**
 * Fetches the route's corridor chunk by chunk, in route order, publishing the
 * profile after each one: the road under the car (the start of the route) gets
 * its limit from the first answer instead of after all twelve. A chunk that
 * fails is kept for the retry, and the chunks that did answer stay on screen —
 * one slow query no longer threw the whole route's limits away.
 *
 * Resolves with the number of chunks still missing.
 */
async function loadProgressively(route: ReadonlyArray<[number, number]>): Promise<number> {
  if (pendingChunks === null) {
    pendingChunks = chunkSamples(sampleRoute(route, QUERY_SAMPLE_SPACING_METERS)).slice(
      0,
      MAX_QUERIES_PER_ROUTE,
    );
  }
  const missing: Array<Array<[number, number]>> = [];
  for (const chunk of pendingChunks) {
    if (!active || profileRoute !== route) return 0;
    requests += 1;
    try {
      const ways = parseRoadLimitWays(await fetchWays(buildRoadLimitQuery(chunk)));
      if (!active || profileRoute !== route) return 0;
      routeWays.push(...ways);
      profile = buildRoadLimitProfile(route, routeWays);
      evaluate();
    } catch (error) {
      missing.push(chunk);
      logDiagnostic('speedLimits', 'warn', 'osm chunk failed', { error: String(error) });
    }
  }
  pendingChunks = missing;
  return missing.length;
}

function evaluate(): void {
  if (!active) return;
  const navPosition = useNavigationTrackingStore.getState().navPosition;
  const route = getRouteCoords();
  if (!navPosition || route.length < 2) return;

  if (profileRoute !== route) {
    profileRoute = route;
    profile = null;
    retryAt = null;
    fetched = false;
    pendingChunks = null;
    routeWays = [];
    routeSeenAt = Date.now();
  }
  const firstDue = !fetched && Date.now() - routeSeenAt >= FETCH_DELAY_MS;
  const retryDue = fetched && retryAt !== null && Date.now() >= retryAt;
  if (firstDue || retryDue) {
    fetched = true;
    retryAt = null;
    const started = Date.now();
    void loadLimits(route)
      .then((missing) => {
        if (!active || profileRoute !== route) return;
        const current = profile;
        let known = 0;
        if (current) for (const value of current) if (!Number.isNaN(value)) known += 1;
        const coverage = current?.length ? Math.round((known * 100) / current.length) : 0;
        console.log(
          `[SpeedLimits] ${source} limits: ${coverage}% of route known, ${requests} requests, ${missing} chunks missing, ${Date.now() - started} ms`,
        );
        logDiagnostic('speedLimits', missing ? 'warn' : 'info', 'osm profile', {
          source,
          coverage,
          requests,
          missing,
        });
        if (missing > 0) retryAt = Date.now() + RETRY_FAILED_MS;
      })
      .catch((error: unknown) => {
        if (!active || profileRoute !== route) return;
        retryAt = Date.now() + RETRY_FAILED_MS;
        logDiagnostic('speedLimits', 'warn', 'osm profile failed', { error: String(error) });
      });
  }

  if (!profile) {
    setRoadLimitMph(null);
    return;
  }
  const kmh = roadLimitAt(profile, projectRouteDistance(route, navPosition));
  setRoadLimitMph(kmh === null ? null : kmh / 1.609344);
}

function start(): void {
  active = true;
  profile = null;
  profileRoute = null;
  retryAt = null;
  unsubscribeTracking = useNavigationTrackingStore.subscribe((state, prev) => {
    if (state.navPosition !== prev.navPosition) evaluate();
  });
  evaluate();
}

function stop(): void {
  active = false;
  pendingChunks = null;
  routeWays = [];
  unsubscribeTracking?.();
  unsubscribeTracking = null;
  profile = null;
  profileRoute = null;
  setRoadLimitMph(null);
}

function sync(): void {
  const nav = useNavigationStore.getState();
  const driving =
    nav.isNavigating &&
    navigationModeCapabilities(navigationModeForCosting(nav.costing)).speedLimit;
  if (driving && !active) start();
  else if (!driving && active) stop();
}

/** Run during every driving trip. Booted from the bundle; idempotent. */
export function initRoadLimitSession(): void {
  if (unsubscribeNav) return;
  unsubscribeNav = useNavigationStore.subscribe(sync);
  sync();
}

/** Tests only. */
export function __resetRoadLimitSession(
  fetch?: Fetch,
  trace?: TraceFetch,
  device?: DeviceFetch,
): void {
  unsubscribeNav?.();
  unsubscribeNav = null;
  if (active) stop();
  requests = 0;
  fetchWays = fetch ?? ((query) => overpassFetch({ query, timeoutMs: QUERY_TIMEOUT_MS }));
  // A test that injects network sources only runs without an offline graph.
  fetchDevice = device ?? (fetch || trace ? async () => null : fetchFromGraph);
  // A test that only injects Overpass exercises the Overpass fallback.
  fetchTrace =
    trace ??
    (fetch
      ? () => Promise.reject(new Error('valhalla not injected'))
      : (chunk) => fetchTraceEdges(chunk));
  __resetRoadLimitStatus();
}

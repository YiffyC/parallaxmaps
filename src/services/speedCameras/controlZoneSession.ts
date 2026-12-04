import { useNavigationStore } from '../../stores/navigationStore';
import { useNavigationTrackingStore } from '../../stores/navigationTrackingStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { useTrafficStore } from '../../stores/trafficStore';
import { getRouteCoords } from '../navigation/trackingService';
import { projectRouteDistance } from '../traffic/congestionAhead';
import { logDiagnostic } from '../diagnostics/diagnosticsLog';
import { speakInstruction } from '../tts';
import { navigationModeCapabilities, navigationModeForCosting } from '../../utils/navigationMode';
import { sharedSpeedCameraCache, type SpeedCameraCorridorCache } from './cameraFetcher';
import {
  buildControlZones,
  controlZoneLines,
  controlZoneStatus,
  type ControlZone,
} from './controlZones';
import { controlZoneText, spokenSpeedLimit } from './controlZoneText';
import { __resetControlZoneStatus, setControlZoneStatus } from './controlZoneStatus';

export {
  controlZoneLimitMph,
  getControlZoneStatus,
  subscribeControlZoneStatus,
} from './controlZoneStatus';

/** Delay before re-querying a stretch whose camera fetch failed. */
export const RETRY_UNCOVERED_MS = 30_000;

/**
 * Speed-check zones of the active trip, run outside React so they work when
 * no phone screen is mounted (a trip started from CarPlay, a locked phone).
 *
 * The session runs while at least one holder wants it and the "Speed check
 * zones" setting is on. Holders: the navigation screen (`useSpeedControlZones`)
 * and the headless boot (`initControlZoneSession`), which holds it during any
 * driving trip. On each fix it rebuilds zones when the tracking service swaps
 * the route array, publishes the zones ahead to `trafficStore.controlZoneLines`
 * (phone ribbon and CarPlay violet), speaks the approach / enter / exit prompts
 * once per zone and publishes the status for the banner.
 */

const holders = new Set<symbol>();

let active = false;
let cache: SpeedCameraCorridorCache | null = null;
let zones: ControlZone[] = [];
let zonesRoute: ReadonlyArray<[number, number]> | null = null;
let publishedCount = -1;
let announced = new Set<number>();
let entered = new Set<number>();
let wasInside = false;
let retryAt: number | null = null;
let unsubscribeTracking: (() => void) | null = null;
let unsubscribeSettings: (() => void) | null = null;

function start(): void {
  active = true;
  cache = sharedSpeedCameraCache();
  zones = [];
  zonesRoute = null;
  publishedCount = -1;
  announced = new Set();
  entered = new Set();
  wasInside = false;
  retryAt = null;
  unsubscribeTracking = useNavigationTrackingStore.subscribe((state, prev) => {
    if (state.navPosition !== prev.navPosition) evaluate();
  });
  evaluate();
}

function stop(): void {
  active = false;
  unsubscribeTracking?.();
  unsubscribeTracking = null;
  cache = null;
  zones = [];
  zonesRoute = null;
  useTrafficStore.getState().setControlZoneLines([]);
  setControlZoneStatus(null);
}

function reconcile(): void {
  const want = holders.size > 0 && useSettingsStore.getState().speedCheckZonesEnabled;
  if (want && !active) start();
  else if (!want && active) stop();
}

function evaluate(): void {
  const navPosition = useNavigationTrackingStore.getState().navPosition;
  if (!active || !cache || !navPosition) return;
  const route = getRouteCoords();
  if (route.length < 2) return;
  const currentMeters = projectRouteDistance(route, navPosition);

  // The tracking service swaps the array on reroute, so identity marks a new
  // route. A stretch whose fetch failed is retried on a later fix.
  const newRoute = zonesRoute !== route;
  const retryDue = !newRoute && retryAt !== null && Date.now() >= retryAt;
  if (newRoute || retryDue) {
    zonesRoute = route;
    retryAt = null;
    if (newRoute) {
      zones = [];
      publishedCount = -1;
      useTrafficStore.getState().setControlZoneLines([]);
    }
    const requestCache = cache;
    void requestCache.camerasFor(route).then((cameras) => {
      if (cache !== requestCache || zonesRoute !== route) return;
      if (!requestCache.coversRoute(route)) retryAt = Date.now() + RETRY_UNCOVERED_MS;
      zones = buildControlZones(route, cameras);
      publishedCount = -1;
      logDiagnostic('speedCameras', 'info', 'zones built', {
        cameras: cameras.length,
        zones: zones.length,
        requests: requestCache.requests,
        offlineSamples: requestCache.offlineSamples,
      });
      console.log(
        `[SpeedZones] ${cameras.length} cameras in corridor, ${zones.length} zones on route, ${requestCache.requests} requests, ${requestCache.offlineSamples} offline samples`,
      );
      // Show them without waiting for the next fix.
      evaluate();
    });
  }

  // Republish the ribbon only when a zone has been driven past (or on a new
  // route), not on every fix.
  const ahead = zones.filter((zone) => zone.endMeters > currentMeters).length;
  if (ahead !== publishedCount && zones.length > 0) {
    publishedCount = ahead;
    useTrafficStore.getState().setControlZoneLines(controlZoneLines(route, zones, currentMeters));
  }

  const next = controlZoneStatus(zones, currentMeters);
  setControlZoneStatus(next);

  if (next?.state === 'approaching' && !announced.has(next.zone.startMeters)) {
    announced.add(next.zone.startMeters);
    speakInstruction(controlZoneText().spokenApproach);
    console.log(`[SpeedZones] approaching zone, ${Math.round(next.distanceToStartMeters)} m`);
  }

  // Entering: once per zone, with the enforced limit when OSM knows it.
  if (next?.state === 'inside' && !entered.has(next.zone.startMeters)) {
    entered.add(next.zone.startMeters);
    const text = controlZoneText();
    const limit = spokenSpeedLimit(
      next.zone.maxspeedKmh,
      useSettingsStore.getState().useMetric,
      text,
    );
    speakInstruction(text.spokenEnter(limit));
    console.log(`[SpeedZones] entering zone, limit ${next.zone.maxspeedKmh ?? 'unknown'} km/h`);
  }

  // Leaving: the vehicle was inside a zone and no longer is. Ignored while the
  // zones are being rebuilt (empty), so a reroute does not fake an exit.
  const inside = next?.state === 'inside';
  if (wasInside && !inside && zones.length > 0) {
    speakInstruction(controlZoneText().spokenExit);
    console.log('[SpeedZones] leaving zone');
  }
  wasInside = inside;
}

/** Ask for the session to run; returns the release function. */
export function holdControlZoneSession(): () => void {
  const token = Symbol('control-zone-holder');
  holders.add(token);
  if (!unsubscribeSettings) {
    unsubscribeSettings = useSettingsStore.subscribe((state, prev) => {
      if (state.speedCheckZonesEnabled !== prev.speedCheckZonesEnabled) reconcile();
    });
  }
  reconcile();
  return () => {
    holders.delete(token);
    reconcile();
  };
}

let headlessRelease: (() => void) | null = null;
let headlessUnsubscribe: (() => void) | null = null;

function syncHeadlessHold(): void {
  const nav = useNavigationStore.getState();
  const driving =
    nav.isNavigating &&
    navigationModeCapabilities(navigationModeForCosting(nav.costing)).speedLimit;
  if (driving && !headlessRelease) headlessRelease = holdControlZoneSession();
  else if (!driving && headlessRelease) {
    headlessRelease();
    headlessRelease = null;
  }
}

/**
 * Hold the session during every driving trip, with or without a phone
 * screen. Booted from the bundle (`bootNavigation`). Idempotent.
 */
export function initControlZoneSession(): void {
  if (headlessUnsubscribe) return;
  headlessUnsubscribe = useNavigationStore.subscribe(syncHeadlessHold);
  syncHeadlessHold();
}

/** Tests only: drop every holder and listener. */
export function __resetControlZoneSession(): void {
  headlessUnsubscribe?.();
  headlessUnsubscribe = null;
  headlessRelease = null;
  holders.clear();
  if (active) stop();
  unsubscribeSettings?.();
  unsubscribeSettings = null;
  __resetControlZoneStatus();
}

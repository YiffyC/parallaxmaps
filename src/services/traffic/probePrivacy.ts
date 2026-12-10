/**
 * Keeps trip endpoints out of published traffic probes.
 *
 * The start and the end of a drive are where a person lives, works or visits;
 * a probe stream that begins and ends there gives them away whatever key signs
 * it. So:
 *
 * - probes within `bufferMeters` of where the trip started are dropped;
 * - every other probe is held until the car has driven `bufferMeters` past it,
 *   and only then released — so whatever is still held when the trip ends (the
 *   last stretch before the destination) is never published;
 * - a trip ends when no probe arrives for `idleResetMs` (parked, or app in the
 *   background): held probes are dropped, and the next probe starts a new trip.
 *
 * Probe timestamps are coarsened to `timestampStepS` so a released probe cannot
 * be lined up to the second with other observations of the same car.
 */

export const TRIP_BUFFER_METERS = 800;
export const TRIP_IDLE_RESET_MS = 5 * 60_000;
export const PROBE_TIMESTAMP_STEP_S = 30;

interface Held<T> {
  item: T;
  /** Odometer (m since trip start) when the probe was taken. */
  odometer: number;
}

const DEG = Math.PI / 180;

function meters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const kx = 111_320 * Math.cos(((aLat + bLat) / 2) * DEG);
  return Math.hypot((bLng - aLng) * kx, (bLat - aLat) * 111_320);
}

/** Floors a unix time (s) to the step, so probes share coarse time slots. */
export function coarsenTimestamp(unixSeconds: number, stepS = PROBE_TIMESTAMP_STEP_S): number {
  return Math.floor(unixSeconds / stepS) * stepS;
}

export interface TripBufferStats {
  trips: number;
  released: number;
  droppedNearStart: number;
  droppedAtEnd: number;
}

export class TripEndpointBuffer<T> {
  /** Running totals, for diagnostics: shows the buffer working on a real drive. */
  readonly stats: TripBufferStats = { trips: 0, released: 0, droppedNearStart: 0, droppedAtEnd: 0 };
  private origin: { lat: number; lng: number } | null = null;
  private last: { lat: number; lng: number; at: number } | null = null;
  private odometer = 0;
  private held: Held<T>[] = [];

  constructor(
    private readonly bufferMeters: number = TRIP_BUFFER_METERS,
    private readonly idleResetMs: number = TRIP_IDLE_RESET_MS,
    /** Called when a new trip starts (e.g. to rotate probe ids and keys). */
    private readonly onTripStart?: () => void,
    /** Called when a trip ends, with how many held probes were dropped. */
    private readonly onTripEnd?: (droppedAtEnd: number) => void,
  ) {}

  /** Adds a probe taken at (lat, lng); returns the probes now safe to publish. */
  push(item: T, lat: number, lng: number, now: number = Date.now()): T[] {
    if (this.last && now - this.last.at > this.idleResetMs) this.reset();
    if (!this.origin) {
      this.origin = { lat, lng };
      this.stats.trips += 1;
      this.onTripStart?.();
    } else if (this.last) {
      this.odometer += meters(this.last.lat, this.last.lng, lat, lng);
    }
    this.last = { lat, lng, at: now };

    if (meters(this.origin.lat, this.origin.lng, lat, lng) >= this.bufferMeters) {
      this.held.push({ item, odometer: this.odometer });
    } else {
      this.stats.droppedNearStart += 1;
    }
    const released: T[] = [];
    while (this.held.length && this.odometer - this.held[0].odometer >= this.bufferMeters) {
      released.push(this.held.shift()!.item);
    }
    this.stats.released += released.length;
    return released;
  }

  /** Ends the trip: held probes (the approach to the destination) are dropped. */
  reset(): void {
    if (this.origin) {
      this.stats.droppedAtEnd += this.held.length;
      this.onTripEnd?.(this.held.length);
    }
    this.origin = null;
    this.last = null;
    this.odometer = 0;
    this.held = [];
  }

  /** Tests/diagnostics. */
  get heldCount(): number {
    return this.held.length;
  }
}

/** Distance after which the probe id is due for renewal. */
export const PROBE_ID_ROTATION_METERS = 2_500;
/** Time after which the probe id is due for renewal, however slow the car. */
export const PROBE_ID_ROTATION_MS = 10 * 60_000;

/**
 * Decides when to renew the probe id (and the ephemeral traffic key).
 *
 * A key that lasts a whole commute keeps its middle recognisable day after
 * day, so it is renewed every PROBE_ID_ROTATION_METERS or PROBE_ID_ROTATION_MS.
 * The renewal waits for the next segment boundary: switching mid-segment would
 * count one car as two voters on that segment.
 */
export class ProbeIdRotation {
  private odometer = 0;
  private startedAt: number;
  private last: { lat: number; lng: number; segmentId: string } | null = null;

  constructor(
    now: number,
    private readonly rotateMeters = PROBE_ID_ROTATION_METERS,
    private readonly rotateMs = PROBE_ID_ROTATION_MS,
  ) {
    this.startedAt = now;
  }

  /** Start over (new trip: the caller has just renewed the id). */
  reset(now: number): void {
    this.odometer = 0;
    this.startedAt = now;
    this.last = null;
  }

  /** Record a fix; true when the id must be renewed before this probe. */
  update(segmentId: string, lat: number, lng: number, now: number): boolean {
    const previous = this.last;
    if (previous) this.odometer += meters(previous.lat, previous.lng, lat, lng);
    this.last = { lat, lng, segmentId };
    const due = this.odometer >= this.rotateMeters || now - this.startedAt >= this.rotateMs;
    if (!due || !previous || previous.segmentId === segmentId) return false;
    this.odometer = 0;
    this.startedAt = now;
    return true;
  }
}

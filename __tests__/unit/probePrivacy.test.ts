import {
  ProbeIdRotation,
  TripEndpointBuffer,
  coarsenTimestamp,
} from '../../src/services/traffic/probePrivacy';

// Along the equator, 0.001° of longitude ≈ 111 m.
const STEP = 0.001;

/** Drives `count` probes east, one per 5 s, returning everything released. */
function drive(buffer: TripEndpointBuffer<number>, from: number, count: number, t0 = 0) {
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    out.push(...buffer.push(from + i, 0, (from + i) * STEP, t0 + i * 5000));
  }
  return out;
}

describe('TripEndpointBuffer', () => {
  it('drops the first 800 m and holds the rest until the car is 800 m past it', () => {
    const buffer = new TripEndpointBuffer<number>(800, 300_000);
    // 30 probes ≈ 3.2 km. Probes 0–7 (< 800 m from the start) never leave;
    // probe 8 is released once the car reaches probe 16 (≥ 800 m further).
    const released = drive(buffer, 0, 30);
    expect(released[0]).toBe(8);
    expect(released.every((p) => p >= 8)).toBe(true);
    // The last ~800 m are still held.
    expect(released[released.length - 1]).toBeLessThanOrEqual(29 - 7);
    expect(buffer.heldCount).toBeGreaterThan(0);
  });

  it('in guided navigation, hides the destination and holds probes only 300 m', () => {
    const buffer = new TripEndpointBuffer<number>(800, 300_000);
    // Destination at probe 40 (~4.4 km east of the start).
    buffer.setEndpoints([{ lat: 0, lng: 40 * STEP }]);
    const released = drive(buffer, 0, 50);
    expect(released[0]).toBe(8);
    // Nothing within 800 m of the destination (probes 33–47) is ever held.
    expect(released.some((p) => p > 32 && p < 48)).toBe(false);
    expect(buffer.stats.droppedNearDestination).toBe(15);
  });

  it('releases a guided probe after 300 m of driving, not 800 m', () => {
    const buffer = new TripEndpointBuffer<number>(800, 300_000);
    buffer.setEndpoints([{ lat: 0, lng: 100 * STEP }]);
    const released = drive(buffer, 0, 12);
    expect(released).toEqual([8]);
  });

  it('never publishes the approach to the destination', () => {
    const buffer = new TripEndpointBuffer<number>(800, 300_000);
    const released = drive(buffer, 0, 30);
    buffer.reset();
    expect(buffer.heldCount).toBe(0);
    expect(released).not.toContain(29);
    expect(released).not.toContain(25);
  });

  it('a long pause ends the trip: held probes are dropped and a new trip starts', () => {
    const onTripStart = jest.fn();
    const buffer = new TripEndpointBuffer<number>(800, 300_000, onTripStart);
    drive(buffer, 0, 20);
    expect(onTripStart).toHaveBeenCalledTimes(1);
    // 10 minutes later, from where the car stopped: a new trip, whose first
    // 800 m are dropped too, so nothing near the stop is published.
    const released = drive(buffer, 19, 8, 20 * 5000 + 600_000);
    expect(onTripStart).toHaveBeenCalledTimes(2);
    expect(released).toEqual([]);
  });

  it('drops probes that come back near the start mid-trip', () => {
    const buffer = new TripEndpointBuffer<number>(800, 300_000);
    const out: number[] = [];
    let t = 0;
    // Out 1.5 km and back to the start, then on.
    const path = [...Array(14).keys(), ...[...Array(14).keys()].reverse(), ...Array(14).keys()];
    for (const [i, x] of path.entries()) out.push(...buffer.push(i, 0, x * STEP, (t += 5000)));
    // Every released probe was taken at least 800 m from the start.
    for (const id of out) expect(path[id]).toBeGreaterThanOrEqual(8);
  });
});

describe('coarsenTimestamp', () => {
  it('floors to 30 s slots', () => {
    expect(coarsenTimestamp(1_700_000_029)).toBe(1_700_000_010);
    expect(coarsenTimestamp(1_700_000_010)).toBe(1_700_000_010);
    expect(coarsenTimestamp(0)).toBe(0);
  });
});

describe('ProbeIdRotation', () => {
  // ~111 m per 0.001° of latitude.
  const step = (rot: ProbeIdRotation, seg: string, lat: number, t: number) =>
    rot.update(seg, lat, 2.35, t);

  it('waits for a segment boundary once the distance is due', () => {
    const rot = new ProbeIdRotation(0, 2_500, 600_000);
    let lat = 48.8;
    for (let i = 0; i < 30; i++) {
      lat += 0.001;
      expect(step(rot, 'seg-a', lat, i * 5_000)).toBe(false);
    }
    // 3.3 km driven inside one segment: due, but no boundary yet.
    expect(step(rot, 'seg-b', lat + 0.001, 155_000)).toBe(true);
    // Fresh id: the next boundary right after is not due.
    expect(step(rot, 'seg-c', lat + 0.002, 160_000)).toBe(false);
  });

  it('renews after the time limit even in a jam', () => {
    const rot = new ProbeIdRotation(0, 2_500, 600_000);
    expect(step(rot, 'seg-a', 48.8, 0)).toBe(false);
    expect(step(rot, 'seg-a', 48.8001, 599_000)).toBe(false);
    expect(step(rot, 'seg-b', 48.8002, 601_000)).toBe(true);
  });

  it('starts over on reset', () => {
    const rot = new ProbeIdRotation(0, 2_500, 600_000);
    step(rot, 'seg-a', 48.8, 0);
    step(rot, 'seg-a', 48.83, 1_000);
    rot.reset(2_000);
    expect(step(rot, 'seg-b', 48.86, 3_000)).toBe(false);
  });
});

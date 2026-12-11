import {
  buildControlZones,
  cameraPositionFraction,
  controlZoneLines,
  controlZoneStatus,
  sliceRoute,
  parseMaxspeedKmh,
  parseSpeedCameras,
  zoneLengthMeters,
  ZONE_LENGTH_MOTORWAY_METERS,
  ZONE_LENGTH_RURAL_METERS,
  ZONE_LENGTH_URBAN_METERS,
  type SpeedCamera,
} from '../../src/services/speedCameras/controlZones';
import { projectRouteDistance } from '../../src/services/traffic/congestionAhead';

// Straight ~33 km route heading east along the equator. 0.01° lng ≈ 1113 m.
const ROUTE: [number, number][] = Array.from({ length: 31 }, (_, i) => [i * 0.01, 0]);

function camera(lng: number, overrides: Partial<SpeedCamera> = {}): SpeedCamera {
  return { id: `node/${lng}`, lat: 0, lng, maxspeedKmh: 90, ...overrides };
}

describe('zoneLengthMeters', () => {
  it('maps motorway, rural and urban limits to their zone lengths', () => {
    expect(zoneLengthMeters(130)).toBe(ZONE_LENGTH_MOTORWAY_METERS);
    expect(zoneLengthMeters(80)).toBe(ZONE_LENGTH_RURAL_METERS);
    expect(zoneLengthMeters(30)).toBe(ZONE_LENGTH_URBAN_METERS);
  });

  it('treats an unknown limit as rural', () => {
    expect(zoneLengthMeters(null)).toBe(ZONE_LENGTH_RURAL_METERS);
  });

  it('puts the boundaries 110 and 50 on the motorway and urban sides', () => {
    expect(zoneLengthMeters(110)).toBe(ZONE_LENGTH_MOTORWAY_METERS);
    expect(zoneLengthMeters(109)).toBe(ZONE_LENGTH_RURAL_METERS);
    expect(zoneLengthMeters(50)).toBe(ZONE_LENGTH_URBAN_METERS);
    expect(zoneLengthMeters(51)).toBe(ZONE_LENGTH_RURAL_METERS);
  });
});

describe('parseMaxspeedKmh', () => {
  it('parses bare, km/h and mph values', () => {
    expect(parseMaxspeedKmh('90')).toBe(90);
    expect(parseMaxspeedKmh('110 km/h')).toBe(110);
    expect(parseMaxspeedKmh('55 mph')).toBeCloseTo(88.5, 1);
  });

  it('returns null for symbolic, empty or non-positive values', () => {
    expect(parseMaxspeedKmh('FR:urban')).toBeNull();
    expect(parseMaxspeedKmh(undefined)).toBeNull();
    expect(parseMaxspeedKmh('')).toBeNull();
    expect(parseMaxspeedKmh('0')).toBeNull();
  });
});

describe('parseSpeedCameras', () => {
  it('reads Overpass nodes with their maxspeed', () => {
    const cameras = parseSpeedCameras({
      elements: [{ type: 'node', id: 42, lat: 48.8, lon: 2.3, tags: { maxspeed: '50' } }],
    });
    expect(cameras).toEqual([{ id: 'node/42', lat: 48.8, lng: 2.3, maxspeedKmh: 50 }]);
  });

  it('skips malformed elements and tolerates a malformed payload', () => {
    expect(
      parseSpeedCameras({
        elements: [{ type: 'way', id: 1 }, { type: 'node', id: 2, lat: 'x', lon: 1 }, null],
      }),
    ).toEqual([]);
    expect(parseSpeedCameras(null)).toEqual([]);
    expect(parseSpeedCameras({ elements: 'nope' })).toEqual([]);
  });
});

describe('cameraPositionFraction', () => {
  it('is stable for an id and stays within [0.1, 0.9]', () => {
    expect(cameraPositionFraction('node/1')).toBe(cameraPositionFraction('node/1'));
    for (let i = 0; i < 500; i++) {
      const fraction = cameraPositionFraction(`node/${i}`);
      expect(fraction).toBeGreaterThanOrEqual(0.1);
      expect(fraction).toBeLessThanOrEqual(0.9);
    }
  });

  it('differs between ids', () => {
    expect(cameraPositionFraction('node/1')).not.toBe(cameraPositionFraction('node/2'));
  });
});

describe('buildControlZones', () => {
  it('builds one zone containing the camera, not centred on it', () => {
    const cam = camera(0.1);
    const [zone] = buildControlZones(ROUTE, [cam]);
    const cameraMeters = projectRouteDistance(ROUTE, [cam.lng, cam.lat]);

    expect(zone.endMeters - zone.startMeters).toBeCloseTo(ZONE_LENGTH_RURAL_METERS, 0);
    expect(zone.startMeters).toBeLessThan(cameraMeters);
    expect(zone.endMeters).toBeGreaterThan(cameraMeters);
    const offset = (cameraMeters - zone.startMeters) / ZONE_LENGTH_RURAL_METERS;
    expect(offset).toBeCloseTo(cameraPositionFraction(cam.id), 3);
  });

  it('drops cameras more than 40 m off the route', () => {
    // 0.0005° lat ≈ 55 m north of the route.
    expect(buildControlZones(ROUTE, [camera(0.1, { lat: 0.0005 })])).toEqual([]);
    // 0.0002° lat ≈ 22 m: same road, kept.
    expect(buildControlZones(ROUTE, [camera(0.1, { lat: 0.0002 })])).toHaveLength(1);
  });

  it('merges overlapping zones and keeps distant ones apart, in route order', () => {
    const zones = buildControlZones(ROUTE, [
      camera(0.25),
      camera(0.1),
      camera(0.105, { id: 'node/near' }),
    ]);
    expect(zones).toHaveLength(2);
    expect(zones[0].endMeters).toBeLessThan(zones[1].startMeters);
    expect(zones[0].endMeters - zones[0].startMeters).toBeGreaterThan(ZONE_LENGTH_RURAL_METERS);
  });

  it('clamps a zone to the route ends', () => {
    const [zone] = buildControlZones(ROUTE, [camera(0, { maxspeedKmh: 130 })]);
    expect(zone.startMeters).toBe(0);
    expect(zone.endMeters).toBeLessThan(ZONE_LENGTH_MOTORWAY_METERS);
  });

  it('returns nothing for a degenerate route or no cameras', () => {
    expect(buildControlZones([[0, 0]], [camera(0)])).toEqual([]);
    expect(buildControlZones(ROUTE, [])).toEqual([]);
  });
});

describe('controlZoneStatus', () => {
  const zones = [
    { startMeters: 5_000, endMeters: 7_000 },
    { startMeters: 20_000, endMeters: 24_000 },
  ];

  it('reports the distance to an approaching zone', () => {
    expect(controlZoneStatus(zones, 4_200)).toEqual({
      state: 'approaching',
      zone: zones[0],
      distanceToStartMeters: 800,
    });
  });

  it('reports the remaining distance inside a zone', () => {
    expect(controlZoneStatus(zones, 6_500)).toEqual({
      state: 'inside',
      zone: zones[0],
      remainingMeters: 500,
    });
  });

  it('is null far from a zone and after the last one', () => {
    expect(controlZoneStatus(zones, 1_000)).toBeNull();
    expect(controlZoneStatus(zones, 10_000)).toBeNull();
    expect(controlZoneStatus(zones, 30_000)).toBeNull();
    expect(controlZoneStatus([], 0)).toBeNull();
  });

  it('counts the zone edges as inside and the approach edge as approaching', () => {
    expect(controlZoneStatus(zones, 5_000)?.state).toBe('inside');
    expect(controlZoneStatus(zones, 7_000)?.state).toBe('inside');
    expect(controlZoneStatus(zones, 4_000)?.state).toBe('approaching');
    expect(controlZoneStatus(zones, 3_999)).toBeNull();
  });
});

describe('sliceRoute', () => {
  const total = projectRouteDistance(ROUTE, [0.3, 0]);

  it('returns the stretch between two distances with interpolated ends', () => {
    const line = sliceRoute(ROUTE, 1_500, 3_500);
    expect(projectRouteDistance(ROUTE, line[0])).toBeCloseTo(1_500, 0);
    expect(projectRouteDistance(ROUTE, line[line.length - 1])).toBeCloseTo(3_500, 0);
    // Inner vertices are the route's own (0.02 and 0.03).
    expect(line.slice(1, -1)).toEqual([
      [0.02, 0],
      [0.03, 0],
    ]);
  });

  it('works within a single segment and at the route ends', () => {
    expect(sliceRoute(ROUTE, 100, 200)).toHaveLength(2);
    const whole = sliceRoute(ROUTE, 0, total);
    expect(whole[0]).toEqual([0, 0]);
    expect(whole[whole.length - 1][0]).toBeCloseTo(0.3, 6);
  });

  it('returns nothing for an empty interval or a degenerate route', () => {
    expect(sliceRoute(ROUTE, 2_000, 2_000)).toEqual([]);
    expect(sliceRoute(ROUTE, 3_000, 1_000)).toEqual([]);
    expect(sliceRoute([[0, 0]], 0, 100)).toEqual([]);
  });
});

describe('controlZoneLines', () => {
  const zones = [
    { startMeters: 2_000, endMeters: 4_000 },
    { startMeters: 10_000, endMeters: 12_000 },
  ];

  it('draws every zone not yet driven past', () => {
    expect(controlZoneLines(ROUTE, zones, 0)).toHaveLength(2);
    expect(controlZoneLines(ROUTE, zones, 3_000)).toHaveLength(2);
  });

  it('drops zones behind the vehicle', () => {
    expect(controlZoneLines(ROUTE, zones, 5_000)).toHaveLength(1);
    expect(controlZoneLines(ROUTE, zones, 12_500)).toEqual([]);
  });
});

describe('zone speed limit', () => {
  // Straight route east along the equator, ~22 km.
  const route: [number, number][] = Array.from({ length: 201 }, (_, i) => [i * 0.001, 0]);

  it('keeps the lowest limit of merged cameras', () => {
    const zones = buildControlZones(route, [
      { id: 'node/1', lat: 0, lng: 0.1, maxspeedKmh: 90 },
      { id: 'node/2', lat: 0, lng: 0.1005, maxspeedKmh: 70 },
    ]);
    expect(zones).toHaveLength(1);
    expect(zones[0].maxspeedKmh).toBe(70);
  });

  it('is null when no camera of the zone is tagged, and ignores untagged ones', () => {
    expect(
      buildControlZones(route, [{ id: 'node/1', lat: 0, lng: 0.1, maxspeedKmh: null }])[0]
        .maxspeedKmh,
    ).toBeNull();
    const zones = buildControlZones(route, [
      { id: 'node/1', lat: 0, lng: 0.1, maxspeedKmh: null },
      { id: 'node/2', lat: 0, lng: 0.1005, maxspeedKmh: 80 },
    ]);
    expect(zones[0].maxspeedKmh).toBe(80);
  });
});

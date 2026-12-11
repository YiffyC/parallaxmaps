import {
  buildCarPlayTrafficRanges,
  CONTROL_ZONE_COLOR,
  controlZoneIndexIntervals,
  overlayControlZones,
  trafficRangesSignature,
} from '../../src/services/carplay/carPlayTrafficRanges';
import { DEFAULT_ROUTE_COLOR } from '../../src/services/traffic/routeTrafficService';
import { encodePolyline } from '../../src/utils/polyline';
import type { NormalizedTrafficSegment } from '../../src/models/traffic';

function segment(ratio: number): NormalizedTrafficSegment {
  return {
    id: `seg-${ratio}`,
    coordinates: [
      [-73.98, 40.75],
      [-73.97, 40.76],
    ],
    currentSpeedMph: 30 * ratio,
    freeFlowSpeedMph: 30,
    congestionRatio: ratio,
    confidence: 0.9,
    source: 'tomtom',
    timestamp: Date.now(),
  };
}

const geometry = encodePolyline([
  [-73.98, 40.75],
  [-73.975, 40.755],
  [-73.97, 40.76],
]);

describe('buildCarPlayTrafficRanges', () => {
  it('returns null with no segments or a degenerate route', () => {
    expect(buildCarPlayTrafficRanges(geometry, [])).toBeNull();
    expect(buildCarPlayTrafficRanges('', [segment(0.1)])).toBeNull();
  });

  it('returns null when the whole route is free-flow blue', () => {
    // 0.9 → congestionColor blue (the default) → single default run → null,
    // so free-flow traffic never costs a bridge call.
    expect(buildCarPlayTrafficRanges(geometry, [segment(0.9)])).toBeNull();
  });

  it('maps a congested run to shape indices', () => {
    expect(buildCarPlayTrafficRanges(geometry, [segment(0.1)])).toEqual([
      { color: '#D50000', from: 0, to: 2 },
    ]);
  });

  it('builds stable signatures', () => {
    expect(trafficRangesSignature(null)).toBe('');
    expect(trafficRangesSignature([{ color: '#D50000', from: 0, to: 2 }])).toBe('#D50000:0-2');
  });
});

describe('control zones on the CarPlay route', () => {
  const coords: [number, number][] = Array.from({ length: 11 }, (_, i) => [i * 0.01, 0]);

  it('snaps zone polylines to route vertex intervals', () => {
    expect(
      controlZoneIndexIntervals(coords, [
        [
          [0.0302, 0],
          [0.05, 0],
          [0.0598, 0],
        ],
      ]),
    ).toEqual([[3, 6]]);
  });

  it('paints a zone violet over plain blue when there is no traffic', () => {
    expect(overlayControlZones(null, [[3, 6]], coords.length)).toEqual([
      { color: DEFAULT_ROUTE_COLOR, from: 0, to: 3 },
      { color: CONTROL_ZONE_COLOR, from: 3, to: 6 },
      { color: DEFAULT_ROUTE_COLOR, from: 6, to: 10 },
    ]);
  });

  it('cuts the traffic ranges so the result stays a partition', () => {
    const traffic = [
      { color: '#34C759', from: 0, to: 4 },
      { color: '#FF9500', from: 4, to: 10 },
    ];
    expect(overlayControlZones(traffic, [[3, 6]], coords.length)).toEqual([
      { color: '#34C759', from: 0, to: 3 },
      { color: CONTROL_ZONE_COLOR, from: 3, to: 6 },
      { color: '#FF9500', from: 6, to: 10 },
    ]);
  });

  it('returns the ranges unchanged without zones', () => {
    const traffic = [{ color: '#34C759', from: 0, to: 10 }];
    expect(overlayControlZones(traffic, [], coords.length)).toBe(traffic);
    expect(overlayControlZones(null, [], coords.length)).toBeNull();
  });
});

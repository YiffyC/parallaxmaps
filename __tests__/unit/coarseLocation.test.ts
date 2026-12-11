import { coarseCoordinate, coarseLocation } from '../../src/utils/coarseLocation';

describe('coarseLocation', () => {
  it('rounds to a ~1 km grid', () => {
    expect(coarseLocation(46.98964, 3.15903)).toEqual({ lat: 46.99, lng: 3.16 });
    expect(coarseLocation(-33.86785, 151.20732)).toEqual({ lat: -33.87, lng: 151.21 });
  });

  it('keeps non-finite input as is and honours other precisions', () => {
    expect(Number.isNaN(coarseCoordinate(Number.NaN))).toBe(true);
    expect(coarseCoordinate(46.98964, 1)).toBe(47);
    expect(coarseCoordinate(0)).toBe(0);
  });
});

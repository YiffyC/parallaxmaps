import { navigationCameraPadding } from '../../src/utils/navigationCamera';

const puckFraction = (p: { paddingTop: number; paddingBottom: number }, h: number) =>
  (p.paddingTop + (h - p.paddingBottom)) / 2 / h;

describe('navigationCameraPadding', () => {
  it('pins the puck at 66 % of the screen without a sheet', () => {
    expect(puckFraction(navigationCameraPadding(1000), 1000)).toBeCloseTo(0.66, 2);
  });

  it('keeps the puck above a CarPlay companion sheet covering 52 %', () => {
    const puck = puckFraction(navigationCameraPadding(1000, 0.52), 1000);
    expect(puck).toBeCloseTo(0.36, 2);
    expect(puck).toBeLessThan(0.48);
  });

  it('clamps out-of-range and non-finite covers', () => {
    expect(navigationCameraPadding(1000, Number.NaN)).toEqual(navigationCameraPadding(1000));
    expect(navigationCameraPadding(1000, 2).paddingBottom).toBe(800);
  });
});

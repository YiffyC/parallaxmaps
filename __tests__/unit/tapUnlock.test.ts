import {
  DEV_MODE_TAPS,
  DEV_MODE_TAP_WINDOW_MS,
  TapUnlock,
  formatAppVersion,
} from '../../src/services/devMode/tapUnlock';

describe('TapUnlock', () => {
  it('unlocks on the seventh quick tap', () => {
    const unlock = new TapUnlock();
    let result = { remaining: DEV_MODE_TAPS, unlocked: false };
    for (let i = 0; i < DEV_MODE_TAPS; i++) result = unlock.tap(1000 + i * 300);
    expect(result).toEqual({ remaining: 0, unlocked: true });
  });

  it('counts down the taps left', () => {
    const unlock = new TapUnlock();
    expect(unlock.tap(0)).toEqual({ remaining: 6, unlocked: false });
    expect(unlock.tap(200)).toEqual({ remaining: 5, unlocked: false });
  });

  it('starts over after a slow tap', () => {
    const unlock = new TapUnlock();
    for (let i = 0; i < 5; i++) unlock.tap(i * 100);
    expect(unlock.tap(400 + DEV_MODE_TAP_WINDOW_MS + 1)).toEqual({ remaining: 6, unlocked: false });
  });

  it('needs seven new taps after unlocking', () => {
    const unlock = new TapUnlock();
    for (let i = 0; i < DEV_MODE_TAPS; i++) unlock.tap(i * 100);
    expect(unlock.tap(800)).toEqual({ remaining: 6, unlocked: false });
  });
});

describe('formatAppVersion', () => {
  it('shows the build number when there is one', () => {
    expect(formatAppVersion('1.0.0', '510')).toBe('1.0.0 (510)');
  });

  it('falls back to the version, or a dash', () => {
    expect(formatAppVersion('1.0.0', null)).toBe('1.0.0');
    expect(formatAppVersion(undefined, ' ')).toBe('—');
  });
});

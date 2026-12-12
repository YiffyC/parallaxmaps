jest.mock('@sentry/react-native', () => ({
  init: jest.fn(),
  captureException: jest.fn(),
  reactNativeErrorHandlersIntegration: jest.fn(() => ({ name: 'ReactNativeErrorHandlers' })),
}));

import * as Sentry from '@sentry/react-native';
import type { ErrorEvent } from '@sentry/react-native';
import {
  isCrashReportingEnabled,
  reportError,
  sendTestError,
  scrubBreadcrumb,
  scrubEvent,
  scrubText,
} from '../../src/services/diagnostics/crashReporting';

describe('scrubText', () => {
  it('removes coordinate pairs, e-mails and URL queries', () => {
    expect(scrubText('route from 48.85661, 2.35222 failed')).toBe('route from [coords] failed');
    expect(scrubText('mail a.b@example.fr')).toBe('mail [email]');
    expect(scrubText('GET https://photon.komoot.io/api?q=rue+de+la+paix&lat=48.8')).toBe(
      'GET https://photon.komoot.io/api?[scrubbed]',
    );
  });

  it('keeps ordinary text and plain numbers', () => {
    expect(scrubText('TypeError: undefined is not a function (line 12)')).toBe(
      'TypeError: undefined is not a function (line 12)',
    );
    expect(scrubText('')).toBe('');
  });
});

describe('scrubEvent', () => {
  it('drops identity fields and scrubs messages', () => {
    const event = {
      type: undefined,
      user: { ip_address: '1.2.3.4' },
      server_name: 'iPhone de Jean',
      request: { url: 'x' },
      extra: { lat: 1 },
      contexts: { device: { name: 'iPhone de Jean', model: 'iPhone14,5' } },
      message: 'at 45.123, 4.567',
      exception: { values: [{ value: 'fix 45.1234 4.5678' }] },
      breadcrumbs: [{ category: 'fetch', data: { url: 'u' } }, { message: 'at 1.23,4.56' }],
    } as unknown as ErrorEvent;
    const out = scrubEvent(event);
    expect(out.user).toBeUndefined();
    expect(out.server_name).toBeUndefined();
    expect(out.request).toBeUndefined();
    expect(out.extra).toBeUndefined();
    expect(out.contexts?.device).toEqual({ model: 'iPhone14,5' });
    expect(out.message).toBe('at [coords]');
    expect(out.exception?.values?.[0].value).toBe('fix [coords]');
    expect(out.breadcrumbs).toEqual([{ message: 'at [coords]' }]);
  });
});

describe('scrubBreadcrumb', () => {
  it('drops network breadcrumbs and data payloads', () => {
    expect(scrubBreadcrumb({ category: 'xhr' })).toBeNull();
    expect(scrubBreadcrumb({ category: 'console', message: 'hi', data: { a: 1 } })).toEqual({
      category: 'console',
      message: 'hi',
    });
  });
});

describe('reportError', () => {
  it('does nothing before init (no DSN)', () => {
    reportError(new Error('x'), true);
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });
});

describe('sendTestError', () => {
  it('does nothing when reporting is off (no DSN in the build)', () => {
    expect(isCrashReportingEnabled()).toBe(false);
    expect(sendTestError(1)).toBeNull();
  });

  it('rejects an unhandled promise with a searchable message once started', () => {
    jest.isolateModules(() => {
      process.env.EXPO_PUBLIC_SENTRY_DSN = 'https://key@o1.ingest.sentry.io/1';
      const mod = jest.requireActual('../../src/services/diagnostics/crashReporting');
      expect(mod.initCrashReporting()).toBe(true);
      expect(mod.isCrashReportingEnabled()).toBe(true);

      jest.useFakeTimers();
      const rejected: unknown[] = [];
      const realReject = Promise.reject.bind(Promise);
      const spy = jest.spyOn(Promise, 'reject').mockImplementation((reason?: unknown) => {
        rejected.push(reason);
        return realReject(reason).catch(() => undefined) as Promise<never>;
      });
      try {
        expect(mod.sendTestError(1730000000)).toBe('Sentry test error 1730000000');
        jest.runAllTimers();
        expect((rejected[0] as Error).message).toBe('Sentry test error 1730000000');
      } finally {
        spy.mockRestore();
        jest.useRealTimers();
        delete process.env.EXPO_PUBLIC_SENTRY_DSN;
      }
    });
  });
});

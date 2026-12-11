import * as Sentry from '@sentry/react-native';
import type { Breadcrumb, ErrorEvent } from '@sentry/react-native';

/**
 * Anonymous crash reporting (Sentry, or a self-hosted Sentry-compatible server
 * such as GlitchTip).
 *
 * Off unless `EXPO_PUBLIC_SENTRY_DSN` is set. Nothing personal leaves the
 * phone: no user, no IP, no device name, no screenshots, no view hierarchy, no
 * performance traces, and every coordinate pair, URL query and e-mail address
 * is scrubbed from messages, exceptions and breadcrumbs before sending.
 *
 * JS errors reach Sentry through `globalErrorHandler.ts` (which keeps release
 * builds alive on a fatal error), so Sentry's own ErrorUtils hook is disabled.
 * Native crashes are captured by the native SDK.
 */

const DSN = process.env.EXPO_PUBLIC_SENTRY_DSN ?? '';

let enabled = false;

/** Two decimals or more, comma/space separated: a lat/lng pair. */
const COORD_PAIR = /-?\d{1,3}\.\d{2,}\s*[,; ]\s*-?\d{1,3}\.\d{2,}/g;
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const URL_QUERY = /(https?:\/\/[^\s?#]+)[?#][^\s]*/g;

/** Strip anything that could locate or identify the driver. */
export function scrubText(text: string): string {
  return text
    .replace(URL_QUERY, '$1?[scrubbed]')
    .replace(COORD_PAIR, '[coords]')
    .replace(EMAIL, '[email]');
}

/** Event hook: removes identity fields and scrubs free text. */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  delete event.user;
  delete event.request;
  delete event.server_name;
  if (event.contexts?.device) {
    delete (event.contexts.device as Record<string, unknown>).name;
  }
  if (event.message) event.message = scrubText(event.message);
  for (const ex of event.exception?.values ?? []) {
    if (ex.value) ex.value = scrubText(ex.value);
  }
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs
      .map(scrubBreadcrumb)
      .filter((b): b is Breadcrumb => b !== null);
  }
  delete event.extra;
  return event;
}

/** Breadcrumb hook: drops request/console payloads, scrubs messages. */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  // Network breadcrumbs carry search queries and positions in their URLs.
  if (breadcrumb.category === 'fetch' || breadcrumb.category === 'xhr') return null;
  const next: Breadcrumb = { ...breadcrumb };
  delete next.data;
  if (next.message) next.message = scrubText(next.message);
  return next;
}

/** Start the SDK. No-op without a DSN or when already started. */
export function initCrashReporting(): boolean {
  if (enabled || !DSN) return false;
  Sentry.init({
    dsn: DSN,
    sendDefaultPii: false,
    attachScreenshot: false,
    attachViewHierarchy: false,
    tracesSampleRate: 0,
    enableAutoSessionTracking: true,
    environment: __DEV__ ? 'development' : 'production',
    integrations: [
      Sentry.reactNativeErrorHandlersIntegration({
        onerror: false,
        onunhandledrejection: true,
        patchGlobalPromise: true,
      }),
    ],
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  });
  enabled = true;
  return true;
}

/** Whether the SDK was started (a DSN was baked into this build). */
export function isCrashReportingEnabled(): boolean {
  return enabled;
}

/**
 * Sends a test error through the app's real path: an unhandled promise
 * rejection, which the SDK's error-handler integration reports. Returns the
 * message so it can be searched for in Sentry, or null when reporting is off.
 */
export function sendTestError(now: number = Date.now()): string | null {
  if (!enabled) return null;
  const message = `Sentry test error ${now}`;
  setTimeout(() => {
    // Deliberately unhandled: this is the path a real async bug takes.
    void Promise.reject(new Error(message));
  }, 0);
  return message;
}

/** Report a caught JS error. Safe to call before or without init. */
export function reportError(error: unknown, fatal: boolean): void {
  if (!enabled) return;
  try {
    Sentry.captureException(error, { level: fatal ? 'fatal' : 'error', tags: { fatal } });
  } catch {
    // Crash reporting must never throw from inside the error handler.
  }
}

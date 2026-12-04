/**
 * The identifying User-Agent sent to the free public services (Nominatim,
 * Photon, Overpass, FOSSGIS Valhalla, Transitous). Their policies ask for an
 * app name plus a way to reach the operator; nothing about the user may leak.
 */
import { APP_CONTACT_EMAIL, APP_SITE_URL, APP_USER_AGENT } from '../../src/constants/userAgent';
import { SITE_BASE_URL, SUPPORT_EMAIL } from '../../src/constants/config';

describe('APP_USER_AGENT', () => {
  it('names the app with a version', () => {
    expect(APP_USER_AGENT).toMatch(/^ParallaxMaps\/\d+\.\d+ \(/);
  });

  it('carries the site and the contact address', () => {
    expect(APP_USER_AGENT).toContain(APP_SITE_URL);
    expect(APP_USER_AGENT).toContain(APP_CONTACT_EMAIL);
  });

  it('matches the site and support address the app shows', () => {
    expect(APP_SITE_URL).toBe(SITE_BASE_URL);
    expect(APP_CONTACT_EMAIL).toBe(SUPPORT_EMAIL);
  });

  it('is a single printable header line', () => {
    expect(APP_USER_AGENT).toMatch(/^[\x20-\x7e]+$/);
    expect(APP_USER_AGENT.length).toBeLessThan(200);
  });

  it('no longer uses the upstream identity', () => {
    expect(APP_USER_AGENT).not.toMatch(/polaris/i);
  });
});

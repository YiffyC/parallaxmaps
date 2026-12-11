/**
 * Every public URL of the app lives on one host, `parallaxmaps.voidnode.zip`:
 * landing page, privacy policy, terms, support, universal links (`/p/<id>`)
 * and the Mapillary callback bounce page (`parallaxmaps/` in this repo). These
 * assertions catch a URL that drifts back to the upstream project's domain.
 */

import {
  MAPILLARY_UPLOAD_REDIRECT_URI,
  PRIVACY_POLICY_URL,
  SITE_BASE_URL,
  SUPPORT_EMAIL,
  SUPPORT_URL,
  TERMS_OF_SERVICE_URL,
} from '../../src/constants/config';

describe('site URLs', () => {
  it('serves the site from the Parallax Maps host', () => {
    expect(SITE_BASE_URL).toBe('https://parallaxmaps.voidnode.zip');
    expect(new URL(SITE_BASE_URL).hostname).toBe('parallaxmaps.voidnode.zip');
  });

  it('links the legal and support pages with a trailing slash', () => {
    expect(PRIVACY_POLICY_URL).toBe('https://parallaxmaps.voidnode.zip/privacy/');
    expect(TERMS_OF_SERVICE_URL).toBe('https://parallaxmaps.voidnode.zip/terms/');
    expect(SUPPORT_URL).toBe('https://parallaxmaps.voidnode.zip/support/');
    expect(SUPPORT_EMAIL).toBe('parallax@voidnode.zip');
  });

  it.each([PRIVACY_POLICY_URL, TERMS_OF_SERVICE_URL, SUPPORT_URL])(
    '%s is absolute and secure',
    (url) => {
      const parsed = new URL(url);
      expect(parsed.protocol).toBe('https:');
      expect(parsed.hostname).toBe('parallaxmaps.voidnode.zip');
      expect(url.endsWith('/')).toBe(true);
    },
  );

  it('keeps the Mapillary callback on the same host', () => {
    // Must match the callback registered in the Mapillary developer console.
    expect(new URL(MAPILLARY_UPLOAD_REDIRECT_URI).hostname).toBe('parallaxmaps.voidnode.zip');
  });

  it('no longer points at the upstream project', () => {
    for (const url of [SITE_BASE_URL, PRIVACY_POLICY_URL, MAPILLARY_UPLOAD_REDIRECT_URI]) {
      expect(url).not.toMatch(/polarismaps/);
    }
  });
});

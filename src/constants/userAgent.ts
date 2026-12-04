/**
 * How the app introduces itself to the free public services it calls
 * (Nominatim, Photon, Overpass, FOSSGIS Valhalla, Transitous, OpenFreeMap).
 * Their usage policies ask for an identifiable client with a way to reach the
 * operator; a shared generic UA (or React Native's default) is what gets
 * rate-limited or blocked first. It names the app and its site only — nothing
 * about the user or the device.
 *
 * Kept free of imports so any module (and any test mocking `config`) can use it.
 */
export const APP_SITE_URL = 'https://parallaxmaps.voidnode.zip';
export const APP_CONTACT_EMAIL = 'parallax@voidnode.zip';
export const APP_USER_AGENT = `ParallaxMaps/1.0 (+${APP_SITE_URL}; ${APP_CONTACT_EMAIL})`;

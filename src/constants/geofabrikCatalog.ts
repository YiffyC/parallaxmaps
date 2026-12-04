import type { Region } from '../models/region';

// ---------------------------------------------------------------------------
// Type definitions
// ---------------------------------------------------------------------------

export interface GeoBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

/**
 * A node in the Geofabrik region hierarchy.
 *
 * - Continent nodes: no bounds, children = countries
 * - Country nodes without sub-regions: bounds, no children  → leaf/downloadable
 * - Country nodes with sub-regions: bounds, children = sub-regions → downloadable + expandable
 * - Sub-region nodes: bounds, no children → leaf/downloadable
 *
 * Download URL: https://download.geofabrik.de/${node.path}/${leaf}-latest.osm.pbf
 * (Geofabrik serves each extract from a directory named after it; see
 * `geofabrikUrl` in scripts/generate-pack-catalog.mjs).
 */
export interface GeoNode {
  name: string;
  /** Geofabrik path, e.g. "north-america/us/connecticut" */
  path: string;
  bounds?: GeoBounds;
  children?: GeoNode[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Convert a GeoNode to a Region that can be passed to downloadRegion(). */
export function geoNodeToRegion(node: GeoNode): Region {
  const bounds = node.bounds ?? { minLat: -90, maxLat: 90, minLng: -180, maxLng: 180 };
  return {
    id: node.path.replace(/\//g, '-'),
    name: node.name,
    bounds,
    version: '1.0',
    downloadStatus: 'none',
    downloadedAt: null,
    lastUpdated: null,
    driveKey: null,
    tilesSizeBytes: null,
    routingSizeBytes: null,
    geocodingSizeBytes: null,
    geocodingUrl: null,
    placesUrl: null,
    placesSizeBytes: null,
    tileVersion: null,
  };
}

/**
 * Walk the tree and return the deepest node whose bounds contain the point.
 * Continent nodes (no bounds) are always traversed. If a country has children
 * but no child matches, the country itself is returned (if in bounds).
 */
export function findDeepestNodeContainingPoint(
  nodes: GeoNode[],
  lat: number,
  lng: number,
): GeoNode | null {
  for (const node of nodes) {
    const inBounds =
      !node.bounds ||
      (lat >= node.bounds.minLat &&
        lat <= node.bounds.maxLat &&
        lng >= node.bounds.minLng &&
        lng <= node.bounds.maxLng);

    if (!inBounds) continue;

    if (node.children?.length) {
      const child = findDeepestNodeContainingPoint(node.children, lat, lng);
      if (child) return child;
      // No child matched, but this node itself is in bounds and downloadable
      if (node.bounds) return node;
    } else if (node.bounds) {
      return node;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Full Geofabrik region tree
// Ordered: Africa, Antarctica, Asia, Australia and Oceania, Central America,
//          Europe, North America, Russian Federation, South America
// ---------------------------------------------------------------------------

export const GEOFABRIK_TREE: GeoNode[] = [
  // ─────────────────────────────────────────────────────────────────────────
  // AFRICA
  // ─────────────────────────────────────────────────────────────────────────
  {
    name: 'Africa',
    path: 'africa',
    children: [
      {
        name: 'Algeria',
        path: 'africa/algeria',
        bounds: { minLat: 18.92, maxLat: 37.78, minLng: -8.71, maxLng: 12.04 },
      },
      {
        name: 'Angola',
        path: 'africa/angola',
        bounds: { minLat: -18.07, maxLat: -4.32, minLng: 10.53, maxLng: 24.11 },
      },
      {
        name: 'Benin',
        path: 'africa/benin',
        bounds: { minLat: 5.98, maxLat: 12.44, minLng: 0.76, maxLng: 3.87 },
      },
      {
        name: 'Botswana',
        path: 'africa/botswana',
        bounds: { minLat: -26.92, maxLat: -17.77, minLng: 19.98, maxLng: 29.39 },
      },
      {
        name: 'Burkina Faso',
        path: 'africa/burkina-faso',
        bounds: { minLat: 9.38, maxLat: 15.1, minLng: -5.53, maxLng: 2.42 },
      },
      {
        name: 'Burundi',
        path: 'africa/burundi',
        bounds: { minLat: -4.49, maxLat: -2.3, minLng: 29, maxLng: 30.86 },
      },
      {
        name: 'Cameroon',
        path: 'africa/cameroon',
        bounds: { minLat: 1.64, maxLat: 13.1, minLng: 8.33, maxLng: 16.21 },
      },
      {
        name: 'Canary Islands',
        path: 'africa/canary-islands',
        bounds: { minLat: 26.36, maxLat: 30.26, minLng: -18.93, maxLng: -12.47 },
      },
      {
        name: 'Cape Verde',
        path: 'africa/cape-verde',
        bounds: { minLat: 14, maxLat: 18.01, minLng: -26.33, maxLng: -21.39 },
      },
      {
        name: 'Central African Republic',
        path: 'africa/central-african-republic',
        bounds: { minLat: 2.2, maxLat: 11.04, minLng: 14.4, maxLng: 27.48 },
      },
      {
        name: 'Chad',
        path: 'africa/chad',
        bounds: { minLat: 7.42, maxLat: 23.54, minLng: 13.4, maxLng: 24.03 },
      },
      {
        name: 'Congo (Republic of)',
        path: 'africa/congo-brazzaville',
        bounds: { minLat: -5.2, maxLat: 3.75, minLng: 10.94, maxLng: 18.67 },
      },
      {
        name: 'Congo (Democratic Republic)',
        path: 'africa/congo-democratic-republic',
        bounds: { minLat: -13.51, maxLat: 5.41, minLng: 11.88, maxLng: 31.34 },
      },
      {
        name: 'Djibouti',
        path: 'africa/djibouti',
        bounds: { minLat: 10.88, maxLat: 12.83, minLng: 41.76, maxLng: 43.85 },
      },
      {
        name: 'Egypt',
        path: 'africa/egypt',
        bounds: { minLat: 21.98, maxLat: 32.53, minLng: 24.62, maxLng: 37.17 },
      },
      {
        name: 'Equatorial Guinea',
        path: 'africa/equatorial-guinea',
        bounds: { minLat: -1.8, maxLat: 4.15, minLng: 5.16, maxLng: 11.43 },
      },
      {
        name: 'Eritrea',
        path: 'africa/eritrea',
        bounds: { minLat: 12.34, maxLat: 18.33, minLng: 36.42, maxLng: 43.34 },
      },
      {
        name: 'Ethiopia',
        path: 'africa/ethiopia',
        bounds: { minLat: 3.38, maxLat: 14.92, minLng: 32.96, maxLng: 48.01 },
      },
      {
        name: 'Gabon',
        path: 'africa/gabon',
        bounds: { minLat: -6, maxLat: 2.33, minLng: 7.38, maxLng: 14.56 },
      },
      {
        name: 'Ghana',
        path: 'africa/ghana',
        bounds: { minLat: 3.7, maxLat: 11.18, minLng: -3.81, maxLng: 1.4 },
      },
      {
        name: 'Guinea',
        path: 'africa/guinea',
        bounds: { minLat: 7.18, maxLat: 12.69, minLng: -16.86, maxLng: -7.62 },
      },
      {
        name: 'Guinea-Bissau',
        path: 'africa/guinea-bissau',
        bounds: { minLat: 10.14, maxLat: 12.7, minLng: -16.97, maxLng: -13.62 },
      },
      {
        name: 'Ivory Coast',
        path: 'africa/ivory-coast',
        bounds: { minLat: 4.14, maxLat: 10.76, minLng: -8.64, maxLng: -2.47 },
      },
      {
        name: 'Kenya',
        path: 'africa/kenya',
        bounds: { minLat: -4.82, maxLat: 4.63, minLng: 33.86, maxLng: 41.98 },
      },
      {
        name: 'Lesotho',
        path: 'africa/lesotho',
        bounds: { minLat: -30.69, maxLat: -28.56, minLng: 27, maxLng: 29.47 },
      },
      {
        name: 'Liberia',
        path: 'africa/liberia',
        bounds: { minLat: -0.69, maxLat: 8.58, minLng: -14.96, maxLng: -7.24 },
      },
      {
        name: 'Libya',
        path: 'africa/libya',
        bounds: { minLat: 19.45, maxLat: 33.58, minLng: 9.37, maxLng: 25.41 },
      },
      {
        name: 'Madagascar',
        path: 'africa/madagascar',
        bounds: { minLat: -26.59, maxLat: -11.02, minLng: 42.3, maxLng: 51.15 },
      },
      {
        name: 'Malawi',
        path: 'africa/malawi',
        bounds: { minLat: -17.14, maxLat: -9.36, minLng: 32.66, maxLng: 35.93 },
      },
      {
        name: 'Mali',
        path: 'africa/mali',
        bounds: { minLat: 10.11, maxLat: 25.1, minLng: -12.25, maxLng: 4.34 },
      },
      {
        name: 'Mauritania',
        path: 'africa/mauritania',
        bounds: { minLat: 14.71, maxLat: 27.34, minLng: -17.36, maxLng: -4.81 },
      },
      {
        name: 'Mauritius',
        path: 'africa/mauritius',
        bounds: { minLat: -22.25, maxLat: -9.18, minLng: 53.54, maxLng: 64.67 },
      },
      {
        name: 'Morocco',
        path: 'africa/morocco',
        bounds: { minLat: 20.4, maxLat: 36.07, minLng: -18.19, maxLng: -0.99 },
      },
      {
        name: 'Mozambique',
        path: 'africa/mozambique',
        bounds: { minLat: -26.94, maxLat: -9.98, minLng: 30.2, maxLng: 42.54 },
      },
      {
        name: 'Namibia',
        path: 'africa/namibia',
        bounds: { minLat: -30.21, maxLat: -16.91, minLng: 9.78, maxLng: 25.27 },
      },
      {
        name: 'Niger',
        path: 'africa/niger',
        bounds: { minLat: 11.68, maxLat: 23.57, minLng: 0.11, maxLng: 16.06 },
      },
      {
        name: 'Nigeria',
        path: 'africa/nigeria',
        bounds: { minLat: 2.67, maxLat: 13.9, minLng: 2.66, maxLng: 14.69 },
      },
      {
        name: 'Rwanda',
        path: 'africa/rwanda',
        bounds: { minLat: -2.85, maxLat: -1.03, minLng: 28.85, maxLng: 30.91 },
      },
      {
        name: 'Senegal and Gambia',
        path: 'africa/senegal-and-gambia',
        bounds: { minLat: 12.01, maxLat: 16.71, minLng: -19.86, maxLng: -11.33 },
      },
      {
        name: 'Sierra Leone',
        path: 'africa/sierra-leone',
        bounds: { minLat: 5.39, maxLat: 10.01, minLng: -14.77, maxLng: -10.25 },
      },
      {
        name: 'Somalia',
        path: 'africa/somalia',
        bounds: { minLat: -1.82, maxLat: 12.52, minLng: 40.97, maxLng: 52.45 },
      },
      {
        name: 'South Africa',
        path: 'africa/south-africa',
        bounds: { minLat: -47.59, maxLat: -22.11, minLng: 15.99, maxLng: 39.25 },
      },
      {
        name: 'South Sudan',
        path: 'africa/south-sudan',
        bounds: { minLat: 3.46, maxLat: 12.24, minLng: 23.42, maxLng: 35.97 },
      },
      {
        name: 'Sudan',
        path: 'africa/sudan',
        bounds: { minLat: 8.65, maxLat: 22.35, minLng: 21.78, maxLng: 39.63 },
      },
      {
        name: 'Tanzania',
        path: 'africa/tanzania',
        bounds: { minLat: -11.78, maxLat: -0.97, minLng: 29.24, maxLng: 40.7 },
      },
      {
        name: 'Togo',
        path: 'africa/togo',
        bounds: { minLat: 5.89, maxLat: 11.15, minLng: -0.15, maxLng: 1.82 },
      },
      {
        name: 'Tunisia',
        path: 'africa/tunisia',
        bounds: { minLat: 30.2, maxLat: 37.78, minLng: 7.51, maxLng: 12.07 },
      },
      {
        name: 'Uganda',
        path: 'africa/uganda',
        bounds: { minLat: -1.49, maxLat: 4.26, minLng: 29.57, maxLng: 35.02 },
      },
      {
        name: 'Zambia',
        path: 'africa/zambia',
        bounds: { minLat: -18.09, maxLat: -8.23, minLng: 21.98, maxLng: 33.72 },
      },
      {
        name: 'Zimbabwe',
        path: 'africa/zimbabwe',
        bounds: { minLat: -22.45, maxLat: -15.58, minLng: 25.22, maxLng: 33.09 },
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // ANTARCTICA
  // ─────────────────────────────────────────────────────────────────────────
  {
    name: 'Antarctica',
    path: 'antarctica',
    bounds: { minLat: -90.0, maxLat: -60.0, minLng: -180.0, maxLng: 180.0 },
  },

  // ─────────────────────────────────────────────────────────────────────────
  // ASIA
  // ─────────────────────────────────────────────────────────────────────────
  {
    name: 'Asia',
    path: 'asia',
    children: [
      {
        name: 'Afghanistan',
        path: 'asia/afghanistan',
        bounds: { minLat: 29.36, maxLat: 38.51, minLng: 60.48, maxLng: 74.91 },
      },
      {
        name: 'Armenia',
        path: 'asia/armenia',
        bounds: { minLat: 38.83, maxLat: 41.32, minLng: 43.43, maxLng: 46.65 },
      },
      {
        name: 'Azerbaijan',
        path: 'asia/azerbaijan',
        bounds: { minLat: 38.38, maxLat: 42.19, minLng: 44.75, maxLng: 51.36 },
      },
      {
        name: 'Bangladesh',
        path: 'asia/bangladesh',
        bounds: { minLat: 18.58, maxLat: 26.65, minLng: 87.99, maxLng: 92.7 },
      },
      {
        name: 'Bhutan',
        path: 'asia/bhutan',
        bounds: { minLat: 26.69, maxLat: 28.26, minLng: 88.73, maxLng: 92.14 },
      },
      {
        name: 'Cambodia',
        path: 'asia/cambodia',
        bounds: { minLat: 8.85, maxLat: 14.72, minLng: 101.85, maxLng: 107.64 },
      },
      {
        name: 'China',
        path: 'asia/china',
        bounds: { minLat: 14.27, maxLat: 53.66, minLng: 73.41, maxLng: 134.81 },
      },
      {
        name: 'GCC States',
        path: 'asia/gcc-states',
        bounds: { minLat: 15.24, maxLat: 32.2, minLng: 34.43, maxLng: 60.95 },
      },
      {
        name: 'India',
        path: 'asia/india',
        bounds: { minLat: 5.89, maxLat: 35.74, minLng: 67.67, maxLng: 97.42 },
      },
      {
        name: 'Indonesia',
        path: 'asia/indonesia',
        bounds: { minLat: -11.61, maxLat: 7, minLng: 92.76, maxLng: 141.03 },
      },
      {
        name: 'Iran',
        path: 'asia/iran',
        bounds: { minLat: 24.03, maxLat: 39.8, minLng: 44.02, maxLng: 63.36 },
      },
      {
        name: 'Iraq',
        path: 'asia/iraq',
        bounds: { minLat: 29.01, maxLat: 37.4, minLng: 38.78, maxLng: 49.56 },
      },
      {
        name: 'Israel and Palestine',
        path: 'asia/israel-and-palestine',
        bounds: { minLat: 29.43, maxLat: 33.46, minLng: 33.99, maxLng: 35.92 },
      },
      {
        name: 'Japan',
        path: 'asia/japan',
        bounds: { minLat: 20.08, maxLat: 45.82, minLng: 122.56, maxLng: 154.48 },
      },
      {
        name: 'Jordan',
        path: 'asia/jordan',
        bounds: { minLat: 29.18, maxLat: 33.38, minLng: 34.86, maxLng: 39.32 },
      },
      {
        name: 'Kazakhstan',
        path: 'asia/kazakhstan',
        bounds: { minLat: 40.55, maxLat: 55.51, minLng: 46.42, maxLng: 87.36 },
      },
      {
        name: 'Kyrgyzstan',
        path: 'asia/kyrgyzstan',
        bounds: { minLat: 39.15, maxLat: 43.29, minLng: 69.25, maxLng: 80.28 },
      },
      {
        name: 'Laos',
        path: 'asia/laos',
        bounds: { minLat: 13.9, maxLat: 22.53, minLng: 100.08, maxLng: 107.66 },
      },
      {
        name: 'Lebanon',
        path: 'asia/lebanon',
        bounds: { minLat: 33.05, maxLat: 34.81, minLng: 34.76, maxLng: 36.64 },
      },
      {
        name: 'Malaysia, Singapore, and Brunei',
        path: 'asia/malaysia-singapore-brunei',
        bounds: { minLat: 0.83, maxLat: 7.74, minLng: 99.25, maxLng: 119.67 },
      },
      {
        name: 'Maldives',
        path: 'asia/maldives',
        bounds: { minLat: -1.36, maxLat: 7.69, minLng: 71.7, maxLng: 74.5 },
      },
      {
        name: 'Mongolia',
        path: 'asia/mongolia',
        bounds: { minLat: 41.5, maxLat: 52.2, minLng: 87.7, maxLng: 120.03 },
      },
      {
        name: 'Myanmar',
        path: 'asia/myanmar',
        bounds: { minLat: 9.51, maxLat: 28.58, minLng: 90.65, maxLng: 101.2 },
      },
      {
        name: 'Nepal',
        path: 'asia/nepal',
        bounds: { minLat: 26.34, maxLat: 30.48, minLng: 80.04, maxLng: 88.23 },
      },
      {
        name: 'North Korea',
        path: 'asia/north-korea',
        bounds: { minLat: 37.61, maxLat: 43.03, minLng: 123.69, maxLng: 131.65 },
      },
      {
        name: 'Pakistan',
        path: 'asia/pakistan',
        bounds: { minLat: 23.37, maxLat: 37.11, minLng: 60.82, maxLng: 77.23 },
      },
      {
        name: 'Philippines',
        path: 'asia/philippines',
        bounds: { minLat: 4.38, maxLat: 21.54, minLng: 112.16, maxLng: 127.08 },
      },
      {
        name: 'South Korea',
        path: 'asia/south-korea',
        bounds: { minLat: 32.36, maxLat: 38.65, minLng: 124.31, maxLng: 132.34 },
      },
      {
        name: 'Sri Lanka',
        path: 'asia/sri-lanka',
        bounds: { minLat: 5.62, maxLat: 10.08, minLng: 79.16, maxLng: 82.65 },
      },
      {
        name: 'Syria',
        path: 'asia/syria',
        bounds: { minLat: 32.3, maxLat: 37.33, minLng: 35.28, maxLng: 42.39 },
      },
      {
        name: 'Taiwan',
        path: 'asia/taiwan',
        bounds: { minLat: 20.72, maxLat: 26.61, minLng: 118.1, maxLng: 122.94 },
      },
      {
        name: 'Tajikistan',
        path: 'asia/tajikistan',
        bounds: { minLat: 36.66, maxLat: 41.06, minLng: 67.32, maxLng: 75.17 },
      },
      {
        name: 'Thailand',
        path: 'asia/thailand',
        bounds: { minLat: 5.59, maxLat: 20.47, minLng: 97.13, maxLng: 105.64 },
      },
      {
        name: 'Timor-Leste',
        path: 'asia/east-timor',
        bounds: { minLat: -9.7, maxLat: -8.05, minLng: 123.79, maxLng: 127.6 },
      },
      {
        name: 'Turkmenistan',
        path: 'asia/turkmenistan',
        bounds: { minLat: 35.12, maxLat: 42.82, minLng: 51.83, maxLng: 66.73 },
      },
      {
        name: 'Uzbekistan',
        path: 'asia/uzbekistan',
        bounds: { minLat: 37.16, maxLat: 45.62, minLng: 55.97, maxLng: 73.18 },
      },
      {
        name: 'Vietnam',
        path: 'asia/vietnam',
        bounds: { minLat: 7.38, maxLat: 23.41, minLng: 102.09, maxLng: 114.65 },
      },
      {
        name: 'Yemen',
        path: 'asia/yemen',
        bounds: { minLat: 11.36, maxLat: 19.04, minLng: 41.06, maxLng: 55.52 },
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // AUSTRALIA AND OCEANIA
  // ─────────────────────────────────────────────────────────────────────────
  {
    name: 'Australia and Oceania',
    path: 'australia-oceania',
    children: [
      {
        name: 'American Oceania',
        path: 'australia-oceania/american-oceania',
        bounds: { minLat: -14.5, maxLat: -11.0, minLng: -171.1, maxLng: -168.1 },
      },
      {
        name: 'Australia',
        path: 'australia-oceania/australia',
        bounds: { minLat: -57.08, maxLat: -8.8, minLng: 68.13, maxLng: 169.01 },
      },
      {
        name: 'Cook Islands',
        path: 'australia-oceania/cook-islands',
        bounds: { minLat: -25.29, maxLat: -5.8, minLng: -168.47, maxLng: -154.8 },
      },
      {
        name: 'Fiji',
        path: 'australia-oceania/fiji',
        bounds: { minLat: -20.7, maxLat: -12.5, minLng: 177.0, maxLng: 180.0 },
      },
      {
        name: 'Kiribati',
        path: 'australia-oceania/kiribati',
        bounds: { minLat: -11.5, maxLat: 3.9, minLng: -175.0, maxLng: 177.0 },
      },
      {
        name: 'Marshall Islands',
        path: 'australia-oceania/marshall-islands',
        bounds: { minLat: 1.77, maxLat: 17.95, minLng: 156.84, maxLng: 175.52 },
      },
      {
        name: 'Micronesia',
        path: 'australia-oceania/micronesia',
        bounds: { minLat: -1.15, maxLat: 13.22, minLng: 135.31, maxLng: 165.64 },
      },
      {
        name: 'Nauru',
        path: 'australia-oceania/nauru',
        bounds: { minLat: -3.78, maxLat: 2.7, minLng: 163.7, maxLng: 168.56 },
      },
      {
        name: 'New Caledonia',
        path: 'australia-oceania/new-caledonia',
        bounds: { minLat: -25, maxLat: -16.9, minLng: 157.9, maxLng: 174.1 },
      },
      {
        name: 'New Zealand',
        path: 'australia-oceania/new-zealand',
        bounds: { minLat: -47.3, maxLat: -34.4, minLng: 166.4, maxLng: 178.6 },
      },
      {
        name: 'Niue',
        path: 'australia-oceania/niue',
        bounds: { minLat: -22.48, maxLat: -16.63, minLng: -172.03, maxLng: -166.29 },
      },
      {
        name: 'Norfolk Island',
        path: 'australia-oceania/australia/norfolk-island',
        bounds: { minLat: -29.47, maxLat: -28.75, minLng: 167.62, maxLng: 168.35 },
      },
      {
        name: 'Palau',
        path: 'australia-oceania/palau',
        bounds: { minLat: 1.62, maxLat: 11.49, minLng: 130.1, maxLng: 136.96 },
      },
      {
        name: 'Papua New Guinea',
        path: 'australia-oceania/papua-new-guinea',
        bounds: { minLat: -14.75, maxLat: 2.59, minLng: 139.2, maxLng: 162.81 },
      },
      {
        name: 'Samoa',
        path: 'australia-oceania/samoa',
        bounds: { minLat: -15.88, maxLat: -10.96, minLng: -174.52, maxLng: -170.54 },
      },
      {
        name: 'Solomon Islands',
        path: 'australia-oceania/solomon-islands',
        bounds: { minLat: -16.13, maxLat: -4.13, minLng: 154.58, maxLng: 173.6 },
      },
      {
        name: 'Tokelau',
        path: 'australia-oceania/tokelau',
        bounds: { minLat: -11.09, maxLat: -6.66, minLng: -176.86, maxLng: -167.4 },
      },
      {
        name: 'Tonga',
        path: 'australia-oceania/tonga',
        bounds: { minLat: -25.69, maxLat: -14.15, minLng: -178.65, maxLng: -171.3 },
      },
      {
        name: 'Tuvalu',
        path: 'australia-oceania/tuvalu',
        bounds: { minLat: -10.8, maxLat: -5.7, minLng: 176.1, maxLng: 179.9 },
      },
      {
        name: 'Vanuatu',
        path: 'australia-oceania/vanuatu',
        bounds: { minLat: -21.65, maxLat: -12.29, minLng: 163.3, maxLng: 173.61 },
      },
      {
        name: 'Wallis et Futuna',
        path: 'australia-oceania/wallis-et-futuna',
        bounds: { minLat: -16.26, maxLat: -9.05, minLng: -179.98, maxLng: -174.15 },
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // CENTRAL AMERICA
  // ─────────────────────────────────────────────────────────────────────────
  {
    name: 'Central America',
    path: 'central-america',
    children: [
      {
        name: 'Bahamas',
        path: 'central-america/bahamas',
        bounds: { minLat: 20.27, maxLat: 27.98, minLng: -81.52, maxLng: -71.86 },
      },
      {
        name: 'Belize',
        path: 'central-america/belize',
        bounds: { minLat: 15.88, maxLat: 18.5, minLng: -89.23, maxLng: -86.85 },
      },
      {
        name: 'Costa Rica',
        path: 'central-america/costa-rica',
        bounds: { minLat: 4.93, maxLat: 11.23, minLng: -87.83, maxLng: -82.34 },
      },
      {
        name: 'Cuba',
        path: 'central-america/cuba',
        bounds: { minLat: 19.25, maxLat: 23.61, minLng: -85.43, maxLng: -73.7 },
      },
      {
        name: 'El Salvador',
        path: 'central-america/el-salvador',
        bounds: { minLat: 12.03, maxLat: 14.46, minLng: -90.51, maxLng: -87.58 },
      },
      {
        name: 'Guatemala',
        path: 'central-america/guatemala',
        bounds: { minLat: 12.74, maxLat: 17.84, minLng: -92.74, maxLng: -87.95 },
      },
      {
        name: 'Haiti and Dominican Republic',
        path: 'central-america/haiti-and-domrep',
        bounds: { minLat: 16.99, maxLat: 21.46, minLng: -74.83, maxLng: -68.05 },
      },
      {
        name: 'Honduras',
        path: 'central-america/honduras',
        bounds: { minLat: 12.96, maxLat: 17.94, minLng: -89.37, maxLng: -81.66 },
      },
      {
        name: 'Jamaica',
        path: 'central-america/jamaica',
        bounds: { minLat: 16.35, maxLat: 19.16, minLng: -78.85, maxLng: -75.51 },
      },
      {
        name: 'Nicaragua',
        path: 'central-america/nicaragua',
        bounds: { minLat: 10.7, maxLat: 15.12, minLng: -87.98, maxLng: -82.37 },
      },
      {
        name: 'Panama',
        path: 'central-america/panama',
        bounds: { minLat: 6.64, maxLat: 11.21, minLng: -83.47, maxLng: -77.08 },
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // EUROPE
  // ─────────────────────────────────────────────────────────────────────────
  {
    name: 'Europe',
    path: 'europe',
    children: [
      {
        name: 'Albania',
        path: 'europe/albania',
        bounds: { minLat: 39.62, maxLat: 42.67, minLng: 18.89, maxLng: 21.07 },
      },
      {
        name: 'Andorra',
        path: 'europe/andorra',
        bounds: { minLat: 42.42, maxLat: 42.66, minLng: 1.41, maxLng: 1.79 },
      },
      {
        name: 'Austria',
        path: 'europe/austria',
        bounds: { minLat: 46.36, maxLat: 49.03, minLng: 9.52, maxLng: 17.17 },
      },
      {
        name: 'Azores',
        path: 'europe/azores',
        bounds: { minLat: 35.67, maxLat: 40.08, minLng: -31.58, maxLng: -23.71 },
      },
      {
        name: 'Belarus',
        path: 'europe/belarus',
        bounds: { minLat: 51.23, maxLat: 56.18, minLng: 23.17, maxLng: 32.77 },
      },
      {
        name: 'Belgium',
        path: 'europe/belgium',
        bounds: { minLat: 49.49, maxLat: 51.6, minLng: 2.34, maxLng: 6.42 },
      },
      {
        name: 'Bosnia-Herzegovina',
        path: 'europe/bosnia-herzegovina',
        bounds: { minLat: 42.55, maxLat: 45.28, minLng: 15.71, maxLng: 19.63 },
      },
      {
        name: 'Bulgaria',
        path: 'europe/bulgaria',
        bounds: { minLat: 41.22, maxLat: 44.22, minLng: 22.34, maxLng: 29.19 },
      },
      {
        name: 'Croatia',
        path: 'europe/croatia',
        bounds: { minLat: 42.16, maxLat: 46.56, minLng: 13.08, maxLng: 19.46 },
      },
      {
        name: 'Cyprus',
        path: 'europe/cyprus',
        bounds: { minLat: 34.23, maxLat: 36.01, minLng: 31.95, maxLng: 34.97 },
      },
      {
        name: 'Czech Republic',
        path: 'europe/czech-republic',
        bounds: { minLat: 48.54, maxLat: 51.07, minLng: 12.08, maxLng: 18.87 },
      },
      {
        name: 'Denmark',
        path: 'europe/denmark',
        bounds: { minLat: 54.44, maxLat: 58.07, minLng: 7.7, maxLng: 15.66 },
      },
      {
        name: 'Estonia',
        path: 'europe/estonia',
        bounds: { minLat: 57.49, maxLat: 60, minLng: 20.85, maxLng: 28.22 },
      },
      {
        name: 'Faroe Islands',
        path: 'europe/faroe-islands',
        bounds: { minLat: 60.86, maxLat: 62.91, minLng: -8.7, maxLng: -5.51 },
      },
      {
        name: 'Finland',
        path: 'europe/finland',
        bounds: { minLat: 59.28, maxLat: 70.1, minLng: 19.02, maxLng: 31.62 },
      },
      {
        name: 'France',
        path: 'europe/france',
        bounds: { minLat: 41.23, maxLat: 51.43, minLng: -6.94, maxLng: 9.9 },
        children: [
          {
            name: 'Alsace',
            path: 'europe/france/alsace',
            bounds: { minLat: 47.41, maxLat: 49.08, minLng: 6.83, maxLng: 8.24 },
          },
          {
            name: 'Aquitaine',
            path: 'europe/france/aquitaine',
            bounds: { minLat: 42.77, maxLat: 45.72, minLng: -1.85, maxLng: 1.46 },
          },
          {
            name: 'Auvergne',
            path: 'europe/france/auvergne',
            bounds: { minLat: 44.61, maxLat: 46.81, minLng: 2.06, maxLng: 4.5 },
          },
          {
            name: 'Basse-Normandie',
            path: 'europe/france/basse-normandie',
            bounds: { minLat: 48.17, maxLat: 49.89, minLng: -2.09, maxLng: 0.98 },
          },
          {
            name: 'Bourgogne',
            path: 'europe/france/bourgogne',
            bounds: { minLat: 46.15, maxLat: 48.41, minLng: 2.84, maxLng: 5.52 },
          },
          {
            name: 'Bretagne',
            path: 'europe/france/bretagne',
            bounds: { minLat: 47.07, maxLat: 49.41, minLng: -5.85, maxLng: -1.01 },
          },
          {
            name: 'Centre',
            path: 'europe/france/centre',
            bounds: { minLat: 46.34, maxLat: 48.95, minLng: 0.05, maxLng: 3.13 },
          },
          {
            name: 'Champagne Ardenne',
            path: 'europe/france/champagne-ardenne',
            bounds: { minLat: 47.57, maxLat: 50.18, minLng: 3.38, maxLng: 5.9 },
          },
          {
            name: 'Corse',
            path: 'europe/france/corse',
            bounds: { minLat: 41.31, maxLat: 43.17, minLng: 8.31, maxLng: 9.76 },
          },
          {
            name: 'Franche Comte',
            path: 'europe/france/franche-comte',
            bounds: { minLat: 46.25, maxLat: 48.03, minLng: 5.25, maxLng: 7.15 },
          },
          {
            name: 'Guadeloupe',
            path: 'europe/france/guadeloupe',
            bounds: { minLat: 15.49, maxLat: 16.83, minLng: -62.16, maxLng: -60.6 },
          },
          {
            name: 'Guyane',
            path: 'europe/france/guyane',
            bounds: { minLat: 2.09, maxLat: 6.38, minLng: -54.63, maxLng: -50.86 },
          },
          {
            name: 'Haute-Normandie',
            path: 'europe/france/haute-normandie',
            bounds: { minLat: 48.66, maxLat: 50.09, minLng: 0, maxLng: 1.81 },
          },
          {
            name: 'Ile-de-France',
            path: 'europe/france/ile-de-france',
            bounds: { minLat: 48.11, maxLat: 49.25, minLng: 1.44, maxLng: 3.57 },
          },
          {
            name: 'Languedoc-Roussillon',
            path: 'europe/france/languedoc-roussillon',
            bounds: { minLat: 42.32, maxLat: 44.98, minLng: 1.68, maxLng: 4.85 },
          },
          {
            name: 'Limousin',
            path: 'europe/france/limousin',
            bounds: { minLat: 44.91, maxLat: 46.46, minLng: 0.62, maxLng: 2.62 },
          },
          {
            name: 'Lorraine',
            path: 'europe/france/lorraine',
            bounds: { minLat: 47.81, maxLat: 49.62, minLng: 4.88, maxLng: 7.65 },
          },
          {
            name: 'Martinique',
            path: 'europe/france/martinique',
            bounds: { minLat: 14.13, maxLat: 15.16, minLng: -61.64, maxLng: -60.42 },
          },
          {
            name: 'Mayotte',
            path: 'europe/france/mayotte',
            bounds: { minLat: -13.48, maxLat: -12.14, minLng: 44.62, maxLng: 45.68 },
          },
          {
            name: 'Midi-Pyrenees',
            path: 'europe/france/midi-pyrenees',
            bounds: { minLat: 42.56, maxLat: 45.05, minLng: -0.33, maxLng: 3.46 },
          },
          {
            name: 'Nord-Pas-de-Calais',
            path: 'europe/france/nord-pas-de-calais',
            bounds: { minLat: 49.96, maxLat: 51.29, minLng: 1.27, maxLng: 4.24 },
          },
          {
            name: 'Pays de la Loire',
            path: 'europe/france/pays-de-la-loire',
            bounds: { minLat: 46.21, maxLat: 48.58, minLng: -2.68, maxLng: 0.92 },
          },
          {
            name: 'Picardie',
            path: 'europe/france/picardie',
            bounds: { minLat: 48.83, maxLat: 50.38, minLng: 1.36, maxLng: 4.26 },
          },
          {
            name: 'Poitou-Charentes',
            path: 'europe/france/poitou-charentes',
            bounds: { minLat: 45.08, maxLat: 47.18, minLng: -1.9, maxLng: 1.22 },
          },
          {
            name: "Provence Alpes-Cote-d'Azur",
            path: 'europe/france/provence-alpes-cote-d-azur',
            bounds: { minLat: 42.31, maxLat: 45.13, minLng: 4.14, maxLng: 7.75 },
          },
          {
            name: 'Reunion',
            path: 'europe/france/reunion',
            bounds: { minLat: -21.73, maxLat: -20.58, minLng: 54.94, maxLng: 56.12 },
          },
          {
            name: 'Rhone-Alpes',
            path: 'europe/france/rhone-alpes',
            bounds: { minLat: 44.11, maxLat: 46.53, minLng: 3.68, maxLng: 7.2 },
          },
        ],
      },
      {
        name: 'Georgia',
        path: 'europe/georgia',
        bounds: { minLat: 41.05, maxLat: 43.59, minLng: 39.88, maxLng: 46.74 },
      },
      {
        name: 'Germany',
        path: 'europe/germany',
        bounds: { minLat: 47.26, maxLat: 55.15, minLng: 5.86, maxLng: 15.06 },
        children: [
          {
            name: 'Baden-Württemberg',
            path: 'europe/germany/baden-wuerttemberg',
            bounds: { minLat: 47.53, maxLat: 49.8, minLng: 7.5, maxLng: 10.52 },
          },
          {
            name: 'Bayern',
            path: 'europe/germany/bayern',
            bounds: { minLat: 47.26, maxLat: 50.57, minLng: 8.97, maxLng: 13.85 },
          },
          {
            name: 'Berlin',
            path: 'europe/germany/berlin',
            bounds: { minLat: 52.33, maxLat: 52.68, minLng: 13.08, maxLng: 13.77 },
          },
          {
            name: 'Brandenburg',
            path: 'europe/germany/brandenburg',
            bounds: { minLat: 51.35, maxLat: 53.57, minLng: 11.26, maxLng: 14.78 },
          },
          {
            name: 'Bremen',
            path: 'europe/germany/bremen',
            bounds: { minLat: 53.01, maxLat: 53.62, minLng: 8.48, maxLng: 9 },
          },
          {
            name: 'Hamburg',
            path: 'europe/germany/hamburg',
            bounds: { minLat: 53.39, maxLat: 54.07, minLng: 7.96, maxLng: 10.34 },
          },
          {
            name: 'Hessen',
            path: 'europe/germany/hessen',
            bounds: { minLat: 49.39, maxLat: 51.66, minLng: 7.76, maxLng: 10.25 },
          },
          {
            name: 'Mecklenburg-Vorpommern',
            path: 'europe/germany/mecklenburg-vorpommern',
            bounds: { minLat: 53.1, maxLat: 54.99, minLng: 10.58, maxLng: 14.43 },
          },
          {
            name: 'Niedersachsen',
            path: 'europe/germany/niedersachsen',
            bounds: { minLat: 51.29, maxLat: 54.24, minLng: 6.29, maxLng: 11.61 },
          },
          {
            name: 'Nordrhein-Westfalen',
            path: 'europe/germany/nordrhein-westfalen',
            bounds: { minLat: 50.32, maxLat: 52.54, minLng: 5.86, maxLng: 9.47 },
          },
          {
            name: 'Rheinland-Pfalz',
            path: 'europe/germany/rheinland-pfalz',
            bounds: { minLat: 48.96, maxLat: 50.95, minLng: 6.1, maxLng: 8.52 },
          },
          {
            name: 'Saarland',
            path: 'europe/germany/saarland',
            bounds: { minLat: 49.1, maxLat: 49.65, minLng: 6.35, maxLng: 7.41 },
          },
          {
            name: 'Sachsen',
            path: 'europe/germany/sachsen',
            bounds: { minLat: 50.16, maxLat: 51.69, minLng: 11.86, maxLng: 15.06 },
          },
          {
            name: 'Sachsen-Anhalt',
            path: 'europe/germany/sachsen-anhalt',
            bounds: { minLat: 50.92, maxLat: 53.06, minLng: 10.54, maxLng: 13.22 },
          },
          {
            name: 'Schleswig-Holstein',
            path: 'europe/germany/schleswig-holstein',
            bounds: { minLat: 53.35, maxLat: 55.15, minLng: 7.46, maxLng: 11.8 },
          },
          {
            name: 'Thüringen',
            path: 'europe/germany/thueringen',
            bounds: { minLat: 50.19, maxLat: 51.66, minLng: 9.86, maxLng: 12.67 },
          },
        ],
      },
      {
        name: 'Greece',
        path: 'europe/greece',
        bounds: { minLat: 34.59, maxLat: 41.75, minLng: 18.97, maxLng: 29.66 },
      },
      {
        name: 'Hungary',
        path: 'europe/hungary',
        bounds: { minLat: 45.73, maxLat: 48.59, minLng: 16.1, maxLng: 22.91 },
      },
      {
        name: 'Iceland',
        path: 'europe/iceland',
        bounds: { minLat: 62.84, maxLat: 67.51, minLng: -25.7, maxLng: -12.41 },
      },
      {
        name: 'Ireland and Northern Ireland',
        path: 'europe/ireland-and-northern-ireland',
        bounds: { minLat: 49.6, maxLat: 56.87, minLng: -14.41, maxLng: -5.05 },
      },
      {
        name: 'Isle of Man',
        path: 'europe/isle-of-man',
        bounds: { minLat: 53.73, maxLat: 54.68, minLng: -5.44, maxLng: -3.68 },
      },
      {
        name: 'Italy',
        path: 'europe/italy',
        bounds: { minLat: 35.07, maxLat: 47.11, minLng: 6.6, maxLng: 19.13 },
        children: [
          {
            name: 'Centro',
            path: 'europe/italy/centro',
            bounds: { minLat: 40.21, maxLat: 44.48, minLng: 9.3, maxLng: 14.67 },
          },
          {
            name: 'Isole',
            path: 'europe/italy/isole',
            bounds: { minLat: 35.07, maxLat: 41.52, minLng: 7.71, maxLng: 15.71 },
          },
          {
            name: 'Nord-Est',
            path: 'europe/italy/nord-est',
            bounds: { minLat: 43.72, maxLat: 47.11, minLng: 9.19, maxLng: 13.93 },
          },
          {
            name: 'Nord-Ovest',
            path: 'europe/italy/nord-ovest',
            bounds: { minLat: 43.48, maxLat: 46.65, minLng: 6.6, maxLng: 11.44 },
          },
          {
            name: 'Sud',
            path: 'europe/italy/sud',
            bounds: { minLat: 37.8, maxLat: 42.92, minLng: 13, maxLng: 19.13 },
          },
        ],
      },
      {
        name: 'Kosovo',
        path: 'europe/kosovo',
        bounds: { minLat: 41.85, maxLat: 43.28, minLng: 20.01, maxLng: 21.8 },
      },
      {
        name: 'Latvia',
        path: 'europe/latvia',
        bounds: { minLat: 55.66, maxLat: 58.1, minLng: 19.73, maxLng: 28.26 },
      },
      {
        name: 'Liechtenstein',
        path: 'europe/liechtenstein',
        bounds: { minLat: 47.04, maxLat: 47.28, minLng: 9.47, maxLng: 9.64 },
      },
      {
        name: 'Lithuania',
        path: 'europe/lithuania',
        bounds: { minLat: 53.89, maxLat: 56.46, minLng: 20.61, maxLng: 26.84 },
      },
      {
        name: 'Luxembourg',
        path: 'europe/luxembourg',
        bounds: { minLat: 49.44, maxLat: 50.19, minLng: 5.73, maxLng: 6.54 },
      },
      {
        name: 'Macedonia',
        path: 'europe/macedonia',
        bounds: { minLat: 40.84, maxLat: 42.38, minLng: 20.44, maxLng: 23.05 },
      },
      {
        name: 'Malta',
        path: 'europe/malta',
        bounds: { minLat: 35.51, maxLat: 36.34, minLng: 14, maxLng: 14.86 },
      },
      {
        name: 'Moldova',
        path: 'europe/moldova',
        bounds: { minLat: 45.46, maxLat: 48.5, minLng: 26.61, maxLng: 30.2 },
      },
      {
        name: 'Monaco',
        path: 'europe/monaco',
        bounds: { minLat: 43.48, maxLat: 43.76, minLng: 7.4, maxLng: 7.6 },
      },
      {
        name: 'Montenegro',
        path: 'europe/montenegro',
        bounds: { minLat: 41.61, maxLat: 43.57, minLng: 18.17, maxLng: 20.36 },
      },
      {
        name: 'Netherlands',
        path: 'europe/netherlands',
        bounds: { minLat: 50.74, maxLat: 54.02, minLng: 2.93, maxLng: 7.24 },
      },
      {
        name: 'Norway',
        path: 'europe/norway',
        bounds: { minLat: 57.55, maxLat: 81.06, minLng: -11.37, maxLng: 35.53 },
      },
      {
        name: 'Poland',
        path: 'europe/poland',
        bounds: { minLat: 48.98, maxLat: 55.23, minLng: 13.99, maxLng: 24.17 },
      },
      {
        name: 'Portugal',
        path: 'europe/portugal',
        bounds: { minLat: 29.7, maxLat: 42.17, minLng: -31.6, maxLng: -6.17 },
      },
      {
        name: 'Romania',
        path: 'europe/romania',
        bounds: { minLat: 43.61, maxLat: 48.27, minLng: 20.24, maxLng: 30.28 },
      },
      {
        name: 'Russian Federation',
        path: 'russia',
        bounds: { minLat: 41.0, maxLat: 81.9, minLng: 19.6, maxLng: 180.0 },
        children: [
          {
            name: 'Central Federal District',
            path: 'russia/central-fed-district',
            bounds: { minLat: 49.5, maxLat: 59.66, minLng: 30.69, maxLng: 47.68 },
          },
          {
            name: 'Crimean Federal District',
            path: 'russia/crimean-fed-district',
            bounds: { minLat: 44.13, maxLat: 46.29, minLng: 32.15, maxLng: 36.69 },
          },
          {
            name: 'Far Eastern Federal District',
            path: 'russia/far-eastern-fed-district',
            bounds: { minLat: 42.0, maxLat: 72.0, minLng: 131.0, maxLng: 180.0 },
          },
          {
            name: 'North Caucasus Federal District',
            path: 'russia/north-caucasus-fed-district',
            bounds: { minLat: 41.13, maxLat: 46.24, minLng: 40.67, maxLng: 48.87 },
          },
          {
            name: 'Northwestern Federal District',
            path: 'russia/northwestern-fed-district',
            bounds: { minLat: 54.31, maxLat: 82.55, minLng: 19.4, maxLng: 72.63 },
          },
          {
            name: 'Siberian Federal District',
            path: 'russia/siberian-fed-district',
            bounds: { minLat: 49.02, maxLat: 81.89, minLng: 70.27, maxLng: 147.72 },
          },
          {
            name: 'South Federal District',
            path: 'russia/south-fed-district',
            bounds: { minLat: 43.18, maxLat: 51.26, minLng: 36.52, maxLng: 49.94 },
          },
          {
            name: 'Ural Federal District',
            path: 'russia/ural-fed-district',
            bounds: { minLat: 51.82, maxLat: 75.02, minLng: 57.04, maxLng: 86.1 },
          },
          {
            name: 'Volga Federal District',
            path: 'russia/volga-fed-district',
            bounds: { minLat: 49.75, maxLat: 61.72, minLng: 41.72, maxLng: 61.74 },
          },
          {
            name: 'Kaliningrad',
            path: 'russia/kaliningrad',
            bounds: { minLat: 54.31, maxLat: 55.39, minLng: 19.4, maxLng: 22.89 },
          },
        ],
      },
      {
        name: 'Serbia',
        path: 'europe/serbia',
        bounds: { minLat: 42.22, maxLat: 46.2, minLng: 18.8, maxLng: 23.02 },
      },
      {
        name: 'Slovakia',
        path: 'europe/slovakia',
        bounds: { minLat: 47.72, maxLat: 49.62, minLng: 16.83, maxLng: 22.58 },
      },
      {
        name: 'Slovenia',
        path: 'europe/slovenia',
        bounds: { minLat: 45.42, maxLat: 46.88, minLng: 13.3, maxLng: 16.61 },
      },
      {
        name: 'Spain',
        path: 'europe/spain',
        bounds: { minLat: 35.26, maxLat: 44.15, minLng: -9.78, maxLng: 5.1 },
        children: [
          {
            name: 'Andalucía',
            path: 'europe/spain/andalucia',
            bounds: { minLat: 35.7, maxLat: 38.74, minLng: -7.53, maxLng: -1.33 },
          },
          {
            name: 'Aragón',
            path: 'europe/spain/aragon',
            bounds: { minLat: 39.83, maxLat: 42.93, minLng: -2.18, maxLng: 0.78 },
          },
          {
            name: 'Asturias',
            path: 'europe/spain/asturias',
            bounds: { minLat: 42.87, maxLat: 44.02, minLng: -7.19, maxLng: -4.39 },
          },
          {
            name: 'Cantabria',
            path: 'europe/spain/cantabria',
            bounds: { minLat: 42.75, maxLat: 43.87, minLng: -4.87, maxLng: -3.14 },
          },
          {
            name: 'Castilla-La Mancha',
            path: 'europe/spain/castilla-la-mancha',
            bounds: { minLat: 38.02, maxLat: 41.34, minLng: -5.42, maxLng: -0.91 },
          },
          {
            name: 'Castilla y León',
            path: 'europe/spain/castilla-y-leon',
            bounds: { minLat: 40.08, maxLat: 43.25, minLng: -7.09, maxLng: -1.76 },
          },
          {
            name: 'Cataluña',
            path: 'europe/spain/cataluna',
            bounds: { minLat: 40.21, maxLat: 42.87, minLng: 0.15, maxLng: 4.18 },
          },
          {
            name: 'Ceuta',
            path: 'europe/spain/ceuta',
            bounds: { minLat: 35.86, maxLat: 35.96, minLng: -5.4, maxLng: -5.25 },
          },
          {
            name: 'Extremadura',
            path: 'europe/spain/extremadura',
            bounds: { minLat: 37.93, maxLat: 40.49, minLng: -7.55, maxLng: -4.64 },
          },
          {
            name: 'Galicia',
            path: 'europe/spain/galicia',
            bounds: { minLat: 41.8, maxLat: 44.15, minLng: -9.78, maxLng: -6.72 },
          },
          {
            name: 'Islas Baleares',
            path: 'europe/spain/islas-baleares',
            bounds: { minLat: 38.05, maxLat: 40.71, minLng: 0.61, maxLng: 4.94 },
          },
          {
            name: 'La Rioja',
            path: 'europe/spain/la-rioja',
            bounds: { minLat: 41.91, maxLat: 42.65, minLng: -3.15, maxLng: -1.67 },
          },
          {
            name: 'Madrid',
            path: 'europe/spain/madrid',
            bounds: { minLat: 39.88, maxLat: 41.17, minLng: -4.59, maxLng: -3.05 },
          },
          {
            name: 'Melilla',
            path: 'europe/spain/melilla',
            bounds: { minLat: 35.26, maxLat: 35.33, minLng: -2.98, maxLng: -2.9 },
          },
          {
            name: 'Murcia',
            path: 'europe/spain/murcia',
            bounds: { minLat: 37.11, maxLat: 38.77, minLng: -2.36, maxLng: -0.24 },
          },
          {
            name: 'Navarra',
            path: 'europe/spain/navarra',
            bounds: { minLat: 41.9, maxLat: 43.32, minLng: -2.51, maxLng: -0.71 },
          },
          {
            name: 'País Vasco',
            path: 'europe/spain/pais-vasco',
            bounds: { minLat: 42.46, maxLat: 43.75, minLng: -3.46, maxLng: -1.66 },
          },
          {
            name: 'Valencia',
            path: 'europe/spain/valencia',
            bounds: { minLat: 37.84, maxLat: 40.8, minLng: -1.54, maxLng: 1.69 },
          },
        ],
      },
      {
        name: 'Sweden',
        path: 'europe/sweden',
        bounds: { minLat: 55.02, maxLat: 69.07, minLng: 10.54, maxLng: 24.23 },
      },
      {
        name: 'Switzerland',
        path: 'europe/switzerland',
        bounds: { minLat: 45.81, maxLat: 47.82, minLng: 5.95, maxLng: 10.5 },
      },
      {
        name: 'Turkey',
        path: 'europe/turkey',
        bounds: { minLat: 35.71, maxLat: 43.08, minLng: 25.52, maxLng: 44.86 },
      },
      {
        name: 'Ukraine',
        path: 'europe/ukraine',
        bounds: { minLat: 44, maxLat: 52.39, minLng: 22.13, maxLng: 40.24 },
      },
      {
        name: 'United Kingdom',
        path: 'europe/united-kingdom',
        bounds: { minLat: 49.41, maxLat: 61.14, minLng: -14.86, maxLng: 2.65 },
        children: [
          {
            name: 'Bermuda',
            path: 'europe/united-kingdom/bermuda',
            bounds: { minLat: 32.02, maxLat: 32.63, minLng: -65.21, maxLng: -64.39 },
          },
          {
            name: 'England',
            path: 'europe/united-kingdom/england',
            bounds: { minLat: 49.57, maxLat: 56.07, minLng: -7.11, maxLng: 2.25 },
          },
          {
            name: 'Falkland Islands',
            path: 'europe/united-kingdom/falklands',
            bounds: { minLat: -53.41, maxLat: -50.67, minLng: -62.21, maxLng: -56.44 },
          },
          {
            name: 'Scotland',
            path: 'europe/united-kingdom/scotland',
            bounds: { minLat: 54.54, maxLat: 61.14, minLng: -14.87, maxLng: 0.22 },
          },
          {
            name: 'Wales',
            path: 'europe/united-kingdom/wales',
            bounds: { minLat: 51.03, maxLat: 53.77, minLng: -6.19, maxLng: -2.64 },
          },
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // NORTH AMERICA
  // ─────────────────────────────────────────────────────────────────────────
  {
    name: 'North America',
    path: 'north-america',
    children: [
      {
        name: 'Canada',
        path: 'north-america/canada',
        bounds: { minLat: 41.66, maxLat: 85.05, minLng: -141.78, maxLng: -44.17 },
        children: [
          {
            name: 'Alberta',
            path: 'north-america/canada/alberta',
            bounds: { minLat: 48.99, maxLat: 60.01, minLng: -120.01, maxLng: -110 },
          },
          {
            name: 'British Columbia',
            path: 'north-america/canada/british-columbia',
            bounds: { minLat: 46.41, maxLat: 60.01, minLng: -141.78, maxLng: -114.04 },
          },
          {
            name: 'Manitoba',
            path: 'north-america/canada/manitoba',
            bounds: { minLat: 48.99, maxLat: 60.01, minLng: -102.02, maxLng: -88.12 },
          },
          {
            name: 'New Brunswick',
            path: 'north-america/canada/new-brunswick',
            bounds: { minLat: 44.19, maxLat: 48.39, minLng: -69.06, maxLng: -62.88 },
          },
          {
            name: 'Newfoundland and Labrador',
            path: 'north-america/canada/newfoundland-and-labrador',
            bounds: { minLat: 44.45, maxLat: 60.51, minLng: -67.88, maxLng: -44.17 },
          },
          {
            name: 'Northwest Territories',
            path: 'north-america/canada/northwest-territories',
            bounds: { minLat: 59.98, maxLat: 81.66, minLng: -136.7, maxLng: -101.97 },
          },
          {
            name: 'Nova Scotia',
            path: 'north-america/canada/nova-scotia',
            bounds: { minLat: 42.1, maxLat: 47.9, minLng: -67.25, maxLng: -58.22 },
          },
          {
            name: 'Nunavut',
            path: 'north-america/canada/nunavut',
            bounds: { minLat: 51.12, maxLat: 84.96, minLng: -120.74, maxLng: -53.26 },
          },
          {
            name: 'Ontario',
            path: 'north-america/canada/ontario',
            bounds: { minLat: 41.66, maxLat: 57.51, minLng: -95.16, maxLng: -74.3 },
          },
          {
            name: 'Prince Edward Island',
            path: 'north-america/canada/prince-edward-island',
            bounds: { minLat: 45.82, maxLat: 47.69, minLng: -64.61, maxLng: -61.24 },
          },
          {
            name: 'Quebec',
            path: 'north-america/canada/quebec',
            bounds: { minLat: 44.98, maxLat: 62.63, minLng: -79.85, maxLng: -57.08 },
          },
          {
            name: 'Saskatchewan',
            path: 'north-america/canada/saskatchewan',
            bounds: { minLat: 48.98, maxLat: 60.01, minLng: -110.01, maxLng: -101.36 },
          },
          {
            name: 'Yukon',
            path: 'north-america/canada/yukon',
            bounds: { minLat: 59.99, maxLat: 70.17, minLng: -141.24, maxLng: -123.8 },
          },
        ],
      },
      {
        name: 'Greenland',
        path: 'north-america/greenland',
        bounds: { minLat: 58.67, maxLat: 84.45, minLng: -75.39, maxLng: -9.45 },
      },
      {
        name: 'Mexico',
        path: 'north-america/mexico',
        bounds: { minLat: 9.45, maxLat: 32.73, minLng: -132.5, maxLng: -85.49 },
      },
      {
        name: 'United States of America',
        path: 'north-america/us',
        bounds: { minLat: 17.9, maxLat: 71.4, minLng: -168.0, maxLng: -65.6 },
        children: [
          {
            name: 'Alabama',
            path: 'north-america/us/alabama',
            bounds: { minLat: 29.95, maxLat: 35.01, minLng: -88.49, maxLng: -84.88 },
          },
          {
            name: 'Alaska',
            path: 'north-america/us/alaska',
            bounds: { minLat: 51.2, maxLat: 71.4, minLng: -168.0, maxLng: -130.0 },
          },
          {
            name: 'Arizona',
            path: 'north-america/us/arizona',
            bounds: { minLat: 31.32, maxLat: 37.01, minLng: -114.83, maxLng: -109.04 },
          },
          {
            name: 'Arkansas',
            path: 'north-america/us/arkansas',
            bounds: { minLat: 33, maxLat: 36.52, minLng: -94.63, maxLng: -89.63 },
          },
          {
            name: 'California',
            path: 'north-america/us/california',
            bounds: { minLat: 32.48, maxLat: 42.02, minLng: -125.9, maxLng: -114.12 },
          },
          {
            name: 'Colorado',
            path: 'north-america/us/colorado',
            bounds: { minLat: 36.98, maxLat: 41.01, minLng: -109.07, maxLng: -102.03 },
          },
          {
            name: 'Connecticut',
            path: 'north-america/us/connecticut',
            bounds: { minLat: 40.96, maxLat: 42.06, minLng: -73.73, maxLng: -71.78 },
          },
          {
            name: 'Delaware',
            path: 'north-america/us/delaware',
            bounds: { minLat: 38.45, maxLat: 39.85, minLng: -75.79, maxLng: -74.98 },
          },
          {
            name: 'District of Columbia',
            path: 'north-america/us/district-of-columbia',
            bounds: { minLat: 38.79, maxLat: 39, minLng: -77.13, maxLng: -76.9 },
          },
          {
            name: 'Florida',
            path: 'north-america/us/florida',
            bounds: { minLat: 24.2, maxLat: 31.01, minLng: -88.47, maxLng: -79.43 },
          },
          {
            name: 'Georgia',
            path: 'north-america/us/georgia',
            bounds: { minLat: 30.35, maxLat: 35.01, minLng: -85.61, maxLng: -80.74 },
          },
          {
            name: 'Hawaii',
            path: 'north-america/us/hawaii',
            bounds: { minLat: 15.92, maxLat: 29.03, minLng: -179.6, maxLng: -142.65 },
          },
          {
            name: 'Idaho',
            path: 'north-america/us/idaho',
            bounds: { minLat: 41.98, maxLat: 49.01, minLng: -117.25, maxLng: -111.04 },
          },
          {
            name: 'Illinois',
            path: 'north-america/us/illinois',
            bounds: { minLat: 36.96, maxLat: 42.51, minLng: -91.52, maxLng: -87.49 },
          },
          {
            name: 'Indiana',
            path: 'north-america/us/indiana',
            bounds: { minLat: 37.76, maxLat: 41.77, minLng: -88.11, maxLng: -84.78 },
          },
          {
            name: 'Iowa',
            path: 'north-america/us/iowa',
            bounds: { minLat: 40.37, maxLat: 43.51, minLng: -96.65, maxLng: -90.13 },
          },
          {
            name: 'Kansas',
            path: 'north-america/us/kansas',
            bounds: { minLat: 36.99, maxLat: 40.01, minLng: -102.06, maxLng: -94.58 },
          },
          {
            name: 'Kentucky',
            path: 'north-america/us/kentucky',
            bounds: { minLat: 36.49, maxLat: 39.15, minLng: -89.59, maxLng: -81.95 },
          },
          {
            name: 'Louisiana',
            path: 'north-america/us/louisiana',
            bounds: { minLat: 28.14, maxLat: 33.03, minLng: -94.05, maxLng: -88.66 },
          },
          {
            name: 'Maine',
            path: 'north-america/us/maine',
            bounds: { minLat: 42.85, maxLat: 47.47, minLng: -71.09, maxLng: -66.87 },
          },
          {
            name: 'Maryland',
            path: 'north-america/us/maryland',
            bounds: { minLat: 37.88, maxLat: 39.73, minLng: -79.49, maxLng: -74.95 },
          },
          {
            name: 'Massachusetts',
            path: 'north-america/us/massachusetts',
            bounds: { minLat: 40.88, maxLat: 42.89, minLng: -73.52, maxLng: -68.73 },
          },
          {
            name: 'Michigan',
            path: 'north-america/us/michigan',
            bounds: { minLat: 41.69, maxLat: 48.36, minLng: -90.42, maxLng: -82.06 },
          },
          {
            name: 'Minnesota',
            path: 'north-america/us/minnesota',
            bounds: { minLat: 43.49, maxLat: 49.41, minLng: -97.25, maxLng: -89.48 },
          },
          {
            name: 'Mississippi',
            path: 'north-america/us/mississippi',
            bounds: { minLat: 30.04, maxLat: 35.01, minLng: -91.66, maxLng: -88.09 },
          },
          {
            name: 'Missouri',
            path: 'north-america/us/missouri',
            bounds: { minLat: 35.99, maxLat: 40.62, minLng: -95.78, maxLng: -89.08 },
          },
          {
            name: 'Montana',
            path: 'north-america/us/montana',
            bounds: { minLat: 44.35, maxLat: 49.01, minLng: -116.06, maxLng: -104.03 },
          },
          {
            name: 'Nebraska',
            path: 'north-america/us/nebraska',
            bounds: { minLat: 40, maxLat: 43.01, minLng: -104.06, maxLng: -95.3 },
          },
          {
            name: 'Nevada',
            path: 'north-america/us/nevada',
            bounds: { minLat: 35, maxLat: 42.01, minLng: -120.01, maxLng: -114.03 },
          },
          {
            name: 'New Hampshire',
            path: 'north-america/us/new-hampshire',
            bounds: { minLat: 42.69, maxLat: 45.32, minLng: -72.56, maxLng: -70.48 },
          },
          {
            name: 'New Jersey',
            path: 'north-america/us/new-jersey',
            bounds: { minLat: 38.75, maxLat: 41.36, minLng: -75.58, maxLng: -73.67 },
          },
          {
            name: 'New Mexico',
            path: 'north-america/us/new-mexico',
            bounds: { minLat: 31.33, maxLat: 37.01, minLng: -109.06, maxLng: -102.99 },
          },
          {
            name: 'New York',
            path: 'north-america/us/new-york',
            bounds: { minLat: 40.43, maxLat: 45.02, minLng: -79.77, maxLng: -71.66 },
          },
          {
            name: 'North Carolina',
            path: 'north-america/us/north-carolina',
            bounds: { minLat: 33.12, maxLat: 36.59, minLng: -84.33, maxLng: -73.73 },
          },
          {
            name: 'North Dakota',
            path: 'north-america/us/north-dakota',
            bounds: { minLat: 45.93, maxLat: 49.02, minLng: -104.06, maxLng: -96.55 },
          },
          {
            name: 'Ohio',
            path: 'north-america/us/ohio',
            bounds: { minLat: 38.4, maxLat: 42.34, minLng: -84.83, maxLng: -80.5 },
          },
          {
            name: 'Oklahoma',
            path: 'north-america/us/oklahoma',
            bounds: { minLat: 33.61, maxLat: 37.01, minLng: -103.01, maxLng: -94.42 },
          },
          {
            name: 'Oregon',
            path: 'north-america/us/oregon',
            bounds: { minLat: 41.96, maxLat: 46.31, minLng: -126.39, maxLng: -116.45 },
          },
          {
            name: 'Pennsylvania',
            path: 'north-america/us/pennsylvania',
            bounds: { minLat: 39.66, maxLat: 42.52, minLng: -80.53, maxLng: -74.68 },
          },
          {
            name: 'Puerto Rico',
            path: 'north-america/us/puerto-rico',
            bounds: { minLat: 17.51, maxLat: 18.82, minLng: -68.32, maxLng: -65.09 },
          },
          {
            name: 'Rhode Island',
            path: 'north-america/us/rhode-island',
            bounds: { minLat: 40.99, maxLat: 42.02, minLng: -71.92, maxLng: -71.06 },
          },
          {
            name: 'South Carolina',
            path: 'north-america/us/south-carolina',
            bounds: { minLat: 32.02, maxLat: 35.22, minLng: -83.36, maxLng: -78.51 },
          },
          {
            name: 'South Dakota',
            path: 'north-america/us/south-dakota',
            bounds: { minLat: 42.47, maxLat: 45.95, minLng: -104.06, maxLng: -96.43 },
          },
          {
            name: 'Tennessee',
            path: 'north-america/us/tennessee',
            bounds: { minLat: 34.98, maxLat: 36.69, minLng: -90.32, maxLng: -81.64 },
          },
          {
            name: 'Texas',
            path: 'north-america/us/texas',
            bounds: { minLat: 25.69, maxLat: 36.53, minLng: -106.65, maxLng: -93.01 },
          },
          {
            name: 'US Virgin Islands',
            path: 'north-america/us/us-virgin-islands',
            bounds: { minLat: 17.28, maxLat: 18.49, minLng: -65.18, maxLng: -63.95 },
          },
          {
            name: 'Utah',
            path: 'north-america/us/utah',
            bounds: { minLat: 36.99, maxLat: 42.01, minLng: -114.06, maxLng: -109.03 },
          },
          {
            name: 'Vermont',
            path: 'north-america/us/vermont',
            bounds: { minLat: 42.72, maxLat: 45.03, minLng: -73.44, maxLng: -71.46 },
          },
          {
            name: 'Virginia',
            path: 'north-america/us/virginia',
            bounds: { minLat: 36.53, maxLat: 39.47, minLng: -83.68, maxLng: -74.29 },
          },
          {
            name: 'Washington',
            path: 'north-america/us/washington',
            bounds: { minLat: 45.53, maxLat: 49.01, minLng: -126.75, maxLng: -116.91 },
          },
          {
            name: 'West Virginia',
            path: 'north-america/us/west-virginia',
            bounds: { minLat: 37.19, maxLat: 40.65, minLng: -82.65, maxLng: -77.71 },
          },
          {
            name: 'Wisconsin',
            path: 'north-america/us/wisconsin',
            bounds: { minLat: 42.48, maxLat: 47.42, minLng: -92.9, maxLng: -86.2 },
          },
          {
            name: 'Wyoming',
            path: 'north-america/us/wyoming',
            bounds: { minLat: 40.98, maxLat: 45.02, minLng: -111.06, maxLng: -103.94 },
          },
        ],
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // RUSSIAN FEDERATION (special: root-level on Geofabrik, not under a continent)
  // Also cross-listed under Europe above.
  // ─────────────────────────────────────────────────────────────────────────
  {
    name: 'Russian Federation',
    path: 'russia',
    bounds: { minLat: 41.0, maxLat: 81.9, minLng: 19.6, maxLng: 180.0 },
    children: [
      {
        name: 'Central Federal District',
        path: 'russia/central-fed-district',
        bounds: { minLat: 49.5, maxLat: 59.66, minLng: 30.69, maxLng: 47.68 },
      },
      {
        name: 'Crimean Federal District',
        path: 'russia/crimean-fed-district',
        bounds: { minLat: 44.13, maxLat: 46.29, minLng: 32.15, maxLng: 36.69 },
      },
      {
        name: 'Far Eastern Federal District',
        path: 'russia/far-eastern-fed-district',
        bounds: { minLat: 42.0, maxLat: 72.0, minLng: 131.0, maxLng: 180.0 },
      },
      {
        name: 'North Caucasus Federal District',
        path: 'russia/north-caucasus-fed-district',
        bounds: { minLat: 41.13, maxLat: 46.24, minLng: 40.67, maxLng: 48.87 },
      },
      {
        name: 'Northwestern Federal District',
        path: 'russia/northwestern-fed-district',
        bounds: { minLat: 54.31, maxLat: 82.55, minLng: 19.4, maxLng: 72.63 },
      },
      {
        name: 'Siberian Federal District',
        path: 'russia/siberian-fed-district',
        bounds: { minLat: 49.02, maxLat: 81.89, minLng: 70.27, maxLng: 147.72 },
      },
      {
        name: 'South Federal District',
        path: 'russia/south-fed-district',
        bounds: { minLat: 43.18, maxLat: 51.26, minLng: 36.52, maxLng: 49.94 },
      },
      {
        name: 'Ural Federal District',
        path: 'russia/ural-fed-district',
        bounds: { minLat: 51.82, maxLat: 75.02, minLng: 57.04, maxLng: 86.1 },
      },
      {
        name: 'Volga Federal District',
        path: 'russia/volga-fed-district',
        bounds: { minLat: 49.75, maxLat: 61.72, minLng: 41.72, maxLng: 61.74 },
      },
      {
        name: 'Kaliningrad',
        path: 'russia/kaliningrad',
        bounds: { minLat: 54.31, maxLat: 55.39, minLng: 19.4, maxLng: 22.89 },
      },
    ],
  },

  // ─────────────────────────────────────────────────────────────────────────
  // SOUTH AMERICA
  // ─────────────────────────────────────────────────────────────────────────
  {
    name: 'South America',
    path: 'south-america',
    children: [
      {
        name: 'Argentina',
        path: 'south-america/argentina',
        bounds: { minLat: -55.69, maxLat: -21.72, minLng: -73.62, maxLng: -53.63 },
      },
      {
        name: 'Bolivia',
        path: 'south-america/bolivia',
        bounds: { minLat: -22.93, maxLat: -9.63, minLng: -69.66, maxLng: -57.43 },
      },
      {
        name: 'Brazil',
        path: 'south-america/brazil',
        bounds: { minLat: -35.47, maxLat: 5.53, minLng: -74.03, maxLng: -27.67 },
      },
      {
        name: 'Chile',
        path: 'south-america/chile',
        bounds: { minLat: -58.46, maxLat: -17.45, minLng: -113.23, maxLng: -65.51 },
      },
      {
        name: 'Colombia',
        path: 'south-america/colombia',
        bounds: { minLat: -4.26, maxLat: 16.42, minLng: -83.24, maxLng: -66.81 },
      },
      {
        name: 'Ecuador',
        path: 'south-america/ecuador',
        bounds: { minLat: -5.03, maxLat: 2.85, minLng: -93.57, maxLng: -75.16 },
      },
      {
        name: 'Guyana',
        path: 'south-america/guyana',
        bounds: { minLat: 1.14, maxLat: 9.19, minLng: -61.43, maxLng: -56.42 },
      },
      {
        name: 'Paraguay',
        path: 'south-america/paraguay',
        bounds: { minLat: -27.66, maxLat: -19.24, minLng: -62.7, maxLng: -54.2 },
      },
      {
        name: 'Peru',
        path: 'south-america/peru',
        bounds: { minLat: -20.31, maxLat: 0.07, minLng: -86.03, maxLng: -68.55 },
      },
      {
        name: 'Suriname',
        path: 'south-america/suriname',
        bounds: { minLat: 1.81, maxLat: 7.77, minLng: -58.09, maxLng: -53.32 },
      },
      {
        name: 'Uruguay',
        path: 'south-america/uruguay',
        bounds: { minLat: -36.25, maxLat: -30.07, minLng: -58.53, maxLng: -52.77 },
      },
      {
        name: 'Venezuela',
        path: 'south-america/venezuela',
        bounds: { minLat: 0.62, maxLat: 15.97, minLng: -73.39, maxLng: -59.51 },
      },
    ],
  },
];

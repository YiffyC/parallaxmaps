/**
 * Adds the congestion-only traffic raster (orange / red roads, served by the
 * local tile server) to a MapLibre style JSON, under the first symbol layer so
 * labels stay readable. Used for the CarPlay map, whose style is pushed as
 * JSON; the phone map mounts `TrafficOverlay` instead.
 *
 * Returns the input unchanged when the template is missing or the JSON does
 * not parse, or when the overlay is already there.
 */
export const TRAFFIC_OVERLAY_SOURCE_ID = 'polaris-traffic-congestion';

export function withTrafficOverlay(
  styleJson: string,
  tileTemplate: string | null,
  zoom: { min: number; max: number } = { min: 6, max: 14 },
): string {
  if (!tileTemplate) return styleJson;
  let style: { sources?: Record<string, unknown>; layers?: Array<{ id?: string; type?: string }> };
  try {
    style = JSON.parse(styleJson);
  } catch {
    return styleJson;
  }
  if (!style || !Array.isArray(style.layers)) return styleJson;
  if (style.sources?.[TRAFFIC_OVERLAY_SOURCE_ID]) return styleJson;
  style.sources = {
    ...(style.sources ?? {}),
    [TRAFFIC_OVERLAY_SOURCE_ID]: {
      type: 'raster',
      tiles: [tileTemplate],
      tileSize: 256,
      minzoom: zoom.min,
      maxzoom: zoom.max,
    },
  };
  const layer = {
    id: `${TRAFFIC_OVERLAY_SOURCE_ID}-layer`,
    type: 'raster',
    source: TRAFFIC_OVERLAY_SOURCE_ID,
    paint: { 'raster-opacity': 0.85 },
  };
  const firstSymbol = style.layers.findIndex((l) => l?.type === 'symbol');
  if (firstSymbol < 0) style.layers.push(layer);
  else style.layers.splice(firstSymbol, 0, layer);
  return JSON.stringify(style);
}

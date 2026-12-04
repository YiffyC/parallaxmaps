/**
 * Fraction of the screen height kept clear above the map centre in the
 * navigation follow camera (the puck sits at 0.5 + TOP_PADDING / 2 of the screen height).
 */
export const NAVIGATION_CAMERA_TOP_PADDING = 0.32;

/**
 * Follow-camera padding. With a bottom sheet covering `coverFraction` of the
 * screen, MapLibre centres the puck in the band between the top padding and
 * the sheet: 75 % down the visible map, so the route ahead stays in view.
 */
export function navigationCameraPadding(
  screenHeight: number,
  coverFraction?: number,
): { paddingTop: number; paddingBottom: number; paddingLeft: number; paddingRight: number } {
  const cover =
    coverFraction != null && Number.isFinite(coverFraction)
      ? Math.min(Math.max(coverFraction, 0), 0.8)
      : 0;
  if (cover === 0) {
    return {
      paddingTop: screenHeight * NAVIGATION_CAMERA_TOP_PADDING,
      paddingBottom: 0,
      paddingLeft: 0,
      paddingRight: 0,
    };
  }
  return {
    paddingTop: screenHeight * (1 - cover) * 0.5,
    paddingBottom: screenHeight * cover,
    paddingLeft: 0,
    paddingRight: 0,
  };
}

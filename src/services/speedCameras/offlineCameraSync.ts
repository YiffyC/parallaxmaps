import { getDownloadedRegions } from '../regions/regionRepository';
import { useSettingsStore } from '../../stores/settingsStore';
import {
  deleteAllOfflineCameras,
  deleteRegionCameras,
  downloadCamerasForRegions,
  downloadRegionCameras,
  loadOfflineCameraPacks,
  packCovers,
  type OfflineCameraPack,
  type RegionLike,
} from './offlineCameraStore';

/**
 * Keeps the stored camera packs in step with the "store offline" setting and
 * with the downloaded regions.
 */

/**
 * Turn offline storage on (downloads the packs of every downloaded region) or
 * off (deletes every stored pack). Returns the download tally when enabling.
 */
export async function setOfflineSpeedCamerasEnabled(
  enabled: boolean,
): Promise<{ stored: number; failed: number } | null> {
  useSettingsStore.getState().setSpeedCameraOfflineEnabled(enabled);
  if (!enabled) {
    await deleteAllOfflineCameras();
    return null;
  }
  const regions = await getDownloadedRegions();
  return downloadCamerasForRegions(regions);
}

/** A region pack finished downloading: store its cameras when opted in. */
export function onRegionDownloaded(region: RegionLike): void {
  if (!useSettingsStore.getState().speedCameraOfflineEnabled) return;
  downloadRegionCameras(region).catch(() => {
    // Logged by the store; the regions screen offers a retry.
  });
}

/** A region was deleted: its cameras go with it. */
export function onRegionDeleted(regionId: string): void {
  deleteRegionCameras(regionId).catch(() => {});
}

/**
 * Store the packs a downloaded region is still missing.
 *
 * A pack is fetched once, right after its region downloads; when Overpass is
 * down at that moment (it often is) the region simply never gets one, and
 * nothing retried. A region already inside a stored pack (a whole-country pack,
 * say) is left alone. Returns the ids it stored.
 */
export async function storeMissingCameraPacks(
  deps: {
    enabled?: () => boolean;
    regions?: () => Promise<RegionLike[]>;
    packs?: () => Promise<OfflineCameraPack[]>;
    download?: (region: RegionLike) => Promise<unknown>;
  } = {},
): Promise<string[]> {
  const enabled = deps.enabled ?? (() => useSettingsStore.getState().speedCameraOfflineEnabled);
  if (!enabled()) return [];
  const regions = await (deps.regions ?? getDownloadedRegions)();
  const packs = await (deps.packs ?? loadOfflineCameraPacks)();
  const download = deps.download ?? ((region: RegionLike) => downloadRegionCameras(region));

  const stored: string[] = [];
  for (const region of regions) {
    const { minLat, maxLat, minLng, maxLng } = region.bounds;
    const centre: [number, number] = [(minLng + maxLng) / 2, (minLat + maxLat) / 2];
    const covered = packs.some((pack) => pack.regionId === region.id || packCovers(pack, centre));
    if (covered) continue;
    try {
      await download(region);
      stored.push(region.id);
    } catch {
      // Logged by the store; tried again next launch.
    }
  }
  return stored;
}

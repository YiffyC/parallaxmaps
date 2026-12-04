import { getDownloadedRegions } from '../regions/regionRepository';
import { useSettingsStore } from '../../stores/settingsStore';
import {
  deleteAllOfflineCameras,
  deleteRegionCameras,
  downloadCamerasForRegions,
  downloadRegionCameras,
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

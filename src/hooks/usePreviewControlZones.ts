import { useEffect } from 'react';
import { useSettingsStore } from '../stores/settingsStore';
import { useTrafficStore } from '../stores/trafficStore';
import { decodePolyline } from '../utils/polyline';
import { sharedSpeedCameraCache } from '../services/speedCameras/cameraFetcher';
import { buildControlZones, controlZoneLines } from '../services/speedCameras/controlZones';

/**
 * Control zones on the route being previewed (before Go), published in full to
 * `trafficStore.previewControlZoneLines` for the map. No banner, no voice:
 * those belong to the active trip (`useSpeedControlZones`).
 *
 * Pass the preview geometry, or undefined when no preview is shown. Cameras go
 * into the shared corridor cache, so starting that route fetches nothing new.
 */
export function usePreviewControlZones(geometry: string | undefined): void {
  const settingEnabled = useSettingsStore((s) => s.speedCheckZonesEnabled);

  useEffect(() => {
    const store = useTrafficStore.getState();
    store.setPreviewControlZoneLines([]);
    if (!geometry || !settingEnabled) return;

    const route = decodePolyline(geometry);
    if (route.length < 2) return;

    let current = true;
    const cache = sharedSpeedCameraCache();
    void cache.camerasFor(route).then((cameras) => {
      if (!current) return;
      const zones = buildControlZones(route, cameras);
      console.log(
        `[SpeedZones] preview: ${cameras.length} cameras in corridor, ${zones.length} zones on route, ${cache.requests} requests, ${cache.offlineSamples} offline samples`,
      );
      useTrafficStore.getState().setPreviewControlZoneLines(controlZoneLines(route, zones, 0));
    });
    return () => {
      current = false;
      useTrafficStore.getState().setPreviewControlZoneLines([]);
    };
  }, [geometry, settingEnabled]);
}

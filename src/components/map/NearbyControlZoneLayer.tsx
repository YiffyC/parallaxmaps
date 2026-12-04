import React, { useMemo, useSyncExternalStore } from 'react';
import MapLibreGL from '@maplibre/maplibre-react-native';
import { nearbyZoneSession } from '../../services/speedCameras/nearbyZoneSession';
import { CONTROL_ZONE_COLOR } from '../../services/carplay/carPlayTrafficRanges';

const subscribe = (listener: () => void) => nearbyZoneSession.subscribe(listener);
const getLines = () => nearbyZoneSession.getLines();

/**
 * Speed-check zones around the user (violet), with or without a trip. A trip
 * also paints its own zones on the route ribbon (`SpeedControlZoneLayer`).
 */
export function NearbyControlZoneLayer() {
  const lines = useSyncExternalStore(subscribe, getLines);
  const shape = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: lines.map((coordinates) => ({
        type: 'Feature' as const,
        properties: {},
        geometry: { type: 'LineString' as const, coordinates },
      })),
    }),
    [lines],
  );
  return (
    <MapLibreGL.ShapeSource id="nearby-speed-zones" shape={shape}>
      <MapLibreGL.LineLayer
        id="nearby-speed-zones-line"
        style={{
          lineColor: CONTROL_ZONE_COLOR,
          lineWidth: ['interpolate', ['linear'], ['zoom'], 10, 3, 14, 6, 17, 10] as any,
          lineCap: 'round',
          lineJoin: 'round',
          lineOpacity: 0.85,
        }}
      />
    </MapLibreGL.ShapeSource>
  );
}

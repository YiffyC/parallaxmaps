import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import MapLibreGL from '@maplibre/maplibre-react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTrafficStore } from '../../stores/trafficStore';
import { useTheme } from '../../contexts/ThemeContext';
import { nav } from '../../constants/theme';
import { buildRibbon } from './routeRibbon';

/**
 * Speed-camera control zones drawn over the route ribbon in violet, with a
 * badge where each zone begins. Only zone stretches are drawn — the camera
 * position inside a zone is never shown (see `services/speedCameras`).
 *
 * While navigating the lines are the zones still ahead
 * (`trafficStore.controlZoneLines`, from `useSpeedControlZones`); on a route
 * preview they are every zone of the route (`previewControlZoneLines`, from
 * `usePreviewControlZones`). Both are empty with the setting off.
 */
export function SpeedControlZoneLayer({ navigationMode = false }: { navigationMode?: boolean }) {
  const lines = useTrafficStore((s) =>
    navigationMode ? s.controlZoneLines : s.previewControlZoneLines,
  );
  const { isDark } = useTheme();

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

  // Same widths as the route's own line and core bands, so the violet sits
  // exactly on the ribbon instead of looking like a second road.
  const bands = useMemo(
    () =>
      buildRibbon('speed-zone', nav.controlZone, isDark, true, navigationMode).filter(
        (band) => band.id.endsWith('-line') || band.id.endsWith('-core'),
      ),
    [isDark, navigationMode],
  );

  return (
    <>
      <MapLibreGL.ShapeSource id="speed-control-zones" shape={shape as any}>
        {bands.map((band) => (
          <MapLibreGL.LineLayer
            key={band.id}
            id={band.id}
            style={{
              lineColor: band.color as any,
              lineWidth: band.width as any,
              lineCap: 'round',
              lineJoin: 'round',
              lineOpacity: band.opacity,
            }}
          />
        ))}
      </MapLibreGL.ShapeSource>

      {lines.map((line) => (
        <MapLibreGL.MarkerView
          key={`speed-zone-${line[0][0]},${line[0][1]}`}
          coordinate={line[0]}
          anchor={{ x: 0.5, y: 0.5 }}
          allowOverlap
        >
          <View
            style={styles.badge}
            pointerEvents="none"
            accessible={false}
            importantForAccessibility="no"
          >
            <Ionicons name="speedometer" size={14} color="#FFFFFF" />
          </View>
        </MapLibreGL.MarkerView>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  badge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: nav.controlZone,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOpacity: 0.35,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 3,
  },
});

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSettingsStore } from '../../stores/settingsStore';
import { mphToKmh } from '../../utils/units';
import { MAX_FONT_SCALE_DENSE } from '../../constants/a11y';
import { GlassView } from '../common/GlassView';
import { t } from '@/i18n';

interface SpeedBadgesProps {
  /** Posted limit in mph, or null when the road has no limit data. */
  speedLimitMph: number | null;
  /** Current speed in mph, or null when unavailable. */
  speedMph: number | null;
  /** Turns the speed badge red once the driver is over the limit. */
  over: boolean;
  /** Credit for a limit from third-party detections; shown under the sign. */
  attribution?: string;
}

const METER = 56;
const SIGN = 50;

/**
 * Current speed and posted limit, drawn like the CarPlay map
 * (`CurrentSpeedBadge` / `SpeedLimitBadge` in PolarisCarPlayMapView.swift):
 * a round glass badge with the speed and its unit, tinted red past the limit,
 * and the limit sign under it — the Vienna-convention disc (white, red ring)
 * in km/h, the US rectangular plate in mph.
 */
export function SpeedBadges({ speedLimitMph, speedMph, over, attribution }: SpeedBadgesProps) {
  const useMetric = useSettingsStore((s) => s.useMetric);
  const hasLimit = speedLimitMph != null;
  const hasSpeed = speedMph != null && Number.isFinite(speedMph) && speedMph >= 1;
  if (!hasLimit && !hasSpeed) return null;

  const unit = useMetric ? 'km/h' : 'mph';
  const limit = hasLimit ? Math.round(useMetric ? mphToKmh(speedLimitMph) : speedLimitMph) : 0;
  const speed = hasSpeed ? Math.round(useMetric ? mphToKmh(speedMph) : speedMph) : 0;

  return (
    <View style={styles.column} pointerEvents="none">
      {hasSpeed && (
        <View
          style={styles.meterShadow}
          accessibilityRole="text"
          accessibilityLabel={`${t('Current speed')} ${speed} ${unit}${over ? `, ${t('over the speed limit')}` : ''}`}
        >
          <GlassView material="regular" style={styles.meter}>
            {over && <View style={styles.overTint} />}
            <Text style={styles.meterValue} maxFontSizeMultiplier={MAX_FONT_SCALE_DENSE}>
              {speed}
            </Text>
            <Text style={styles.meterUnit} maxFontSizeMultiplier={MAX_FONT_SCALE_DENSE}>
              {unit}
            </Text>
          </GlassView>
        </View>
      )}
      {hasLimit &&
        (useMetric ? (
          <View
            style={styles.disc}
            accessibilityRole="text"
            accessibilityLabel={`${t('Speed limit')} ${limit} ${unit}`}
          >
            <Text
              style={[styles.discValue, limit >= 100 && styles.discValueSmall]}
              maxFontSizeMultiplier={MAX_FONT_SCALE_DENSE}
            >
              {limit}
            </Text>
          </View>
        ) : (
          <View
            style={styles.plate}
            accessibilityRole="text"
            accessibilityLabel={`${t('Speed limit')} ${limit} ${unit}`}
          >
            <Text style={styles.plateCaption} maxFontSizeMultiplier={MAX_FONT_SCALE_DENSE}>
              SPEED{'\n'}LIMIT
            </Text>
            <Text style={styles.plateValue} maxFontSizeMultiplier={MAX_FONT_SCALE_DENSE}>
              {limit}
            </Text>
          </View>
        ))}
      {hasLimit && attribution ? (
        <Text style={styles.attribution} maxFontSizeMultiplier={MAX_FONT_SCALE_DENSE}>
          {attribution}
        </Text>
      ) : null}
    </View>
  );
}

const shadow = {
  shadowColor: '#000',
  shadowOpacity: 0.3,
  shadowRadius: 4,
  shadowOffset: { width: 0, height: 2 },
  elevation: 6,
} as const;

const styles = StyleSheet.create({
  column: {
    alignItems: 'center',
    gap: 8,
  },
  meterShadow: {
    ...shadow,
    borderRadius: METER / 2,
  },
  meter: {
    width: METER,
    height: METER,
    borderRadius: METER / 2,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  overTint: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(255, 59, 48, 0.85)',
  },
  meterValue: {
    color: '#FFFFFF',
    fontSize: 21,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    lineHeight: 24,
  },
  meterUnit: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: 9,
    fontWeight: '600',
    lineHeight: 11,
  },
  disc: {
    ...shadow,
    width: SIGN,
    height: SIGN,
    borderRadius: SIGN / 2,
    backgroundColor: '#FFFFFF',
    borderWidth: SIGN * 0.11,
    borderColor: '#D91A1A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  discValue: {
    color: '#000000',
    fontSize: SIGN * 0.4,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  discValueSmall: {
    fontSize: SIGN * 0.32,
  },
  plate: {
    ...shadow,
    width: 48,
    height: 62,
    borderRadius: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  plateCaption: {
    color: '#000000',
    fontSize: 8,
    fontWeight: '900',
    textAlign: 'center',
    lineHeight: 9,
  },
  plateValue: {
    color: '#000000',
    fontSize: 24,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
    lineHeight: 28,
  },
  attribution: {
    maxWidth: 90,
    color: '#FFFFFF',
    fontSize: 9,
    textAlign: 'center',
    backgroundColor: 'rgba(0,0,0,0.6)',
    borderRadius: 4,
    overflow: 'hidden',
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
});

import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { nav } from '../../constants/theme';
import { formatDistance } from '../../utils/units';
import type { ControlZoneStatus } from '../../services/speedCameras/controlZones';
import { controlZoneText } from '../../services/speedCameras/controlZoneText';

/**
 * Banner for a speed-camera control zone: the distance to it while
 * approaching, the distance left while inside. It never shows where the camera
 * is within the zone.
 */
export function ControlZoneBanner({ status }: { status: ControlZoneStatus | null }) {
  if (!status) return null;

  const wording = controlZoneText();
  const text =
    status.state === 'inside'
      ? wording.inside(formatDistance(status.remainingMeters))
      : wording.approaching(formatDistance(status.distanceToStartMeters));

  return (
    <View style={styles.banner} accessibilityRole="alert" accessibilityLabel={text}>
      <Ionicons name="speedometer" size={16} color={nav.textPrimary} />
      <Text style={styles.text}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    backgroundColor: nav.controlZoneWash,
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  text: {
    color: nav.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
});

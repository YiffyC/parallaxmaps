import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { canVoteOn, voteOnIncident } from '../../services/traffic/incidentExchangeService';
import { PassedIncidentTracker } from '../../services/traffic/incidentVotes';
import { INCIDENT_TYPE_ICONS, INCIDENT_TYPE_LABELS } from '../../services/traffic/incidentWire';
import type { IncidentVoteKind } from '../../services/traffic/incidentVotes';
import { useNavigationTrackingStore } from '../../stores/navigationTrackingStore';
import { useTrafficStore } from '../../stores/trafficStore';
import { nav } from '../../constants/theme';
import type { TrafficIncident } from '../../models/traffic';
import { t } from '@/i18n';

const CHECK_INTERVAL_MS = 2_000;
/** Unanswered, the question goes away: no answer is no vote. */
const VISIBLE_DURATION_MS = 15_000;

/**
 * Once the car has driven past a crowd-reported incident, asks whether it is
 * still there. The answer is a signed vote (incidentVotes.ts): "still there"
 * keeps it alive, two "gone" clear it. Never for our own reports, once per
 * incident.
 */
export function IncidentStillTherePrompt() {
  const [question, setQuestion] = useState<TrafficIncident | null>(null);
  const trackerRef = useRef(new PassedIncidentTracker());
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const check = () => {
      const position = useNavigationTrackingStore.getState().navPosition;
      if (!position) return;
      const passed = trackerRef.current
        .update(position as [number, number], useTrafficStore.getState().incidents)
        .find((incident) => canVoteOn(incident.id));
      if (!passed) return;
      setQuestion(passed);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      hideTimerRef.current = setTimeout(() => setQuestion(null), VISIBLE_DURATION_MS);
    };
    const interval = setInterval(check, CHECK_INTERVAL_MS);
    return () => {
      clearInterval(interval);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, []);

  if (!question) return null;

  const answer = (kind: IncidentVoteKind) => {
    void Haptics.selectionAsync().catch(() => {});
    void voteOnIncident(question.id, kind);
    setQuestion(null);
  };
  const label = t(INCIDENT_TYPE_LABELS[question.type]);

  return (
    <View style={styles.banner} accessibilityRole="alert">
      <Ionicons
        name={INCIDENT_TYPE_ICONS[question.type] as never}
        size={16}
        color={nav.textPrimary}
      />
      <Text style={styles.text} numberOfLines={1}>
        {t('{label} still there?', { label })}
      </Text>
      <TouchableOpacity
        style={styles.still}
        onPress={() => answer('still')}
        accessibilityRole="button"
        accessibilityLabel={t('Still there')}
        hitSlop={6}
      >
        <Text style={styles.buttonText}>{t('Still there')}</Text>
      </TouchableOpacity>
      <TouchableOpacity
        style={styles.gone}
        onPress={() => answer('gone')}
        accessibilityRole="button"
        accessibilityLabel={t('Gone')}
        hitSlop={6}
      >
        <Text style={styles.buttonText}>{t('Gone')}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    backgroundColor: nav.surfaceSolid,
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  text: {
    flexShrink: 1,
    color: nav.textPrimary,
    fontSize: 14,
    fontWeight: '700',
  },
  still: {
    backgroundColor: nav.dangerWash,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  gone: {
    backgroundColor: nav.control,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  buttonText: {
    color: nav.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
});

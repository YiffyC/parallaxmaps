/**
 * Route preview card: "For this trip offline: Franche-Comté, Alsace (1.2 GB)".
 *
 * Shown before departure — never while driving — when the previewed route
 * crosses packs that are not on the device. One tap queues them in route
 * order; "Not now" hides the offer for that destination for the session.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { t } from '@/i18n';
import { useThemedStyles, type Theme } from '../../hooks/useThemedStyles';
import { borderRadius, spacing, typography } from '../../constants/theme';
import { useNavigationStore } from '../../stores/navigationStore';
import { useRegionDownloadStore } from '../../stores/regionDownloadStore';
import type { Region } from '../../models/region';
import { getAllRegions } from '../../services/regions/regionRepository';
import { queueRegionDownloads } from '../../services/regions/downloadManager';
import { regionDownloadBytes, regionsForRoute } from '../../services/regions/routeRegions';
import { logDiagnostic } from '../../services/diagnostics/diagnosticsLog';
import { decodePolyline } from '../../utils/polyline';
import { formatBytes } from '../../utils/formatBytes';
import { DownloadProgressBar } from './DownloadProgressBar';

/** Destinations whose offer the user declined this session. */
const declinedDestinations = new Set<string>();

function destinationKey(destination: { lat: number; lng: number } | null): string | null {
  if (!destination) return null;
  return `${destination.lat.toFixed(3)},${destination.lng.toFixed(3)}`;
}

/** Test hook: forget declined destinations. */
export function __resetRouteRegionOfferForTests(): void {
  declinedDestinations.clear();
}

export function RouteRegionOffer() {
  const styles = useThemedStyles(createStyles);
  const geometry = useNavigationStore((s) => s.routePreview?.geometry ?? null);
  const destination = useNavigationStore((s) => s.routePreviewDestination);
  const progressByRegion = useRegionDownloadStore((s) => s.progressByRegion);
  const activeIds = useRegionDownloadStore((s) => s.activeIds);

  const key = destinationKey(destination);
  const [missing, setMissing] = useState<Region[]>([]);
  const [queuedIds, setQueuedIds] = useState<string[]>([]);
  const [declined, setDeclined] = useState(false);

  useEffect(() => {
    setDeclined(key !== null && declinedDestinations.has(key));
  }, [key]);

  useEffect(() => {
    let cancelled = false;
    if (!geometry) {
      setMissing([]);
      return;
    }
    void (async () => {
      try {
        const startedAt = Date.now();
        const coords = decodePolyline(geometry);
        const result = regionsForRoute(coords, await getAllRegions());
        if (cancelled) return;
        setMissing(result.missing);
        logDiagnostic('regions', 'info', 'route regions', {
          missing: result.missing.map((r) => r.id),
          coveredShare: Math.round(result.coveredShare * 100),
          ms: Date.now() - startedAt,
        });
      } catch {
        if (!cancelled) setMissing([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [geometry]);

  // Regions of this offer still downloading or waiting, in route order.
  const pending = useMemo(
    () => queuedIds.filter((id) => activeIds.includes(id) || !progressByRegion[id]),
    [queuedIds, activeIds, progressByRegion],
  );
  const current = pending.find((id) => activeIds.includes(id));

  if (queuedIds.length > 0) {
    if (pending.length === 0) return null;
    return (
      <View style={styles.card} testID="route-region-offer">
        <Text style={styles.title}>
          {t('Downloading maps for this trip ({done}/{total})', {
            done: queuedIds.length - pending.length,
            total: queuedIds.length,
          })}
        </Text>
        {current && progressByRegion[current] ? (
          <DownloadProgressBar progress={progressByRegion[current]} />
        ) : null}
      </View>
    );
  }

  if (declined || missing.length === 0) return null;

  const totalBytes = missing.reduce((sum, r) => sum + regionDownloadBytes(r), 0);
  const names = missing.map((r) => r.name).join(', ');

  return (
    <View style={styles.card} testID="route-region-offer">
      <View style={styles.row}>
        <Ionicons name="cloud-download-outline" size={20} style={styles.icon} />
        <View style={styles.textBlock}>
          <Text style={styles.title}>{t('Maps for this trip offline')}</Text>
          <Text style={styles.body}>
            {totalBytes > 0 ? `${names} · ${formatBytes(totalBytes)}` : names}
          </Text>
        </View>
      </View>
      <View style={styles.actions}>
        <TouchableOpacity
          onPress={() => {
            if (key) declinedDestinations.add(key);
            setDeclined(true);
          }}
          accessibilityRole="button"
          testID="route-region-offer-decline"
        >
          <Text style={styles.secondary}>{t('Not now')}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.primaryButton}
          onPress={() => {
            setQueuedIds(missing.map((r) => r.id));
            logDiagnostic('regions', 'info', 'route regions queued', {
              regionIds: missing.map((r) => r.id),
            });
            queueRegionDownloads(missing);
          }}
          accessibilityRole="button"
          testID="route-region-offer-download"
        >
          <Text style={styles.primaryText}>{t('Download')}</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    card: {
      marginTop: spacing.sm,
      padding: spacing.md,
      borderRadius: borderRadius.md,
      backgroundColor: colors.surface,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    row: { flexDirection: 'row', alignItems: 'flex-start' },
    icon: { color: colors.primary, marginRight: spacing.sm, marginTop: 1 },
    textBlock: { flex: 1 },
    title: { ...typography.body, color: colors.text, fontWeight: '600' },
    body: { ...typography.caption, color: colors.textSecondary, marginTop: 2 },
    actions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      alignItems: 'center',
      marginTop: spacing.sm,
      gap: spacing.md,
    },
    secondary: { ...typography.body, color: colors.textSecondary },
    primaryButton: {
      backgroundColor: colors.primary,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs,
      borderRadius: borderRadius.round,
    },
    primaryText: { ...typography.body, color: '#fff', fontWeight: '600' },
  });

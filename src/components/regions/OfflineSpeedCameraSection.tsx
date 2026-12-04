import React, { useCallback, useEffect, useState } from 'react';
import { runUserInitiatedNetwork } from '../../services/network/networkMode';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { spacing, typography, borderRadius } from '../../constants/theme';
import { useTheme } from '../../contexts/ThemeContext';
import { useThemedStyles, type Theme } from '../../hooks/useThemedStyles';
import { useSettingsStore } from '../../stores/settingsStore';
import {
  COUNTRY_BOUNDS,
  countryPackId,
  countryForRegion,
  downloadCountryCameras,
  homeCountryCode,
  downloadRegionCameras,
  listOfflineCameraPacks,
  type OfflineCameraPackSummary,
  type RegionLike,
} from '../../services/speedCameras/offlineCameraStore';
import { setOfflineSpeedCamerasEnabled } from '../../services/speedCameras/offlineCameraSync';
import { t } from '@/i18n';

interface OfflineSpeedCameraSectionProps {
  /** Regions on disk: each can keep its speed cameras offline. */
  regions: readonly RegionLike[];
  /** Country offered for a whole-country download; defaults to the device region. */
  countryCode?: string | null;
}

/** One line of the section: the whole country, or a downloaded region. */
interface PackRow {
  id: string;
  name: string;
  download: (onProgress: (done: number, total: number) => void) => Promise<unknown>;
}

function formatKb(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Confirm, then turn offline speed cameras off (deletes every stored pack).
 * Shared by this section and the Settings toggle.
 */
export function confirmDisableOfflineSpeedCameras(onDone?: () => void): void {
  Alert.alert(
    t('Delete stored speed check zones?'),
    t('Zones will be fetched online again during your trips.'),
    [
      { text: t('Cancel'), style: 'cancel' },
      {
        text: t('Delete'),
        style: 'destructive',
        onPress: () => {
          void setOfflineSpeedCamerasEnabled(false).finally(() => onDone?.());
        },
      },
    ],
  );
}

/**
 * "Speed check zones" category of the regions screen: the opt-in switch and,
 * once on, one line per downloaded region with its stored cameras.
 */
export function OfflineSpeedCameraSection({
  regions,
  countryCode = homeCountryCode(),
}: OfflineSpeedCameraSectionProps) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const enabled = useSettingsStore((s) => s.speedCameraOfflineEnabled);
  const [packs, setPacks] = useState<Map<string, OfflineCameraPackSummary>>(new Map());
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState<Set<string>>(new Set());
  const [enabling, setEnabling] = useState(false);
  const [progress, setProgress] = useState<Record<string, string>>({});

  const refresh = useCallback(async () => {
    const list = await listOfflineCameraPacks().catch(() => []);
    setPacks(new Map(list.map((p) => [p.regionId, p])));
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, enabled, regions.length]);

  // The device's country first, then the country of every downloaded region:
  // maps of Germany on the phone offer "All of Germany" for its cameras too.
  const countryCodes = [
    ...new Set(
      [countryCode, ...regions.map((r) => countryForRegion(r))].filter(
        (code): code is string => !!code && !!COUNTRY_BOUNDS[code],
      ),
    ),
  ];
  const rows: PackRow[] = [
    ...countryCodes.map((code) => ({
      id: countryPackId(code),
      name: t('All of {country}', { country: t(COUNTRY_BOUNDS[code].name) }),
      download: (onProgress: (done: number, total: number) => void) =>
        runUserInitiatedNetwork(() =>
          downloadCountryCameras(code, (p) => onProgress(p.done, p.total)),
        ),
    })),
    ...regions.map((region) => ({
      id: region.id,
      name: region.name,
      download: () => runUserInitiatedNetwork(() => downloadRegionCameras(region)),
    })),
  ];

  const downloadOne = useCallback(
    async (row: PackRow) => {
      setBusy((prev) => new Set(prev).add(row.id));
      setFailed((prev) => {
        const next = new Set(prev);
        next.delete(row.id);
        return next;
      });
      try {
        await row.download((done, total) =>
          setProgress((prev) => ({ ...prev, [row.id]: `${done}/${total}` })),
        );
      } catch {
        setFailed((prev) => new Set(prev).add(row.id));
      } finally {
        setBusy((prev) => {
          const next = new Set(prev);
          next.delete(row.id);
          return next;
        });
        setProgress((prev) => {
          const next = { ...prev };
          delete next[row.id];
          return next;
        });
        await refresh();
      }
    },
    [refresh],
  );

  const onToggle = useCallback(
    (next: boolean) => {
      if (!next) {
        confirmDisableOfflineSpeedCameras(() => void refresh());
        return;
      }
      setEnabling(true);
      setBusy(new Set(regions.map((r) => r.id)));
      setOfflineSpeedCamerasEnabled(true)
        .then((tally) => {
          if (tally && tally.failed > 0) {
            Alert.alert(
              t('Some zones could not be downloaded'),
              t('Check your connection and tap the refresh button to retry.'),
            );
          }
        })
        .finally(() => {
          setEnabling(false);
          setBusy(new Set());
          void refresh();
        });
    },
    [refresh, regions],
  );

  const totalBytes = [...packs.values()].reduce((sum, p) => sum + p.sizeBytes, 0);

  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{t('Speed check zones')}</Text>
      <View style={styles.row}>
        <View style={styles.info}>
          <Text style={styles.name}>{t('Store offline')}</Text>
          <Text style={styles.subtitle}>
            {t('Keep speed check zones on this device, for trips without network.')}
          </Text>
        </View>
        {enabling ? (
          <ActivityIndicator size="small" color={colors.primary} />
        ) : (
          <Switch
            value={enabled}
            onValueChange={onToggle}
            accessibilityLabel={t('Store speed check zones offline')}
          />
        )}
      </View>

      {enabled && rows.length === 0 && (
        <Text style={styles.hint}>{t('Download a region to store its speed check zones.')}</Text>
      )}

      {enabled &&
        rows.map((region) => {
          const pack = packs.get(region.id);
          const isBusy = busy.has(region.id);
          const detail = isBusy
            ? progress[region.id]
              ? t('Downloading {progress}…', { progress: progress[region.id] })
              : t('Downloading…')
            : failed.has(region.id)
              ? t('Download failed')
              : pack
                ? [
                    t('{count} cameras', { count: pack.cameraCount.toLocaleString() }),
                    formatKb(pack.sizeBytes),
                    t('updated {date}', { date: new Date(pack.fetchedAt).toLocaleDateString() }),
                  ].join(' · ')
                : t('Not downloaded yet');
          return (
            <View key={region.id} style={styles.row}>
              <View style={styles.info}>
                <Text style={styles.name} numberOfLines={1}>
                  {region.name}
                </Text>
                <Text
                  style={[styles.subtitle, failed.has(region.id) && { color: colors.error }]}
                  numberOfLines={1}
                >
                  {detail}
                </Text>
              </View>
              {isBusy ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Pressable
                  style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
                  onPress={() => void downloadOne(region)}
                  accessibilityRole="button"
                  accessibilityLabel={
                    pack
                      ? t('Update speed check zones for {region}', { region: region.name })
                      : t('Download speed check zones for {region}', { region: region.name })
                  }
                  hitSlop={8}
                >
                  <Ionicons
                    name={pack ? 'refresh' : 'download-outline'}
                    size={15}
                    color={colors.primary}
                  />
                </Pressable>
              )}
            </View>
          );
        })}

      {enabled && packs.size > 0 && (
        <Text style={styles.hint}>{t('Total: {size}', { size: formatKb(totalBytes) })}</Text>
      )}
    </View>
  );
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    section: { marginBottom: spacing.xs },
    sectionTitle: {
      ...typography.subtitle,
      color: colors.text,
      marginBottom: spacing.sm,
      marginTop: spacing.md,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.sm + 2,
      backgroundColor: colors.surface,
      borderRadius: borderRadius.md,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: spacing.xs,
    },
    info: { flex: 1 },
    name: { ...typography.body, color: colors.text, fontWeight: '600' },
    subtitle: { ...typography.caption, color: colors.textSecondary, fontSize: 11 },
    hint: { ...typography.caption, color: colors.textSecondary, marginBottom: spacing.xs },
    actionBtn: {
      borderWidth: 1,
      borderColor: colors.primary,
      borderRadius: borderRadius.sm,
      paddingHorizontal: spacing.sm,
      paddingVertical: 4,
    },
    pressed: { opacity: 0.7 },
  });

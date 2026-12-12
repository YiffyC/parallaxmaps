import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { View, Text, StyleSheet, FlatList, Alert, TextInput, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getAllRegions, getRegionById } from '../../services/regions/regionRepository';
import { deleteRegionData } from '../../services/regions/downloadService';
import {
  startBackgroundDownload,
  cancelBackgroundDownload,
  ensureDownloadAppStateHandler,
  queueRegionDownloads,
  clearQueuedDownloads,
  getQueuedDownloadIds,
} from '../../services/regions/downloadManager';
import { useRegionDownloadStore } from '../../stores/regionDownloadStore';
import {
  fetchAndSeedCatalog,
  getCatalogCountryGroups,
} from '../../services/regions/catalogService';
import { countryLabel } from '../../services/regions/countryPacks';
import { formatBytes } from '../../utils/formatBytes';
import { runUserInitiatedNetwork } from '../../services/network/networkMode';
import { orderPacks, filterPacks, downloadedRegions } from '../../services/regions/packOrder';
import { checkForRegionUpdates } from '../../services/regions/updateService';
import { RegionCard } from './RegionCard';
import { DownloadedRegionRow } from './DownloadedRegionRow';
import { CountryPackRow } from './CountryPackRow';
import { DownloadProgressBar } from './DownloadProgressBar';
import { OfflineSpeedCameraSection } from './OfflineSpeedCameraSection';
import { LoadingSpinner } from '../common';
import { spacing, typography, borderRadius } from '../../constants/theme';
import type { Region } from '../../models/region';
import { useTheme } from '../../contexts/ThemeContext';
import { useSettingsStore } from '../../stores/settingsStore';
import { getAnnouncements } from '../../services/relay/relayAnnouncements';
import { t } from '@/i18n';

/**
 * Region catalogue: a shelf of what is already on disk, then a search field over
 * every pack-backed area.
 *
 * Deliberately text-free otherwise — the screen is reached from Settings →
 * Download More Maps, so the user already knows what it is and the old heading,
 * auto-download status line and pack description only pushed the list down.
 */
/** "Mac relay a1b2 is seeding this" or "no relay has announced it yet". */
function describeRelaySeeds(labels: string[] | undefined): string | undefined {
  if (!labels || labels.length === 0) return t('No relay has announced this pack yet.');
  return labels.length === 1
    ? t('Relay {name} has announced it — searching the swarm…', { name: labels[0] })
    : `${labels.length} relays have announced it — searching the swarm…`;
}

export function RegionsContent() {
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  // Developer-only: pin a pack's origin so each can be verified on its own.
  const devMode = useSettingsStore((s) => s.devMode);
  const packSourcePreferences = useSettingsStore((s) => s.packSourcePreferences);
  const setPackSourcePreference = useSettingsStore((s) => s.setPackSourcePreference);
  const [regions, setRegions] = useState<Region[]>([]);
  /**
   * Who says they seed each pack, for the developer P2P source.
   *
   * Refreshed with the region list rather than on every render: announcements arrive
   * on their own schedule and the answer only changes when one does.
   */
  const [relaySeeds, setRelaySeeds] = useState<Record<string, string[]>>({});
  const [staleRegionIds, setStaleRegionIds] = useState<Set<string>>(new Set());
  /** Filter for the pack list: 193 packs are unusable as a plain scroll. */
  const [packQuery, setPackQuery] = useState('');
  /**
   * Every pack-backed area, whatever its state.
   *
   * The list used to exclude downloading and downloaded packs, which made the
   * search lie: typing "new york" while the New York pack was mid-download
   * returned zero results — the pack the user cares about most. The badge on
   * each card carries the state instead.
   */
  const packRegions = useMemo(
    () => orderPacks(regions.filter((r) => (r.assets?.length ?? 0) > 0)),
    [regions],
  );

  const visiblePacks = useMemo(() => filterPacks(packRegions, packQuery), [packRegions, packQuery]);

  /**
   * Everything already on disk, packs and tile-only areas alike, shown on its
   * own shelf above the search so "what have I downloaded" (and deleting it)
   * does not require knowing the name to search for.
   */
  const downloaded = useMemo(() => downloadedRegions(regions), [regions]);

  const [loading, setLoading] = useState(true);
  // Global progress — survives screen unmount + app backgrounding.
  const progressByRegion = useRegionDownloadStore((s) => s.progressByRegion);
  const activeIds = useRegionDownloadStore((s) => s.activeIds);

  /** Bumped when the sequential queue moves, so country rows re-read it. */
  const [queueTick, setQueueTick] = useState(0);

  /**
   * Countries whose sub-region packs can be taken in one tap (France, by its
   * 27 regions). Shown when the search is empty or names the country.
   */
  const countryRows = useMemo(() => {
    void queueTick;
    const byId = new Map(regions.map((r) => [r.id, r]));
    const queued = new Set(getQueuedDownloadIds());
    const active = new Set(activeIds);
    const fold = (text: string) =>
      text
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    const query = fold(packQuery.trim());
    return getCatalogCountryGroups()
      .map((group) => {
        const packs = group.regionIds
          .map((id) => byId.get(id))
          .filter((r): r is Region => !!r && (r.assets?.length ?? 0) > 0);
        const english = countryLabel(group.country);
        const name = t(english);
        const missing = packs.filter((r) => r.downloadStatus !== 'complete');
        return {
          key: group.country,
          name,
          match: !query || fold(name).includes(query) || fold(english).includes(query),
          packs,
          missing,
          downloaded: packs.length - missing.length,
          pending: packs.filter((r) => queued.has(r.id) || active.has(r.id)).length,
          remainingBytes: missing.reduce(
            (sum, r) => sum + (r.assets ?? []).reduce((a, asset) => a + (asset.sizeBytes ?? 0), 0),
            0,
          ),
        };
      })
      .filter((row) => row.match && row.packs.length >= 2);
  }, [regions, packQuery, queueTick, activeIds]);

  const loadRegions = useCallback(async () => {
    setLoading(true);
    try {
      const [data, stale] = await Promise.all([
        getAllRegions(),
        checkForRegionUpdates().catch(() => [] as Region[]),
      ]);
      setRegions(data);
      setStaleRegionIds(new Set(stale.map((r) => r.id)));
    } finally {
      setLoading(false);
    }
  }, []);

  /**
   * Which relays hold which packs, for the P2P source hint.
   *
   * Read from the verified announcements the phone already collects; no extra
   * network calls, and it is the same data the download itself will rely on.
   */
  useEffect(() => {
    if (!devMode) return;
    const collect = () => {
      const byRegion: Record<string, string[]> = {};
      for (const relay of getAnnouncements()) {
        if (relay.paused) continue;
        for (const announced of relay.regions) {
          (byRegion[announced.regionId] ??= []).push(relay.relayPubkey.slice(0, 6));
        }
      }
      setRelaySeeds(byRegion);
    };
    collect();
    const timer = setInterval(collect, 15_000);
    return () => clearInterval(timer);
  }, [devMode]);

  useEffect(() => {
    loadRegions();
    // Opening this screen is the user asking for the pack list: allowed even
    // in the offline network mode.
    runUserInitiatedNetwork(fetchAndSeedCatalog)
      .then(() => loadRegions())
      .catch(() => {
        // Network may be unavailable — silently continue with local data
      });
    // Resume interrupted downloads on foreground (e.g. app was minimized).
    ensureDownloadAppStateHandler((id) => getRegionById(id), loadRegions);
  }, [loadRegions]);

  // Refresh the list whenever all background downloads finish.
  const prevActiveCount = React.useRef(activeIds.length);
  useEffect(() => {
    if (prevActiveCount.current > 0 && activeIds.length === 0) {
      void loadRegions();
    }
    prevActiveCount.current = activeIds.length;
  }, [activeIds.length, loadRegions]);

  const handleDownload = useCallback(
    (region: Region) => {
      // Fire-and-forget into the global manager: navigating away or
      // minimizing no longer cancels — progress lives in the store.
      void startBackgroundDownload(region).then(
        () => loadRegions(),
        (err: unknown) => {
          if (err instanceof Error && err.name !== 'AbortError') {
            Alert.alert(t('Download Failed'), err.message);
          }
          loadRegions();
        },
      );
    },
    [loadRegions],
  );

  const handleCancel = useCallback(
    (region: Region) => {
      cancelBackgroundDownload(region.id);
      loadRegions();
    },
    [loadRegions],
  );

  const handleCountryDownload = useCallback(
    (row: { name: string; missing: Region[]; remainingBytes: number }) => {
      Alert.alert(
        t('Download all of {country}?', { country: row.name }),
        t('{count} regions, {size}. They download one after another; Wi-Fi recommended.', {
          count: String(row.missing.length),
          size: formatBytes(row.remainingBytes),
        }),
        [
          { text: t('Cancel'), style: 'cancel' },
          {
            text: t('Download'),
            onPress: () => {
              queueRegionDownloads(row.missing, () => {
                setQueueTick((n) => n + 1);
                void loadRegions();
              });
              setQueueTick((n) => n + 1);
            },
          },
        ],
      );
    },
    [loadRegions],
  );

  const handleCountryCancel = useCallback(
    (row: { packs: Region[] }) => {
      const ids = row.packs.map((r) => r.id);
      clearQueuedDownloads(ids);
      for (const id of ids) if (activeIds.includes(id)) cancelBackgroundDownload(id);
      setQueueTick((n) => n + 1);
      void loadRegions();
    },
    [activeIds, loadRegions],
  );

  const handleDelete = useCallback(
    (region: Region) => {
      Alert.alert(
        t('Delete Region'),
        t("Delete all offline data for {name}? You'll need to re-download to use it offline.", {
          name: region.name,
        }),
        [
          { text: t('Cancel'), style: 'cancel' },
          {
            text: t('Delete'),
            style: 'destructive',
            onPress: () => {
              deleteRegionData(region.id)
                .then(() => loadRegions())
                .catch((err) =>
                  Alert.alert(
                    t('Delete Failed'),
                    err instanceof Error ? err.message : t('Unknown error'),
                  ),
                );
            },
          },
        ],
      );
    },
    [loadRegions],
  );

  if (loading && regions.length === 0) {
    return (
      <View style={styles.center}>
        <LoadingSpinner size="large" />
      </View>
    );
  }

  // One list for the whole screen: the shelves above the packs used to have
  // their own heights, and with a few downloaded regions, the camera rows and
  // the country rows they left the pack list no height at all — on an iPhone
  // the screen could not be scrolled down to the packs.
  const header = (
    <View>
      {activeIds.map((id) =>
        progressByRegion[id] ? (
          <DownloadProgressBar key={id} progress={progressByRegion[id]} />
        ) : null,
      )}
      {activeIds.length > 0 && (
        <Text style={styles.backgroundHint}>
          {t('Downloading in background — you can switch tabs or minimize the app.')}
        </Text>
      )}

      {downloaded.length > 0 && (
        <View style={styles.downloadedSection}>
          <Text style={styles.sectionTitle}>{t('Downloaded')}</Text>
          {downloaded.map((region) => (
            <DownloadedRegionRow key={region.id} region={region} onDelete={handleDelete} />
          ))}
        </View>
      )}

      <OfflineSpeedCameraSection regions={downloaded} />

      <View
        style={[
          styles.searchContainer,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ]}
      >
        <Ionicons name="search" size={18} color={colors.textSecondary} style={styles.searchIcon} />
        <TextInput
          style={[styles.searchInput, { color: colors.text }]}
          value={packQuery}
          onChangeText={setPackQuery}
          placeholder={t('Search packs...')}
          placeholderTextColor={colors.textSecondary}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          accessibilityLabel={t('Search packs')}
        />
        {packQuery.length > 0 && (
          <Pressable
            onPress={() => setPackQuery('')}
            accessibilityRole="button"
            accessibilityLabel={t('Clear pack search')}
            hitSlop={8}
          >
            <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
          </Pressable>
        )}
      </View>

      {countryRows.length > 0 && <Text style={styles.groupTitle}>{t('Whole countries')}</Text>}
      {countryRows.map((row) => (
        <CountryPackRow
          key={row.key}
          name={row.name}
          total={row.packs.length}
          downloaded={row.downloaded}
          pending={row.pending}
          remainingBytes={row.remainingBytes}
          onDownload={() => handleCountryDownload(row)}
          onCancel={() => handleCountryCancel(row)}
        />
      ))}
      {countryRows.length > 0 && <Text style={styles.groupTitle}>{t('Regions')}</Text>}
    </View>
  );

  return (
    <FlatList
      style={styles.container}
      contentContainerStyle={styles.packList}
      data={visiblePacks}
      keyExtractor={(region) => region.id}
      ListHeaderComponent={header}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      initialNumToRender={8}
      windowSize={7}
      renderItem={({ item: region }) => (
        <RegionCard
          region={region}
          onDownload={handleDownload}
          onCancel={handleCancel}
          onDelete={handleDelete}
          updateAvailable={staleRegionIds.has(region.id)}
          sourceChoice={devMode ? (packSourcePreferences[region.id] ?? 'auto') : undefined}
          relayHint={describeRelaySeeds(relaySeeds[region.id])}
          onChangeSource={
            devMode ? (choice) => setPackSourcePreference(region.id, choice) : undefined
          }
        />
      )}
      ListEmptyComponent={
        <Text style={styles.emptyText}>
          {packQuery.trim()
            ? t('No pack matches “{query}”.', { query: packQuery.trim() })
            : t('No offline packs available yet.')}
        </Text>
      }
    />
  );
}

const createStyles = (colors: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
    section: {
      marginBottom: spacing.md,
    },
    sectionTitle: {
      ...typography.subtitle,
      color: colors.text,
      marginBottom: spacing.sm,
      marginTop: spacing.md,
    },
    /** Shelf of everything already on disk, above the search. */
    downloadedSection: {
      marginBottom: spacing.xs,
    },
    backgroundHint: {
      ...typography.body,
      color: colors.textSecondary,
      fontSize: 12,
      marginBottom: spacing.sm,
    },
    list: { paddingBottom: spacing.xl },
    emptyText: { ...typography.body, color: colors.textSecondary, marginBottom: spacing.md },
    packList: { padding: spacing.lg, paddingBottom: spacing.xl * 2 },
    groupTitle: {
      ...typography.caption,
      color: colors.textSecondary,
      textTransform: 'uppercase',
      marginTop: spacing.xs,
      marginBottom: spacing.xs,
    },
    searchContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: spacing.sm,
      paddingHorizontal: spacing.sm,
      borderRadius: borderRadius.lg,
      borderWidth: 1,
    },
    searchIcon: {
      marginLeft: spacing.xs,
    },
    searchInput: {
      ...typography.body,
      flex: 1,
      paddingHorizontal: spacing.sm,
      paddingVertical: spacing.sm + 2,
    },
  });

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Switch,
  TextInput,
  Linking,
  Alert,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useSettingsStore, type NetworkMode, type ThemeMode } from '../../stores/settingsStore';
import { getNostrTopicCount, isLiveTrafficActive } from '../../services/traffic/topicManager';
import { useMatchPreferenceStore } from '../../stores/matchPreferenceStore';
import { MATCH_DOMAINS } from '../../services/match/matchCatalog';
import { configuredDomains } from '../../services/match/preferenceDocument';
import { useTrafficStore } from '../../stores/trafficStore';
import { summarizeTrafficBreakdown } from '../../services/traffic/trafficCoverage';
import {
  clearPlaceDetailCache,
  countPlaceDetailCache,
} from '../../services/places/placeDetailCache';
import { useOsmAuthStore } from '../../stores/osmAuthStore';
import { Button, SettingsChoiceRow, SettingsGroup, SettingsRow, SFSymbol } from '../common';
import { StreetViewSettings } from './StreetViewSettings';
import {
  derivedPackMirrorBase,
  discoverPackMirrorBase,
  resolvePackMirrorBase,
} from '../../services/regions/packMirrorSource';
import { DashCamSettings } from './DashCamSettings';
import { GuidanceVoiceRow } from './GuidanceVoiceRow';
import { OfflineMapsSection } from './OfflineMapsSection';
import { SettingsSectionNav, type SettingsSection } from './SettingsSectionNav';
import { spacing, typography, iosListGroup } from '../../constants/theme';
import { PRIVACY_POLICY_URL, TERMS_OF_SERVICE_URL } from '../../constants/config';
import { useTheme } from '../../contexts/ThemeContext';
import { isCrashReportingEnabled, sendTestError } from '../../services/diagnostics/crashReporting';
import { t } from '@/i18n';
import Constants from 'expo-constants';
import { useToast } from '../../contexts/ToastContext';
import { DEV_MODE_HINT_FROM, TapUnlock, formatAppVersion } from '../../services/devMode/tapUnlock';
import { setOfflineSpeedCamerasEnabled } from '../../services/speedCameras/offlineCameraSync';
import { confirmDisableOfflineSpeedCameras } from '../regions/OfflineSpeedCameraSection';

const THEME_OPTIONS: { label: string; value: ThemeMode }[] = [
  { label: t('System'), value: 'system' },
  { label: t('Light'), value: 'light' },
  { label: t('Dark'), value: 'dark' },
];

const NETWORK_OPTIONS: { label: string; value: NetworkMode }[] = [
  { label: t('Normal'), value: 'full' },
  { label: t('No APIs'), value: 'open' },
  { label: t('Offline'), value: 'offline' },
];

const NETWORK_FOOTERS: Record<NetworkMode, string> = {
  full: t(
    'Everything is on: the peer-to-peer network, open community services and commercial services (Mapillary imagery, Apple search, and TomTom traffic if you turn it on).',
  ),
  open: t(
    'No commercial or keyed service. The peer-to-peer network and open community services (OpenStreetMap, OpenFreeMap, Panoramax, Mangrove) keep working.',
  ),
  offline: t(
    'No network at all: maps, routes and search come from downloaded regions. A download you start yourself still runs.',
  ),
};

const UNIT_OPTIONS: { label: string; metric: boolean }[] = [
  { label: t('Miles'), metric: false },
  { label: t('Kilometres'), metric: true },
];

/** Sections reachable from the "jump to" strip, in render order. */
const NAV_SECTIONS: SettingsSection[] = [
  { id: 'display', label: t('Display') },
  { id: 'offline-maps', label: t('Offline maps') },
  { id: 'navigation', label: t('Navigation') },
  { id: 'street-imagery', label: t('Street imagery') },
  { id: 'dash-cam', label: t('Dash cam') },
  { id: 'accounts', label: t('Accounts') },
  { id: 'match', label: t('Place matching') },
  { id: 'privacy', label: t('Privacy') },
  { id: 'developer', label: t('Developer') },
  { id: 'about', label: t('About') },
];

/** Sections of experimental features, shown only in developer mode. */
const DEVELOPER_ONLY_SECTIONS = new Set([
  'street-imagery',
  'dash-cam',
  'accounts',
  'match',
  'developer',
]);

/** Every data source the app shows or ships, with its licence (ODbL, Etalab…). */
const ATTRIBUTIONS = [
  'Map data © OpenStreetMap contributors (ODbL).',
  'Map tiles: OpenFreeMap. Routing: Valhalla.',
  'Postcodes: La Poste, base officielle des codes postaux (Licence Ouverte / Etalab 2.0).',
  'Satellite imagery: USGS The National Map (NAIP, public domain) and Sentinel-2 cloudless by EOX (CC BY-SA).',
  'Places: Overture Maps Foundation (CDLA-Permissive-2.0).',
  'Street-level imagery: Panoramax (CC BY-SA) and Mapillary (CC BY-SA).',
  'Reviews: Mangrove Reviews (open data).',
];

interface SettingsContentProps {
  showHeading?: boolean;
  /**
   * Render only these section ids, and drop the "jump to" strip.
   *
   * Used by the per-category settings screens: one category, one short page. Absent
   * means the whole list, which is what the in-map panel shows and what other
   * callers still get. Hidden groups are styled away rather than unmounted so this
   * stays a data change: the JSX below is a 700-line tree, and restructuring it to
   * conditionally mount each group would be a much larger diff for the same screen.
   */
  only?: readonly string[];
  /** Opens the regions manager in-place (floating panel); falls back to a route. */
  onOpenRegions?: () => void;
  /** Opens the node dashboard in-place (floating panel); falls back to a route. */
  onOpenNodeDashboard?: () => void;
}

export function SettingsContent({
  showHeading = true,
  only,
  onOpenRegions,
  onOpenNodeDashboard,
}: SettingsContentProps) {
  const devMode = useSettingsStore((s) => s.devMode);
  const setDevMode = useSettingsStore((s) => s.setDevMode);
  const { showToast } = useToast();
  const versionTaps = useRef(new TapUnlock()).current;
  const versionLabel = formatAppVersion(
    Constants.expoConfig?.version,
    Constants.platform?.ios?.buildNumber ?? Constants.expoConfig?.ios?.buildNumber,
  );
  const onVersionPress = useCallback(() => {
    if (devMode) {
      showToast({ message: t('Developer mode is already on.') });
      return;
    }
    const { remaining, unlocked } = versionTaps.tap(Date.now());
    if (unlocked) {
      setDevMode(true);
      showToast({ message: t('Developer mode is on.') });
    } else if (remaining <= DEV_MODE_HINT_FROM) {
      showToast({
        message:
          remaining === 1
            ? t('1 more tap to turn on developer mode.')
            : t('{count} more taps to turn on developer mode.', { count: remaining }),
        durationMs: 1200,
      });
    }
  }, [devMode, setDevMode, showToast, versionTaps]);
  const navSections = useMemo(
    () => NAV_SECTIONS.filter((section) => devMode || !DEVELOPER_ONLY_SECTIONS.has(section.id)),
    [devMode],
  );
  /** Style that hides a group outside the current category, or experimental outside dev mode. */
  const groupStyle = (id: string) =>
    (only == null || only.includes(id)) && (devMode || !DEVELOPER_ONLY_SECTIONS.has(id))
      ? undefined
      : styles.hidden;
  const permissions = useSettingsStore((s) => s.permissions);
  const themeMode = useSettingsStore((s) => s.themeMode);
  const networkMode = useSettingsStore((s) => s.networkMode);
  const setNetworkMode = useSettingsStore((s) => s.setNetworkMode);
  const useMetric = useSettingsStore((s) => s.useMetric);
  const voiceGuidanceEnabled = useSettingsStore((s) => s.voiceGuidanceEnabled);
  const speedCheckZonesEnabled = useSettingsStore((s) => s.speedCheckZonesEnabled);
  const speedCameraOfflineEnabled = useSettingsStore((s) => s.speedCameraOfflineEnabled);
  const routePreferences = useSettingsStore((s) => s.routePreferences);
  const setPermissions = useSettingsStore((s) => s.setPermissions);
  const setRoutePreferences = useSettingsStore((s) => s.setRoutePreferences);
  const setThemeMode = useSettingsStore((s) => s.setThemeMode);
  const setUseMetric = useSettingsStore((s) => s.setUseMetric);
  const setVoiceGuidanceEnabled = useSettingsStore((s) => s.setVoiceGuidanceEnabled);
  const setSpeedCheckZonesEnabled = useSettingsStore((s) => s.setSpeedCheckZonesEnabled);
  const showOnboardingOnLaunch = useSettingsStore((s) => s.showOnboardingOnLaunch);
  const setShowOnboardingOnLaunch = useSettingsStore((s) => s.setShowOnboardingOnLaunch);
  const devPackMirrorBase = useSettingsStore((s) => s.devPackMirrorBase);
  const setDevPackMirrorBase = useSettingsStore((s) => s.setDevPackMirrorBase);
  const clearPackSourcePreferences = useSettingsStore((s) => s.clearPackSourcePreferences);
  const { colors, isDark } = useTheme();
  const router = useRouter();
  const styles = useMemo(() => createStyles(isDark), [isDark]);
  const matchPreferences = useMatchPreferenceStore((state) => state.preferences);
  const configuredMatchDomains = configuredDomains(matchPreferences).length;
  /**
   * Keep the pack mirror base filled without asking. The Archive item rolls over
   * monthly (`polaris-maps-map-data-YYYY-MM`), so a value the developer typed
   * once goes stale; this seeds this month's item immediately and then replaces
   * it with whatever is actually published once the lookup answers.
   */
  useEffect(() => {
    if (!devMode || devPackMirrorBase.trim().length > 0) return;
    setDevPackMirrorBase(derivedPackMirrorBase());
    let cancelled = false;
    void discoverPackMirrorBase().then((base) => {
      if (!cancelled && base) setDevPackMirrorBase(base);
    });
    return () => {
      cancelled = true;
    };
  }, [devMode, devPackMirrorBase, setDevPackMirrorBase]);

  const [cachedPlaceCount, setCachedPlaceCount] = useState<number | null>(null);
  const [identityPubkey, setIdentityPubkey] = useState<string | null>(null);
  /** Content offsets of each settings group, for the "jump to" strip. */
  const [sectionOffsets, setSectionOffsets] = useState<Record<string, number>>({});
  const [activeSection, setActiveSection] = useState<string>(NAV_SECTIONS[0].id);
  const scrollRef = useRef<ScrollView>(null);

  const handleSectionLayout = useCallback(
    (id: string) => (event: LayoutChangeEvent) => {
      const { y } = event.nativeEvent.layout;
      setSectionOffsets((prev) => (prev[id] === y ? prev : { ...prev, [id]: y }));
    },
    [],
  );

  const jumpToSection = useCallback(
    (id: string) => {
      setActiveSection(id);
      const offset = sectionOffsets[id];
      if (offset == null) return;
      scrollRef.current?.scrollTo({ y: Math.max(offset - spacing.sm, 0), animated: true });
    },
    [sectionOffsets],
  );

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      // Treat a group as active once its header is near the top of the viewport.
      const y = event.nativeEvent.contentOffset.y + 24;
      let current = NAV_SECTIONS[0].id;
      for (const section of NAV_SECTIONS) {
        const offset = sectionOffsets[section.id];
        if (offset != null && offset <= y) current = section.id;
      }
      setActiveSection((prev) => (prev === current ? prev : current));
    },
    [sectionOffsets],
  );

  const diagnosticsVisible = devMode || __DEV__;

  useEffect(() => {
    countPlaceDetailCache()
      .then(setCachedPlaceCount)
      .catch(() => setCachedPlaceCount(null));
  }, []);

  // Dev-only: surface the app identity public key so it can be added to the
  // trusted region-manifest publisher allowlist.
  useEffect(() => {
    if (!diagnosticsVisible) return;
    let cancelled = false;
    import('../../services/identity/keypair')
      .then((identity) => identity.getOrCreateKeypair())
      .then(({ publicKey }) => {
        if (!cancelled) setIdentityPubkey(publicKey);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [diagnosticsVisible]);

  const osmUser = useOsmAuthStore((s) => s.user);
  const osmAccessToken = useOsmAuthStore((s) => s.accessToken);
  const osmIsLoggingIn = useOsmAuthStore((s) => s.isLoggingIn);
  const osmLogin = useOsmAuthStore((s) => s.login);
  const osmLogout = useOsmAuthStore((s) => s.logout);
  const swarmPeerCount = useTrafficStore((s) => s.swarmPeerCount);
  const swarmTopicCount = useTrafficStore((s) => s.swarmTopicCount);
  const swarmSegmentCount = useTrafficStore((s) => s.swarmSegmentCount);
  const swarmMetered = useTrafficStore((s) => s.swarmMetered);
  const swarmPrunedConnections = useTrafficStore((s) => s.swarmPrunedConnections);
  const nostrRelayCount = useTrafficStore((s) => s.nostrRelayCount);
  const trafficMode = useTrafficStore((s) => s.trafficMode);
  const isCollectingProbes = useTrafficStore((s) => s.isCollectingProbes);
  const lastResolveBreakdown = useTrafficStore((s) => s.lastResolveBreakdown);
  const historyEntryCount = useTrafficStore((s) => s.historyEntryCount);
  const trafficSourceSummary = lastResolveBreakdown
    ? summarizeTrafficBreakdown(lastResolveBreakdown)
    : '';

  const trackColor = {
    false: isDark ? '#39393D' : '#E5E5EA',
    true: colors.primary + 'CC',
  };
  const rowIcon = (name: React.ComponentProps<typeof Ionicons>['name']) => (
    <Ionicons name={name} size={15} color={colors.textSecondary} />
  );

  return (
    <View style={styles.root}>
      {showHeading && (
        <View style={styles.headerArea}>
          <Text style={styles.heading}>{t('Settings')}</Text>
        </View>
      )}
      {only != null ? null : (
        <SettingsSectionNav
          sections={navSections}
          activeId={activeSection}
          onSelect={jumpToSection}
        />
      )}
      <ScrollView
        ref={scrollRef}
        style={styles.container}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        onScroll={handleScroll}
      >
        <View onLayout={handleSectionLayout('display')} style={groupStyle('display')}>
          <SettingsGroup header={t('Display')} icon={rowIcon('color-palette-outline')}>
            <SettingsChoiceRow
              title={t('Theme')}
              options={THEME_OPTIONS.map((opt) => ({ label: opt.label, value: opt.value }))}
              value={themeMode}
              onChange={setThemeMode}
            />
            <SettingsChoiceRow
              title={t('Units')}
              options={UNIT_OPTIONS.map((opt) => ({ label: opt.label, value: opt.metric }))}
              value={useMetric}
              onChange={setUseMetric}
            />
          </SettingsGroup>
        </View>

        <View onLayout={handleSectionLayout('network')} style={groupStyle('network')}>
          <SettingsGroup
            header={t('Network')}
            icon={rowIcon('globe-outline')}
            footer={NETWORK_FOOTERS[networkMode]}
          >
            <SettingsChoiceRow
              title={t('Mode')}
              options={NETWORK_OPTIONS}
              value={networkMode}
              onChange={setNetworkMode}
            />
          </SettingsGroup>
        </View>

        <View onLayout={handleSectionLayout('offline-maps')} style={groupStyle('offline-maps')}>
          <OfflineMapsSection
            onOpenRegions={onOpenRegions}
            icon={rowIcon('cloud-download-outline')}
          />
        </View>

        <View onLayout={handleSectionLayout('navigation')} style={groupStyle('navigation')}>
          <SettingsGroup
            header={t('Navigation')}
            icon={rowIcon('navigate-outline')}
            footer={t(
              'Speed cameras: during a trip they are looked up along the route, in any country (OpenStreetMap). Offline, only those you stored are known: your country and the regions you downloaded (Profile → Manage Regions).',
            )}
          >
            <SettingsRow
              title={t('Voice guidance')}
              rightAdornment={
                <Switch
                  value={voiceGuidanceEnabled}
                  onValueChange={setVoiceGuidanceEnabled}
                  trackColor={trackColor}
                />
              }
            />
            {voiceGuidanceEnabled && <GuidanceVoiceRow />}
            <SettingsRow
              title={t('Speed check zones')}
              rightAdornment={
                <Switch
                  value={speedCheckZonesEnabled}
                  onValueChange={setSpeedCheckZonesEnabled}
                  trackColor={trackColor}
                  accessibilityLabel={t('Speed check zones')}
                />
              }
            />
            {speedCheckZonesEnabled && (
              <SettingsRow
                title={t('Keep speed cameras offline')}
                rightAdornment={
                  <Switch
                    value={speedCameraOfflineEnabled}
                    onValueChange={(next) =>
                      next
                        ? void setOfflineSpeedCamerasEnabled(true)
                        : confirmDisableOfflineSpeedCameras()
                    }
                    trackColor={trackColor}
                    accessibilityLabel={t('Store speed check zones offline')}
                  />
                }
              />
            )}
            <SettingsRow
              title={t('Avoid tolls')}
              rightAdornment={
                <Switch
                  value={routePreferences.avoidTolls}
                  onValueChange={(v) => setRoutePreferences({ avoidTolls: v })}
                  trackColor={trackColor}
                />
              }
            />
            <SettingsRow
              title={t('Avoid highways')}
              rightAdornment={
                <Switch
                  value={routePreferences.avoidHighways}
                  onValueChange={(v) => setRoutePreferences({ avoidHighways: v })}
                  trackColor={trackColor}
                />
              }
            />
            <SettingsRow
              title={t('Avoid ferries')}
              rightAdornment={
                <Switch
                  value={routePreferences.avoidFerries}
                  onValueChange={(v) => setRoutePreferences({ avoidFerries: v })}
                  trackColor={trackColor}
                />
              }
            />
            <SettingsRow title={t('CarPlay')} value={t('Automatic when connected')} />
          </SettingsGroup>
        </View>

        <View onLayout={handleSectionLayout('street-imagery')} style={groupStyle('street-imagery')}>
          <StreetViewSettings />
        </View>

        <View onLayout={handleSectionLayout('dash-cam')} style={groupStyle('dash-cam')}>
          <DashCamSettings />
        </View>

        <View onLayout={handleSectionLayout('accounts')} style={groupStyle('accounts')}>
          <SettingsGroup
            header={t('Accounts')}
            icon={rowIcon('person-circle-outline')}
            footer={t('Sign in to edit map data or leave reviews.')}
          >
            <View style={styles.accountCard}>
              {osmAccessToken && osmUser ? (
                <>
                  <View style={styles.accountRow}>
                    <View style={[styles.accountIcon, { backgroundColor: '#7EBC6F' }]}>
                      <MaterialCommunityIcons name="map" size={16} color="#FFFFFF" />
                    </View>
                    <View style={styles.accountTextCol}>
                      <Text style={styles.accountName} numberOfLines={1}>
                        {osmUser.displayName}
                      </Text>
                      <Text style={styles.accountCaption} numberOfLines={1}>
                        {t('Signed in to edit map data')}
                      </Text>
                    </View>
                  </View>
                  <SettingsRow
                    title={t('View Latest Contributions')}
                    onPress={() => {
                      Linking.openURL(
                        `https://www.openstreetmap.org/user/${encodeURIComponent(osmUser.displayName)}/history`,
                      );
                    }}
                  />
                  <SettingsRow title={t('Sign Out')} onPress={osmLogout} />
                </>
              ) : (
                <View style={styles.signinBlock}>
                  <View style={styles.accountRow}>
                    <View style={[styles.accountIcon, { backgroundColor: '#7EBC6F' }]}>
                      <MaterialCommunityIcons name="map" size={16} color="#FFFFFF" />
                    </View>
                    <View style={styles.accountTextCol}>
                      <Text style={styles.accountName}>{t('OpenStreetMap')}</Text>
                      <Text style={styles.accountCaption}>{t('Edit map data')}</Text>
                    </View>
                  </View>
                  <Button
                    title={osmIsLoggingIn ? t('Signing in…') : t('Sign in with OpenStreetMap')}
                    variant="primary"
                    onPress={() => osmLogin().catch(() => {})}
                    disabled={osmIsLoggingIn}
                    style={styles.signinBtn}
                  />
                </View>
              )}
            </View>
          </SettingsGroup>
        </View>

        <View onLayout={handleSectionLayout('match')} style={groupStyle('match')}>
          <SettingsGroup
            header={t('Place matching')}
            icon={rowIcon('sparkles-outline')}
            footer={t(
              'Scores a place against your own tastes using its listing data. Category by category, and per occasion for restaurants.',
            )}
          >
            <SettingsRow
              title={t('Match preferences')}
              value={
                configuredMatchDomains === 0
                  ? t('Not set up')
                  : `${configuredMatchDomains} of ${MATCH_DOMAINS.length} categories`
              }
              onPress={() => router.push('/settings/match-preferences')}
            />
          </SettingsGroup>
        </View>

        <View onLayout={handleSectionLayout('privacy')} style={groupStyle('privacy')}>
          <SettingsGroup
            header={t('Privacy')}
            icon={rowIcon('shield-checkmark-outline')}
            footer={`${t('What this device shares with the network.')} ${t('TomTom Traffic sends the area you view and your route to TomTom.')}`}
          >
            <SettingsRow
              title={t('Location Access')}
              rightAdornment={
                <Switch
                  value={permissions.locationEnabled}
                  onValueChange={(v) => setPermissions({ locationEnabled: v })}
                  trackColor={trackColor}
                />
              }
            />
            <SettingsRow
              title={t('Traffic Telemetry')}
              rightAdornment={
                <Switch
                  value={permissions.trafficTelemetryEnabled}
                  onValueChange={(v) => setPermissions({ trafficTelemetryEnabled: v })}
                  trackColor={trackColor}
                />
              }
            />
            <SettingsRow
              title={t('TomTom Traffic')}
              rightAdornment={
                <Switch
                  value={permissions.tomtomTrafficEnabled}
                  onValueChange={(v) => setPermissions({ tomtomTrafficEnabled: v })}
                  trackColor={trackColor}
                />
              }
            />
            <SettingsRow
              title={t('POI Contributions')}
              rightAdornment={
                <Switch
                  value={permissions.poiContributionsEnabled}
                  onValueChange={(v) => setPermissions({ poiContributionsEnabled: v })}
                  trackColor={trackColor}
                />
              }
            />
            <SettingsRow
              title={t('Imagery Sharing')}
              rightAdornment={
                <Switch
                  value={permissions.imagerySharingEnabled}
                  onValueChange={(v) => setPermissions({ imagerySharingEnabled: v })}
                  trackColor={trackColor}
                />
              }
            />
            <SettingsRow
              title={t('Review Photo Sharing')}
              rightAdornment={
                <Switch
                  value={permissions.reviewPhotoSharingEnabled}
                  onValueChange={(v) => setPermissions({ reviewPhotoSharingEnabled: v })}
                  trackColor={trackColor}
                />
              }
            />
            <SettingsRow
              title={t('Review Privacy Choices')}
              rightAdornment={
                <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
              }
              onPress={() => router.push('/onboarding?step=1')}
            />
          </SettingsGroup>
        </View>

        <View onLayout={handleSectionLayout('developer')} style={groupStyle('developer')}>
          <SettingsGroup
            header={t('Developer')}
            icon={rowIcon('construct-outline')}
            footer={t('Diagnostics and test toggles.')}
          >
            <SettingsRow
              title={t('Dev mode')}
              rightAdornment={
                <Switch value={devMode} onValueChange={setDevMode} trackColor={trackColor} />
              }
            />
            {/*
              Lets the developer Source picker reach a mirror the catalogue does
              not advertise yet. Without it the picker can only choose among
              origins already published, so verifying the mirror before flipping
              POLARIS_PACK_MIRROR_BASES is circular.
            */}
            {devMode && (
              <>
                <View style={styles.devField}>
                  <Text style={styles.devFieldLabel}>{t('Pack mirror base')}</Text>
                  <TextInput
                    style={styles.devFieldInput}
                    value={devPackMirrorBase}
                    onChangeText={setDevPackMirrorBase}
                    placeholder="https://archive.org/download/<item>"
                    placeholderTextColor={colors.textSecondary}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    returnKeyType="done"
                  />
                  <Text style={styles.devFieldHint}>
                    {t(
                      'Used by the Source picker on Download More Maps, so a mirror can be tested before every client is pointed at it. Autofilled from the newest published item; clear it to fall back to this month.',
                    )}
                  </Text>
                </View>
                <SettingsRow
                  title={t('Find Newest Pack Mirror')}
                  value={resolvePackMirrorBase(devPackMirrorBase).replace(
                    'https://archive.org/download/',
                    '',
                  )}
                  onPress={() => {
                    void discoverPackMirrorBase().then((base) => {
                      if (base) {
                        setDevPackMirrorBase(base);
                        Alert.alert(t('Mirror base updated'), base);
                      } else {
                        Alert.alert(
                          t('Lookup failed'),
                          t('Could not reach the Internet Archive. Using the value already set.'),
                        );
                      }
                    });
                  }}
                />
                <SettingsRow
                  title={t('Reset Pack Source Choices')}
                  onPress={() => {
                    clearPackSourcePreferences();
                    Alert.alert(t('Reset'), t('Every pack download is back to Auto.'));
                  }}
                />
              </>
            )}
            <SettingsRow
              title={t('Clear Cached Place Details')}
              value={cachedPlaceCount != null ? `${cachedPlaceCount} cached` : undefined}
              onPress={() => {
                clearPlaceDetailCache()
                  .then(() => {
                    setCachedPlaceCount(0);
                    Alert.alert(t('Cleared'), t('Cached place details were removed.'));
                  })
                  .catch(() => {});
              }}
            />
            {diagnosticsVisible ? (
              <>
                <SettingsRow
                  title={t('Node Dashboard')}
                  value={t('Peers, feeds, network')}
                  onPress={onOpenNodeDashboard ?? (() => router.push('/(tabs)/profile'))}
                />
                <SettingsRow
                  title={t('Transport')}
                  value={trafficMode === 'hyperswarm' ? 'Hyperswarm' : t('Nostr fallback')}
                />
                <SettingsRow title={t('Peers')} value={String(swarmPeerCount)} />
                <SettingsRow title={t('Topics Joined')} value={String(swarmTopicCount)} />
                <SettingsRow title={t('Traffic Segments')} value={String(swarmSegmentCount)} />
                <SettingsRow
                  title={t('Traffic Sources')}
                  value={trafficSourceSummary || t('No resolution yet')}
                />
                <SettingsRow
                  title={t('On-device History Rows')}
                  value={String(historyEntryCount)}
                />
                <SettingsRow
                  title={t('Link Profile')}
                  value={swarmMetered ? t('Metered (client-only)') : t('Unmetered')}
                />
                {swarmPrunedConnections > 0 ? (
                  <SettingsRow
                    title={t('Density-cap Rejections')}
                    value={String(swarmPrunedConnections)}
                  />
                ) : null}
                <SettingsRow title={t('Nostr Relays')} value={String(nostrRelayCount)} />
                <SettingsRow
                  title={t('Live Traffic')}
                  value={
                    isLiveTrafficActive()
                      ? t('On the road ({count} relay cells)', {
                          count: getNostrTopicCount(),
                        })
                      : t('Off (not driving on cellular)')
                  }
                />
                <SettingsRow
                  title={t('Contributing Probes')}
                  value={
                    isCollectingProbes
                      ? t('Yes')
                      : permissions.trafficTelemetryEnabled
                        ? t('Paused')
                        : t('Off')
                  }
                />
                <SettingsRow
                  title={t('Identity Public Key')}
                  value={identityPubkey ? `${identityPubkey.slice(0, 12)}…` : t('Unavailable')}
                  onPress={() =>
                    identityPubkey
                      ? Alert.alert(t('Identity public key'), identityPubkey)
                      : undefined
                  }
                />
                <SettingsRow
                  title={t('Export Diagnostics')}
                  value={t('Redacted network + mesh log')}
                  onPress={() => {
                    void (async () => {
                      try {
                        const { exportDiagnostics } =
                          await import('../../services/diagnostics/diagnosticsExport');
                        await exportDiagnostics();
                      } catch (error) {
                        Alert.alert(
                          t('Export failed'),
                          error instanceof Error ? error.message : t('Unknown error'),
                        );
                      }
                    })();
                  }}
                />
                <SettingsRow
                  title={t('Show Onboarding on Launch')}
                  rightAdornment={
                    <Switch
                      value={showOnboardingOnLaunch}
                      onValueChange={(enabled) => {
                        setShowOnboardingOnLaunch(enabled);
                        if (enabled) {
                          Alert.alert(
                            t('Onboarding will replay'),
                            t('It will appear the next time the app is cold started.'),
                          );
                        }
                      }}
                      trackColor={trackColor}
                    />
                  }
                />
                <SettingsRow
                  title={t('Publish Region Manifest')}
                  value="latest downloaded region"
                  onPress={() => {
                    void (async () => {
                      try {
                        const [fs, { publishRegionPack }, { getDownloadedRegions }] =
                          await Promise.all([
                            import('expo-file-system/legacy'),
                            import('../../services/regions/regionManifestPublisher'),
                            import('../../services/regions/regionRepository'),
                          ]);

                        const regions = await getDownloadedRegions();
                        if (regions.length === 0) {
                          Alert.alert(
                            t('No downloaded region'),
                            t('Download a region first, then publish its manifest.'),
                          );
                          return;
                        }

                        const region = regions[0];
                        const manifest = await publishRegionPack({
                          regionId: region.id,
                          filesDir: `${fs.documentDirectory}regions/${region.id}/`,
                          version: region.version ?? '1.0',
                          overtureRelease: null,
                        });
                        console.log(`[region-manifest] ${JSON.stringify(manifest)}`);
                        Alert.alert(
                          `Region manifest (${region.id})`,
                          JSON.stringify(manifest, null, 2),
                        );
                      } catch (err) {
                        Alert.alert(
                          t('Publish failed'),
                          err instanceof Error ? err.message : String(err),
                        );
                      }
                    })();
                  }}
                />
              </>
            ) : null}
          </SettingsGroup>
        </View>

        <View onLayout={handleSectionLayout('about')} style={groupStyle('about')}>
          <SettingsGroup header={t('About')} icon={rowIcon('information-circle-outline')}>
            <SettingsRow
              title={t('Map Data & Attributions')}
              rightAdornment={
                <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
              }
              onPress={() =>
                Alert.alert(
                  t('Map Data & Attributions'),
                  ATTRIBUTIONS.map((line) => t(line)).join('\n\n'),
                )
              }
            />
            <SettingsRow
              title={t('Send test crash report')}
              value={isCrashReportingEnabled() ? t('On') : t('Off')}
              onPress={() => {
                const message = sendTestError();
                Alert.alert(
                  t('Send test crash report'),
                  message
                    ? t('Sent: {message}', { message })
                    : t('Crash reporting is off in this build.'),
                );
              }}
            />
            <SettingsRow title={t('Version')} value={versionLabel} onPress={onVersionPress} />
            <SettingsRow
              title={t('Privacy Policy')}
              rightAdornment={
                <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
              }
              onPress={() => Linking.openURL(PRIVACY_POLICY_URL)}
            />
            <SettingsRow
              title={t('Terms of Service')}
              rightAdornment={
                <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
              }
              onPress={() => Linking.openURL(TERMS_OF_SERVICE_URL)}
            />
          </SettingsGroup>
        </View>
      </ScrollView>
    </View>
  );
}

const createStyles = (isDark: boolean) => {
  const pageBg = isDark ? iosListGroup.pageBackground : '#F2F2F7';
  const headingColor = isDark ? '#FFFFFF' : '#000000';
  const captionColor = isDark ? '#8E8E93' : '#6C6C70';
  const primaryTextColor = isDark ? '#FFFFFF' : '#000000';
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: pageBg },
    container: { flex: 1 },
    // A group outside the current category: keeps the tree structure (and the
    // section offset bookkeeping) without rendering anything.
    hidden: { display: 'none' },
    content: {
      paddingHorizontal: spacing.md,
      paddingTop: spacing.sm,
      paddingBottom: spacing.xxl,
    },
    headerArea: { paddingHorizontal: spacing.md },
    heading: {
      ...typography.largeTitle,
      color: headingColor,
      marginTop: spacing.md,
      marginBottom: spacing.xs,
      marginLeft: spacing.sm,
    },
    accountCard: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      gap: spacing.xs,
    },
    accountRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: spacing.sm,
      gap: spacing.md,
    },
    accountIcon: {
      width: 28,
      height: 28,
      borderRadius: 6,
      borderCurve: 'continuous',
      alignItems: 'center',
      justifyContent: 'center',
    },
    accountTextCol: { flex: 1 },
    accountName: { ...typography.body, fontSize: 16, fontWeight: '500', color: primaryTextColor },
    accountCaption: { ...typography.caption, fontSize: 12, color: captionColor, marginTop: 1 },
    signinBtn: { alignSelf: 'stretch' },
    signinBlock: { paddingVertical: spacing.sm, gap: spacing.sm },
    devField: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: 4 },
    devFieldLabel: { ...typography.caption, color: captionColor, fontWeight: '600' },
    devFieldInput: {
      ...typography.body,
      fontSize: 13,
      color: primaryTextColor,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: captionColor,
      borderRadius: 8,
      paddingHorizontal: spacing.sm,
      paddingVertical: spacing.xs,
    },
    devFieldHint: { ...typography.caption, fontSize: 11, color: captionColor },
    errorText: { ...typography.caption, color: '#FF453A' },
  });
};

// Re-export SFSymbol so consumers don't have to import it separately.
export { SFSymbol };

import React, { useCallback, useEffect, useMemo } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useTheme } from '../../contexts/ThemeContext';
import { GlassView } from '../common/GlassView';
import {
  combineExternalRatings,
  type CombinedRating,
} from '../../services/poi/externalRatings/combine';
import {
  placeRatingKey,
  setSessionPlaceRating,
} from '../../services/places/placeRatingSessionCache';
import { openInAppBrowser } from '../../utils/inAppBrowser';
import { useMangroveRating } from '../../hooks/useMangroveRating';
import type { OsmPoi } from '../../services/poi/osmFetcher';
import type {
  ExternalRatingSummary,
  RatingSourceId,
} from '../../services/poi/externalRatings/types';
import { borderRadius, spacing, typography } from '../../constants/theme';
import { t } from '@/i18n';

/**
 * Aggregate rating for a place, wrapped in a bordered "Reviews" section.
 *
 * The only source is Mangrove Reviews, an open review network queried over
 * its public API. Commercial review sites (TripAdvisor, Yelp) are not read:
 * their terms forbid pulling ratings outside their own APIs.
 *
 * Mangrove is a full review network, so the row is also the way into the
 * place's reviews: the chevron opens the in-app review list, where Mangrove
 * reviews are read and written. No review text is shown in this row, and
 * nothing is persisted.
 */

const PROVIDER_LABEL: Record<RatingSourceId, string> = {
  mangrove: 'Mangrove',
};

export function ExternalRatingsSection({
  poi,
  onWriteReview,
  onOpenMangrove,
  enabled = true,
}: {
  poi: OsmPoi;
  /** Opens the write-a-review surface when the place has no rating yet. */
  onWriteReview?: () => void;
  /** Opens the place's Mangrove review list. */
  onOpenMangrove?: () => void;
  /**
   * False while the card is still opening or already closing: the section
   * shows its loading placeholder but starts no fetch, so the sheet's spring
   * animation is not competing with a request.
   */
  enabled?: boolean;
}) {
  const { colors } = useTheme();

  const mangrove = useMangroveRating({ name: poi.name, lat: poi.lat, lng: poi.lng }, enabled);
  const mangroveSummary = mangrove.summary;
  const loaded = useMemo<ExternalRatingSummary[]>(
    () => (mangroveSummary ? [mangroveSummary] : []),
    [mangroveSummary],
  );
  const combined = useMemo(() => combineExternalRatings(loaded), [loaded]);

  // Publish the resolved rating to the session cache so saved-list rows can
  // show it without ever triggering a lookup themselves.
  useEffect(() => {
    if (!combined) return;
    setSessionPlaceRating(placeRatingKey(poi), {
      rating: combined.rating,
      reviewCount: combined.reviewCount,
      sources: combined.sources,
      observedAt: combined.observedAt,
    });
  }, [combined, poi]);

  // Before the gate opens nothing has been asked yet: show the placeholder
  // rather than claiming "no ratings".
  const resolving = mangrove.loading || (!enabled && !mangrove.answered);

  return (
    <GlassView
      material="regular"
      testID="external-ratings-section"
      style={[styles.section, { borderColor: colors.border }]}
    >
      <View style={styles.titleRow}>
        <MaterialCommunityIcons name="star-outline" size={16} color={colors.textSecondary} />
        <Text style={[styles.title, { color: colors.text }]}>{t('Reviews')}</Text>
      </View>

      {combined ? (
        <CombinedRatingBlock
          combined={combined}
          sources={loaded}
          colors={colors}
          onOpenMangrove={onOpenMangrove}
        />
      ) : resolving ? (
        <LoadingBlock colors={colors} />
      ) : mangrove.answered ? (
        <EmptyBlock colors={colors} onWriteReview={onWriteReview} />
      ) : (
        <UnavailableBlock colors={colors} />
      )}
    </GlassView>
  );
}

function CombinedRatingBlock({
  combined,
  sources,
  colors,
  onOpenMangrove,
}: {
  combined: CombinedRating;
  sources: ExternalRatingSummary[];
  colors: ReturnType<typeof useTheme>['colors'];
  onOpenMangrove?: () => void;
}) {
  const openListing = useCallback((url: string) => {
    void openInAppBrowser(url);
  }, []);

  return (
    <View style={styles.row} testID="external-ratings-combined">
      <Text
        style={[styles.rating, { color: colors.text }]}
        testID="external-ratings-combined-rating"
      >
        {combined.rating.toFixed(1)}
      </Text>
      <Text style={[styles.stars, { color: colors.warning }]}>{renderStars(combined.rating)}</Text>
      <Text
        style={[styles.count, { color: colors.textSecondary }]}
        testID="external-ratings-combined-count"
      >
        {combined.reviewCount.toLocaleString()} {combined.reviewCount === 1 ? 'review' : 'reviews'}
      </Text>

      {/* Source pills sit to the right of the aggregate. */}
      <View style={styles.pillsInline}>
        {sources.map((summary) => {
          const label = PROVIDER_LABEL[summary.provider];
          const isMangrove = summary.provider === 'mangrove';
          const onPress = () =>
            isMangrove && onOpenMangrove ? onOpenMangrove() : openListing(summary.listingUrl);
          // Mangrove is the review network the review list itself reads and
          // writes, so it gets a disclosure chevron instead of a provider-name
          // pill: the row is the way in, not an outbound attribution link.
          if (isMangrove) {
            return (
              <Pressable
                key={summary.provider}
                onPress={onPress}
                accessibilityRole="button"
                accessibilityLabel={t('Open Mangrove reviews')}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.chevronButton,
                  { borderColor: colors.border, opacity: pressed ? 0.6 : 1 },
                ]}
                testID={`external-ratings-pill-${summary.provider}`}
              >
                <Ionicons name="chevron-forward" size={15} color={colors.textSecondary} />
              </Pressable>
            );
          }
          return (
            <Pressable
              key={summary.provider}
              onPress={onPress}
              accessibilityRole="link"
              accessibilityLabel={t('Open {name} listing', { name: label })}
              hitSlop={6}
              style={({ pressed }) => [
                styles.pill,
                { borderColor: colors.border, opacity: pressed ? 0.6 : 1 },
              ]}
              testID={`external-ratings-pill-${summary.provider}`}
            >
              <Text style={[styles.pillText, { color: colors.primary }]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function LoadingBlock({ colors }: { colors: ReturnType<typeof useTheme>['colors'] }) {
  return (
    <View style={styles.statusRow} testID="external-ratings-loading">
      <ActivityIndicator size="small" color={colors.textSecondary} />
      <Text style={[styles.statusText, { color: colors.textSecondary }]}>
        {t('Loading ratings…')}
      </Text>
    </View>
  );
}

function UnavailableBlock({ colors }: { colors: ReturnType<typeof useTheme>['colors'] }) {
  return (
    <View style={styles.statusRow} testID="external-ratings-unavailable">
      <MaterialCommunityIcons name="wifi-off" size={16} color={colors.textSecondary} />
      <Text style={[styles.statusText, { color: colors.textSecondary, flexShrink: 1 }]}>
        {t('Ratings couldn’t load right now. Reopen this place to try again.')}
      </Text>
    </View>
  );
}

function EmptyBlock({
  colors,
  onWriteReview,
}: {
  colors: ReturnType<typeof useTheme>['colors'];
  onWriteReview?: () => void;
}) {
  return (
    <View testID="external-ratings-empty">
      <Pressable
        onPress={onWriteReview}
        disabled={!onWriteReview}
        accessibilityRole="button"
        accessibilityLabel={t('No ratings yet. Write the first review')}
        style={({ pressed }) => [
          styles.writeCta,
          { borderColor: colors.border, opacity: pressed ? 0.6 : 1 },
        ]}
        testID="external-ratings-write-review"
      >
        <MaterialCommunityIcons name="star-outline" size={18} color={colors.primary} />
        <Text style={[styles.writeCtaText, { color: colors.primary }]}>
          {t('No ratings yet — write the first review')}
        </Text>
      </Pressable>
    </View>
  );
}

function renderStars(rating: number): string {
  const full = Math.round(rating);
  const clamped = Math.max(0, Math.min(5, full));
  return '★'.repeat(clamped) + '☆'.repeat(5 - clamped);
}

const styles = StyleSheet.create({
  section: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.md,
    borderRadius: borderRadius.lg,
    borderCurve: 'continuous',
    overflow: 'hidden',
    padding: spacing.md,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  title: {
    ...typography.label,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    paddingVertical: spacing.xs,
  },
  rating: {
    ...typography.h3,
    fontSize: 20,
  },
  stars: {
    ...typography.label,
    fontSize: 13,
    letterSpacing: 1,
    marginLeft: spacing.xs,
  },
  count: {
    ...typography.bodySmall,
    marginLeft: spacing.sm,
  },
  pillsInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginLeft: 'auto',
    paddingLeft: spacing.sm,
  },
  pill: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: borderRadius.round,
    paddingHorizontal: spacing.md,
    paddingVertical: 5,
  },
  pillText: {
    ...typography.label,
    fontSize: 13,
    fontWeight: '600',
  },
  chevronButton: {
    width: 26,
    height: 26,
    borderRadius: borderRadius.round,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  statusText: {
    ...typography.bodySmall,
  },
  writeCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: borderRadius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    marginVertical: spacing.xs,
  },
  writeCtaText: {
    ...typography.label,
    fontSize: 13,
    fontWeight: '600',
  },
});

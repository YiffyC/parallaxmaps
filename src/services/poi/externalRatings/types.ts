/**
 * Shared types for place ratings.
 *
 * The only source is Mangrove Reviews, an open review network queried over its
 * public API. Commercial review sites (TripAdvisor, Yelp) are deliberately not
 * read: their terms forbid pulling ratings outside their own APIs.
 *
 * Only an aggregate rating number, its exact count, the listing identity, and
 * the source URL are modelled here — no review text, no reviewer identities.
 */

/** Where an aggregate rating came from. */
export type RatingSourceId = 'mangrove';

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface ExternalRatingSummary {
  provider: RatingSourceId;
  /** Canonical listing URL. */
  listingUrl: string;
  /** Listing name as published by the source. */
  listingName: string;
  /** Optional listing address as published by the source. */
  listingAddress?: string;
  /** Rating on a 0–5 scale. */
  rating: number;
  /** Exact, non-negative review count. */
  reviewCount: number;
  /** When the rating was observed (ms epoch). */
  observedAt: number;
}

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 44, right: 0, bottom: 34, left: 0 }),
}));

jest.mock('../../src/contexts/ThemeContext', () => ({
  useTheme: () => ({
    isDark: true,
    colors: {
      backgroundDark: '#10101C',
      border: '#444444',
      surface: '#252538',
      text: '#FFFFFF',
      textSecondary: '#A0A0B8',
      primary: '#0A84FF',
      warning: '#FF9F0A',
      glass: { background: 'rgba(20,20,24,0.6)' },
    },
  }),
}));

const mockMangrove = jest.fn();
jest.mock('../../src/hooks/useMangroveRating', () => ({
  useMangroveRating: (...args: unknown[]) => mockMangrove(...args),
}));

const mockSetSessionRating = jest.fn();
jest.mock('../../src/services/places/placeRatingSessionCache', () => ({
  placeRatingKey: (poi: { name: string }) => `key:${poi.name}`,
  setSessionPlaceRating: (...args: unknown[]) => mockSetSessionRating(...args),
}));

import { ExternalRatingsSection } from '../../src/components/map/ExternalRatingsSection';
import type { OsmPoi } from '../../src/services/poi/osmFetcher';

const poi = { name: 'Pizzeria du Martroi', lat: 47.9027, lng: 1.9041 } as OsmPoi;

const summary = {
  provider: 'mangrove' as const,
  listingUrl: 'https://mangrove.reviews/search?q=x',
  listingName: 'Pizzeria du Martroi',
  rating: 4.4,
  reviewCount: 7,
  observedAt: 1,
};

beforeEach(() => {
  mockMangrove.mockReset();
  mockSetSessionRating.mockReset();
});

describe('ExternalRatingsSection (Mangrove only)', () => {
  it('shows the Mangrove rating and publishes it for the saved-places list', () => {
    mockMangrove.mockReturnValue({ summary, answered: true, loading: false });
    const onOpenMangrove = jest.fn();

    const screen = render(<ExternalRatingsSection poi={poi} onOpenMangrove={onOpenMangrove} />);

    expect(screen.getByTestId('external-ratings-combined-rating').props.children).toBe('4.4');
    expect(mockSetSessionRating).toHaveBeenCalledWith(
      'key:Pizzeria du Martroi',
      expect.objectContaining({ rating: 4.4, reviewCount: 7 }),
    );
    fireEvent.press(screen.getByTestId('external-ratings-pill-mangrove'));
    expect(onOpenMangrove).toHaveBeenCalledTimes(1);
  });

  it('asks Mangrove about this place, and nothing else', () => {
    mockMangrove.mockReturnValue({ summary: null, answered: false, loading: true });
    render(<ExternalRatingsSection poi={poi} />);
    expect(mockMangrove).toHaveBeenCalledWith(
      { name: 'Pizzeria du Martroi', lat: 47.9027, lng: 1.9041 },
      true,
    );
  });

  it('shows a loading row while Mangrove answers, and while the card is still opening', () => {
    mockMangrove.mockReturnValue({ summary: null, answered: false, loading: true });
    expect(
      render(<ExternalRatingsSection poi={poi} />).getByTestId('external-ratings-loading'),
    ).toBeTruthy();

    mockMangrove.mockReturnValue({ summary: null, answered: false, loading: false });
    expect(
      render(<ExternalRatingsSection poi={poi} enabled={false} />).getByTestId(
        'external-ratings-loading',
      ),
    ).toBeTruthy();
  });

  it('offers to write the first review when Mangrove has none', () => {
    mockMangrove.mockReturnValue({ summary: null, answered: true, loading: false });
    const onWriteReview = jest.fn();

    const screen = render(<ExternalRatingsSection poi={poi} onWriteReview={onWriteReview} />);

    fireEvent.press(screen.getByTestId('external-ratings-write-review'));
    expect(onWriteReview).toHaveBeenCalledTimes(1);
    expect(mockSetSessionRating).not.toHaveBeenCalled();
  });

  it('says the rating is unavailable when Mangrove could not be reached', () => {
    mockMangrove.mockReturnValue({ summary: null, answered: false, loading: false });
    const screen = render(<ExternalRatingsSection poi={poi} />);
    expect(screen.getByTestId('external-ratings-unavailable')).toBeTruthy();
  });
});

// The native SettingsManager does not exist under Jest: stand in for it, and
// keep the rest of react-native as is (its exports are lazy getters, so the
// module is wrapped rather than spread).
const mockSettings = { get: jest.fn() };
jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  return new Proxy(actual, {
    get: (target, key) => (key === 'Settings' ? mockSettings : target[key]),
  });
});

jest.mock('react-native-mmkv', () => ({
  MMKV: jest.fn().mockImplementation(() => ({
    getString: () => undefined,
    getNumber: () => undefined,
    getBoolean: () => undefined,
    set: () => undefined,
    delete: () => undefined,
  })),
}));

import { __setAppLanguageForTests, interpolate, languageForLocale, t } from '../../src/i18n';
import { FR } from '../../src/i18n/fr';
import { announcementText } from '../../src/services/tts/voiceGuidance';
import { formatDuration } from '../../src/utils/units';
import { defaultUsesMetric } from '../../src/stores/settingsStore';

afterEach(() => __setAppLanguageForTests('en'));

describe('languageForLocale', () => {
  it('reads French from any fr-* locale', () => {
    expect(languageForLocale('fr-FR')).toBe('fr');
    expect(languageForLocale('fr_CH')).toBe('fr');
    expect(languageForLocale('FR')).toBe('fr');
  });

  it('falls back to English for everything else', () => {
    expect(languageForLocale('en-US')).toBe('en');
    expect(languageForLocale('de-DE')).toBe('en');
    expect(languageForLocale('')).toBe('en');
  });
});

describe('interpolate', () => {
  it('fills known placeholders and keeps unknown ones', () => {
    expect(interpolate('In {distance}, {instruction}', { distance: '200 m' })).toBe(
      'In 200 m, {instruction}',
    );
  });

  it('returns the text unchanged without params', () => {
    expect(interpolate('Exit {n}')).toBe('Exit {n}');
  });
});

describe('t', () => {
  it('returns the English source in English', () => {
    expect(t('Turn left')).toBe('Turn left');
  });

  it('translates into French', () => {
    __setAppLanguageForTests('fr');
    expect(t('Turn left')).toBe('Tournez à gauche');
    expect(t('Starting navigation to {name}', { name: 'Nevers' })).toBe(
      'Début du guidage vers Nevers',
    );
  });

  it('falls back to English for a string without translation', () => {
    __setAppLanguageForTests('fr');
    expect(t('Parallax Maps')).toBe('Parallax Maps');
  });
});

describe('French dictionary', () => {
  it('keeps every placeholder of the English key', () => {
    const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
    const broken = Object.entries(FR).filter(([en, fr]) => placeholders(en) !== placeholders(fr));
    expect(broken).toEqual([]);
  });

  it('has no empty translation', () => {
    expect(Object.entries(FR).filter(([, fr]) => fr.trim() === '')).toEqual([]);
  });
});

describe('localized navigation text', () => {
  const fmt = (m: number) => `${m} m`;

  it('prefixes the distance in French', () => {
    __setAppLanguageForTests('fr');
    expect(announcementText('near', 300, 'Tournez à droite', fmt)).toBe(
      'Dans 300 m, Tournez à droite',
    );
  });

  it('formats durations in French', () => {
    __setAppLanguageForTests('fr');
    expect(formatDuration(3600 + 25 * 60)).toBe('1 h 25');
    expect(formatDuration(12 * 60)).toBe('12 min');
  });

  it('keeps English durations unchanged', () => {
    expect(formatDuration(3600 + 25 * 60)).toBe('1h 25m');
  });
});

describe('defaultUsesMetric', () => {
  it('is metric in France, Switzerland and Germany', () => {
    expect(defaultUsesMetric('fr-FR')).toBe(true);
    expect(defaultUsesMetric('fr-CH')).toBe(true);
    expect(defaultUsesMetric('de-DE')).toBe(true);
  });

  it('is imperial in mile regions', () => {
    expect(defaultUsesMetric('en-US')).toBe(false);
    expect(defaultUsesMetric('en-GB')).toBe(false);
  });

  it('stays imperial when the locale has no region', () => {
    expect(defaultUsesMetric('en')).toBe(false);
  });
});

describe('placeTypeLabel', () => {
  // Imported lazily so the module-level mocks above apply.
  const { placeTypeLabel } = jest.requireActual('../../src/i18n/placeTypes');

  it('names common OSM types in French', () => {
    __setAppLanguageForTests('fr');
    expect(placeTypeLabel('bakery')).toBe('Boulangerie');
    expect(placeTypeLabel('fuel')).toBe('Station-service');
    expect(placeTypeLabel('fast_food')).toBe('Restauration rapide');
  });

  it('title-cases unknown types and English devices', () => {
    __setAppLanguageForTests('fr');
    expect(placeTypeLabel('quantum_lab')).toBe('Quantum Lab');
    __setAppLanguageForTests('en');
    expect(placeTypeLabel('charging_station')).toBe('Charging Station');
  });
});

describe('device language (iOS)', () => {
  const { Platform } = jest.requireActual('react-native');

  beforeEach(() => {
    Platform.OS = 'ios';
  });

  afterEach(() => {
    mockSettings.get.mockReset();
    __setAppLanguageForTests(null);
  });

  it('follows the first preferred language, not the region format', () => {
    mockSettings.get.mockReturnValue(['fr-US', 'en-US']);
    __setAppLanguageForTests(null);
    expect(t('Network')).toBe('Réseau');
    expect(mockSettings.get).toHaveBeenCalledWith('AppleLanguages');
  });

  it('stays English for an English preferred language', () => {
    mockSettings.get.mockReturnValue(['en-FR', 'fr-FR']);
    __setAppLanguageForTests(null);
    expect(t('Network')).toBe('Network');
  });

  it('falls back to Intl when the language list is unavailable', () => {
    mockSettings.get.mockImplementation(() => {
      throw new Error('no settings module');
    });
    __setAppLanguageForTests(null);
    expect(['Réseau', 'Network']).toContain(t('Network'));
  });
});

describe('French coverage', () => {
  it('translates every settings category title and subtitle', () => {
    const { SETTINGS_CATEGORIES } = jest.requireActual(
      '../../src/components/settings/categoryCatalog',
    );
    const { FR } = jest.requireActual('../../src/i18n/fr');
    for (const category of SETTINGS_CATEGORIES) {
      expect(FR[category.title]).toBeTruthy();
      expect(FR[category.subtitle]).toBeTruthy();
    }
  });

  it('translates the whole place-matching catalog', () => {
    // The catalog is English source text; it is translated once at load.
    const { MATCH_DOMAINS, EVERYDAY_VIBE } = jest.requireActual(
      '../../src/services/match/matchCatalog',
    );
    const missing: string[] = [];
    const check = (text: string | undefined) => {
      if (text && !/^[$★\d+ ]+$/.test(text) && !FR[text]) missing.push(text);
    };
    check(EVERYDAY_VIBE.label);
    check(EVERYDAY_VIBE.tagline);
    for (const domain of MATCH_DOMAINS) {
      check(domain.label);
      check(domain.description);
      for (const vibe of domain.vibes ?? []) {
        check(vibe.label);
        check(vibe.tagline);
      }
      for (const facet of domain.facets) {
        check(facet.label);
        check(facet.question);
        for (const option of facet.options) {
          check(option.label);
          check(option.hint);
        }
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });

  it('shows the place-matching catalog in French on a French device', () => {
    jest.isolateModules(() => {
      // The isolated registry has its own i18n module, so set French there.
      jest.requireActual('../../src/i18n').__setAppLanguageForTests('fr');
      const { getMatchDomain } = jest.requireActual('../../src/services/match/matchCatalog');
      const restaurant = getMatchDomain('restaurant');
      expect(restaurant.facets.map((facet: { label: string }) => facet.label)).toContain('Cuisine');
      expect(restaurant.description).toBe(
        'Pour manger sur place, se faire livrer ou prendre en passant.',
      );
    });
  });
});

describe('French coverage of app code', () => {
  // Every literal passed to t() (or `t as tr`) in app/ and src/ must have a
  // French entry with the same {placeholders}; a missing one shows English.
  const fs = jest.requireActual('node:fs') as typeof import('node:fs');
  const path = jest.requireActual('node:path') as typeof import('node:path');
  const root = path.join(__dirname, '..', '..');

  function sourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === 'i18n' ? [] : sourceFiles(full);
      return /\.tsx?$/.test(entry.name) ? [full] : [];
    });
  }

  const keys = new Map<string, string>();
  for (const file of [
    ...sourceFiles(path.join(root, 'app')),
    ...sourceFiles(path.join(root, 'src')),
  ]) {
    const text = fs.readFileSync(file, 'utf8');
    const literal = /\b(?:t|tr)\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)")/g;
    for (const match of text.matchAll(literal)) {
      const key = (match[1] ?? match[2]).replace(/\\(['"])/g, '$1').replace(/\\n/g, '\n');
      if (/[a-z]/.test(key) && !keys.has(key)) keys.set(key, path.relative(root, file));
    }
  }

  it('finds the keys it checks', () => {
    expect(keys.size).toBeGreaterThan(500);
  });

  it('has a French entry for every t() key', () => {
    const missing = [...keys].filter(([key]) => !FR[key]).map(([key, file]) => `${file}: ${key}`);
    expect(missing).toEqual([]);
  });

  it('keeps the same placeholders in every French entry', () => {
    const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join(',');
    const mismatched = Object.entries(FR as Record<string, string>)
      .filter(([english, french]) => placeholders(english) !== placeholders(french))
      .map(([english]) => english);
    expect(mismatched).toEqual([]);
  });
});

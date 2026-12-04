/**
 * Minimal app translation layer.
 *
 * The English text is both the lookup key and the fallback, so an untranslated
 * string still reads correctly and call sites stay readable:
 *
 *   t('Rerouting…')                        → "Recalcul de l'itinéraire…" on a French device
 *   t('Starting navigation to {name}', { name }) → interpolated
 *
 * The language follows the device language (French when it starts with `fr`,
 * English otherwise). No dependency, no runtime switching: the language is
 * read once per process; iOS restarts the app when it changes.
 */

import { Platform, Settings } from 'react-native';
import { FR } from './fr';

export type AppLanguage = 'en' | 'fr';

let cachedLanguage: AppLanguage | null = null;

function deviceLocale(): string {
  // iOS: the preferred-language list, which already reflects the per-app
  // language (Settings → Parallax Maps → Language). `Intl` follows the region
  // format instead, so an English phone set to French formats read as French.
  if (Platform.OS === 'ios') {
    try {
      const languages: unknown = Settings.get('AppleLanguages');
      if (Array.isArray(languages) && typeof languages[0] === 'string') return languages[0];
    } catch {
      // fall through to Intl
    }
  }
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return 'en-US';
  }
}

/** Language for a BCP 47 locale: French for `fr*`, English otherwise. */
export function languageForLocale(locale: string): AppLanguage {
  return locale.toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

/** The app's display language, from the device locale. */
export function appLanguage(): AppLanguage {
  cachedLanguage ??= languageForLocale(deviceLocale());
  return cachedLanguage;
}

/** Test hook: force a language (null re-reads the device locale). */
export function __setAppLanguageForTests(language: AppLanguage | null): void {
  cachedLanguage = language;
}

export type TranslationParams = Record<string, string | number>;

/** Replace `{key}` placeholders; unknown placeholders are left as written. */
export function interpolate(text: string, params?: TranslationParams): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in params ? String(params[key]) : match,
  );
}

/** Translate an English UI string into the app language. */
export function t(english: string, params?: TranslationParams): string {
  const translated = appLanguage() === 'fr' ? (FR[english] ?? english) : english;
  return interpolate(translated, params);
}

/**
 * Pick the most natural installed voice for a locale.
 *
 * expo-speech speaks with the system default when no voice is given, which on
 * iOS is usually a "compact" voice — the robotic one. Users can download
 * Enhanced and Premium voices for free (Settings → Accessibility → Spoken
 * Content → Voices), but an app only uses them when it asks by identifier.
 *
 * expo-speech reports Premium voices as quality "Default" (it only checks for
 * `.enhanced`), so the tier is read from the Apple identifier instead:
 * `com.apple.voice.premium.fr-FR.Amelie`, `com.apple.voice.enhanced.…`,
 * `com.apple.voice.compact.…`, `com.apple.voice.super-compact.…`.
 */

export interface SpeechVoice {
  identifier: string;
  name: string;
  language: string;
  quality: string;
}

/** Higher is more natural; 0 means never pick it for guidance. */
export function voiceTier(voice: SpeechVoice): number {
  const id = voice.identifier.toLowerCase();
  // Novelty voices (Bells, Zarvox…) and the old Eloquence engine.
  if (id.includes('speech.synthesis.voice') || id.includes('eloquence')) return 0;
  if (id.includes('.premium.')) return 4;
  if (id.includes('.enhanced.') || voice.quality === 'Enhanced') return 3;
  if (id.includes('.super-compact.')) return 1;
  return 2; // compact / default
}

function normalizeTag(tag: string): string {
  return tag.replace('_', '-').toLowerCase();
}

/**
 * Best voice for `locale` ("fr-FR"): same language required, the exact region
 * preferred at equal tier (fr-FR over fr-CA), then the higher tier.
 * Returns null when no voice of that language is usable.
 */
export function pickBestVoice(voices: readonly SpeechVoice[], locale: string): SpeechVoice | null {
  const wanted = normalizeTag(locale);
  const language = wanted.split('-')[0];
  let best: SpeechVoice | null = null;
  let bestScore = 0;
  for (const voice of voices) {
    const tag = normalizeTag(voice.language);
    if (tag.split('-')[0] !== language) continue;
    const tier = voiceTier(voice);
    if (tier === 0) continue;
    // Tier dominates; the exact region only breaks ties within a tier.
    const score = tier * 10 + (tag === wanted ? 1 : 0);
    if (score > bestScore) {
      best = voice;
      bestScore = score;
    }
  }
  return best;
}

/** True when a better voice than `voice` could be downloaded (tier below Enhanced). */
export function canUpgradeVoice(voice: SpeechVoice | null): boolean {
  return !voice || voiceTier(voice) < 3;
}

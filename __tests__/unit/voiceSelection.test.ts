import {
  canUpgradeVoice,
  pickBestVoice,
  voiceTier,
  type SpeechVoice,
} from '../../src/services/tts/voiceSelection';

const v = (identifier: string, language: string, quality = 'Default'): SpeechVoice => ({
  identifier,
  name: identifier.split('.').pop() ?? identifier,
  language,
  quality,
});

const superCompact = v('com.apple.voice.super-compact.fr-FR.Thomas', 'fr-FR');
const compact = v('com.apple.voice.compact.fr-FR.Thomas', 'fr-FR');
const enhanced = v('com.apple.voice.enhanced.fr-FR.Thomas', 'fr-FR', 'Enhanced');
const premium = v('com.apple.voice.premium.fr-FR.Amelie', 'fr-FR');
const premiumCa = v('com.apple.voice.premium.fr-CA.Amelie', 'fr-CA');
const enhancedCa = v('com.apple.voice.enhanced.fr-CA.Nicolas', 'fr-CA', 'Enhanced');
const english = v('com.apple.voice.premium.en-US.Zoe', 'en-US');
const novelty = v('com.apple.speech.synthesis.voice.Bells', 'fr-FR');
const eloquence = v('com.apple.eloquence.fr-FR.Jacques', 'fr-FR');

describe('voiceTier', () => {
  it('ranks premium > enhanced > compact > super-compact', () => {
    expect(voiceTier(premium)).toBeGreaterThan(voiceTier(enhanced));
    expect(voiceTier(enhanced)).toBeGreaterThan(voiceTier(compact));
    expect(voiceTier(compact)).toBeGreaterThan(voiceTier(superCompact));
  });

  it('reads Premium from the identifier although expo-speech says Default', () => {
    expect(premium.quality).toBe('Default');
    expect(voiceTier(premium)).toBe(4);
  });

  it('never picks novelty or Eloquence voices', () => {
    expect(voiceTier(novelty)).toBe(0);
    expect(voiceTier(eloquence)).toBe(0);
  });
});

describe('pickBestVoice', () => {
  it('takes the most natural voice of the language', () => {
    expect(pickBestVoice([superCompact, enhanced, compact, premium], 'fr-FR')).toBe(premium);
  });

  it('prefers the exact region within a tier', () => {
    expect(pickBestVoice([premiumCa, premium], 'fr-FR')).toBe(premium);
  });

  it('lets a better tier from another region win', () => {
    expect(pickBestVoice([compact, enhancedCa], 'fr-FR')).toBe(enhancedCa);
  });

  it('ignores other languages and unusable voices', () => {
    expect(pickBestVoice([english, novelty, eloquence], 'fr-FR')).toBeNull();
  });

  it('accepts underscore locales and empty lists', () => {
    expect(pickBestVoice([compact], 'fr_FR')).toBe(compact);
    expect(pickBestVoice([], 'fr-FR')).toBeNull();
  });
});

describe('canUpgradeVoice', () => {
  it('suggests downloading below Enhanced only', () => {
    expect(canUpgradeVoice(null)).toBe(true);
    expect(canUpgradeVoice(superCompact)).toBe(true);
    expect(canUpgradeVoice(enhanced)).toBe(false);
    expect(canUpgradeVoice(premium)).toBe(false);
  });
});

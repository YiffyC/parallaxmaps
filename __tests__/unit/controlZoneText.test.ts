import { controlZoneText, spokenSpeedLimit } from '../../src/services/speedCameras/controlZoneText';

describe('controlZoneText', () => {
  it('speaks French for French locales', () => {
    for (const locale of ['fr-FR', 'fr', 'FR-ca']) {
      const text = controlZoneText(locale);
      expect(text.approaching('900 m')).toBe('Zone de contrôle dans 900 m');
      expect(text.inside('1.2 km')).toBe('Zone de contrôle · encore 1.2 km');
      expect(text.spokenApproach).toBe('Zone de contrôle à venir');
    }
  });

  it('falls back to English for any other locale', () => {
    for (const locale of ['en-US', 'de-DE', '']) {
      const text = controlZoneText(locale);
      expect(text.approaching('0.5 mi')).toBe('Speed check zone in 0.5 mi');
      expect(text.inside('300 ft')).toBe('Speed check zone · 300 ft left');
      expect(text.spokenApproach).toBe('Speed check zone ahead');
    }
  });

  it('uses the device locale by default', () => {
    expect(controlZoneText()).toBe(controlZoneText(Intl.DateTimeFormat().resolvedOptions().locale));
  });
});

describe('entering and leaving a zone', () => {
  it('says the limit in French when known', () => {
    const fr = controlZoneText('fr-FR');
    expect(fr.spokenEnter(spokenSpeedLimit(80, true, fr))).toBe(
      'Vous entrez dans une zone de contrôle. La vitesse est limitée à 80 kilomètres heure.',
    );
    expect(fr.spokenExit).toBe('Vous sortez de la zone de contrôle.');
  });

  it('omits the limit when OSM has none', () => {
    const fr = controlZoneText('fr-FR');
    expect(spokenSpeedLimit(null, true, fr)).toBeNull();
    expect(fr.spokenEnter(null)).toBe('Vous entrez dans une zone de contrôle.');
  });

  it('converts the limit to rounded mph for imperial users', () => {
    const en = controlZoneText('en-US');
    expect(spokenSpeedLimit(80, false, en)).toBe('50 miles per hour');
    expect(en.spokenEnter('50 miles per hour')).toBe(
      'You are entering a speed check zone. The speed limit is 50 miles per hour.',
    );
  });

  it('rejects a non-positive or non-finite limit', () => {
    expect(spokenSpeedLimit(0, true)).toBeNull();
    expect(spokenSpeedLimit(Number.NaN, true)).toBeNull();
  });
});

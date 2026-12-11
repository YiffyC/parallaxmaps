/**
 * User-facing wording for speed-camera control zones, in the device language
 * when it is supported (French), English otherwise. The rest of the app is
 * English-only; this is scoped to the feature on purpose.
 */

export interface ControlZoneText {
  /** Banner while approaching; `distance` is already formatted ("900 m"). */
  approaching: (distance: string) => string;
  /** Banner while inside; `distance` is what is left of the zone. */
  inside: (distance: string) => string;
  /** Spoken once per zone on approach. */
  spokenApproach: string;
  /** Spoken on entering; `limit` is the formatted limit ("80 kilomètres heure") when known. */
  spokenEnter: (limit: string | null) => string;
  /** Spoken on leaving the zone. */
  spokenExit: string;
  /** Spoken unit of a speed limit. */
  speedUnit: (useMetric: boolean) => string;
}

const EN: ControlZoneText = {
  approaching: (distance) => `Speed check zone in ${distance}`,
  inside: (distance) => `Speed check zone · ${distance} left`,
  spokenApproach: 'Speed check zone ahead',
  spokenEnter: (limit) =>
    limit
      ? `You are entering a speed check zone. The speed limit is ${limit}.`
      : 'You are entering a speed check zone.',
  spokenExit: 'You are leaving the speed check zone.',
  speedUnit: (useMetric) => (useMetric ? 'kilometers per hour' : 'miles per hour'),
};

const FR: ControlZoneText = {
  approaching: (distance) => `Zone de contrôle dans ${distance}`,
  inside: (distance) => `Zone de contrôle · encore ${distance}`,
  spokenApproach: 'Zone de contrôle à venir',
  spokenEnter: (limit) =>
    limit
      ? `Vous entrez dans une zone de contrôle. La vitesse est limitée à ${limit}.`
      : 'Vous entrez dans une zone de contrôle.',
  spokenExit: 'Vous sortez de la zone de contrôle.',
  speedUnit: (useMetric) => (useMetric ? 'kilomètres heure' : 'miles heure'),
};

/**
 * The spoken limit in the user's units ("80 kilomètres heure", "50 miles per
 * hour"), or null when the zone has no known limit.
 */
export function spokenSpeedLimit(
  maxspeedKmh: number | null,
  useMetric: boolean,
  text: ControlZoneText = controlZoneText(),
): string | null {
  if (maxspeedKmh === null || !Number.isFinite(maxspeedKmh) || maxspeedKmh <= 0) return null;
  const value = useMetric ? maxspeedKmh : Math.round(maxspeedKmh / 1.609344 / 5) * 5;
  return `${Math.round(value)} ${text.speedUnit(useMetric)}`;
}

function deviceLocale(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return 'en-US';
  }
}

/** Wording for a BCP 47 locale (defaults to the device locale). */
export function controlZoneText(locale: string = deviceLocale()): ControlZoneText {
  return locale.toLowerCase().startsWith('fr') ? FR : EN;
}

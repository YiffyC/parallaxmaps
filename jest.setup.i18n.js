/**
 * Run the suite as an en-US device whatever the machine locale. UI tests
 * assert on English strings and on miles (the US first-launch default); a
 * French dev Mac would otherwise get translations (src/i18n) and kilometres
 * (settingsStore.defaultUsesMetric), both of which read the device locale
 * through Intl.DateTimeFormat().resolvedOptions(). Tests that exercise French
 * call `__setAppLanguageForTests('fr')` themselves.
 */
const resolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;
Intl.DateTimeFormat.prototype.resolvedOptions = function patchedResolvedOptions() {
  return { ...resolvedOptions.call(this), locale: 'en-US' };
};

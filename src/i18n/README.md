# i18n

Minimal in-house translation layer, no dependency.

- `t('English text', { param })` returns the text in the app language. The
  English source is the lookup key **and** the fallback, so an untranslated
  string still reads correctly.
- Language = device locale: French when it starts with `fr`, English otherwise
  (`appLanguage()`). Read once per process.
- `fr.ts` holds the French table. Placeholders (`{name}`) must survive the
  translation; `__tests__/unit/i18n.test.ts` enforces it.
- Brand names (OpenStreetMap, Mapillary, CarPlay…) are intentionally left out
  of the table.

What follows the language:

- UI strings in `app/` and `src/components/` (wrapped in `t()`; files that
  already used a local `t` import it as `tr`).
- Voice prompts (`services/tts`), OSRM fallback maneuver text
  (`services/routing/osrmClient.ts`).
- Valhalla maneuver text: online via `directions_options.language`
  (`routingService.ts`), on-device via `PolarisValhalla.instructionLanguage()`
  (native, from `Locale.preferredLanguages`).
- Search understands French category words regardless of language
  (`services/poi/categoryVocabularyFr.ts`).

Jest runs as an en-US device (`jest.setup.i18n.js`); French tests call
`__setAppLanguageForTests('fr')`.

Adding a language: add `xx.ts`, extend `AppLanguage` and `languageForLocale`.

const explicitLanguage = new URLSearchParams(location.search).get('lang');
const preferredLanguage = navigator.languages.find((language) => /^(en|fr)(-|$)/i.test(language));

if (explicitLanguage !== 'en' && /^fr(-|$)/i.test(preferredLanguage ?? '')) {
  const frenchPage = new URL('fr/', location.href);
  frenchPage.hash = location.hash;
  location.replace(frenchPage);
}

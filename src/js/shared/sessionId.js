/**
 * sessionId.js : la session courante est désignée par l'URL (?session=XXXXXXXX),
 * pour le Dashboard comme pour les pages Results et PV.
 */

const SESSION_PAGES = /(^|\/)(dashboard|results|pv)\.html([?#]|$)/;

/** Identifiant normalisé lu dans l'URL, ou '' s'il est absent. */
export function readSessionId(search) {
  return (new URLSearchParams(search || '').get('session') || '').trim().toUpperCase();
}

/** Ajoute ?session= aux liens vers le Dashboard, les résultats et le PV. */
export function keepSessionInLinks(doc, sessionId) {
  if (!sessionId) return;
  doc.querySelectorAll('a[href]').forEach(a => {
    const href = a.getAttribute('href');
    if (!SESSION_PAGES.test(href)) return;
    a.setAttribute('href', `${href.split(/[?#]/)[0]}?session=${encodeURIComponent(sessionId)}`);
  });
}

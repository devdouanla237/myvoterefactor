/** Utilitaires d'affichage partagés par les pages Results (échappement, dates, libellés). */

export const TYPE_LABELS = Object.freeze({
  single: 'Vote simple',
  multiple: 'Vote multiple',
  weighted: 'Vote pondéré'
});

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ESCAPES[c]);
}

export function formatDate(value, fallback = 'Non renseignée') {
  if (value === null || value === undefined || value === '') return fallback;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString('fr-FR');
}

/** Normalise l'identifiant lu dans l'URL (?session=ABCDEFGH). */
export function readSessionId(search) {
  return (new URLSearchParams(search || '').get('session') || '').trim().toUpperCase();
}

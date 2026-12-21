// Non-régression : le sessionId ne se perd plus entre Dashboard, Résultats et PV.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createScrutin, FakeDoc } from './helpers.mjs';
import { readSessionId, keepSessionInLinks } from '../../src/js/shared/sessionId.js';
import { ResultsService } from '../../src/js/results/ResultsService.js';
import { removeKey, loadKey } from '../../src/js/organizer/sessionData.js';

const BASE = 'http://localhost:5173/src/pages/';
const PAGES = ['organizer/dashboard.html', 'results/results.html', 'results/pv.html'];

/** Ouvre une page : applique la correction à ses vrais liens et les résout en URL. */
function visit(url) {
  const path = new URL(url).pathname.replace('/src/pages/', '');
  const html = readFileSync(new URL(`../../src/pages/${path}`, import.meta.url), 'utf8');
  const doc = new FakeDoc([], [...html.matchAll(/<a\s[^>]*?href="([^"]+)"/g)].map(m => m[1]));
  keepSessionInLinks(doc, readSessionId(new URL(url).search));
  return doc.links.map(a => new URL(a.getAttribute('href'), url).href);
}
const linkTo = (url, page) => visit(url).find(href => new URL(href).pathname.endsWith(page));

test('navigation, retour et actualisation gardent la session', () => {
  for (const id of ['NAVSESS1', 'NAVSESS2']) {
    for (const from of PAGES) {
      for (const to of PAGES) {
        const url = linkTo(`${BASE}${from}?session=${id}`, to);
        assert.equal(readSessionId(new URL(url).search), id, `${from} -> ${to}`);
      }
    }
  }
});

test('les autres liens (accueil) ne sont pas modifiés', () => {
  assert.ok(visit(`${BASE}results/pv.html?session=NAVSESS1`)
    .filter(h => h.endsWith('index.html')).length > 0);
});

test('sans session, aucun paramètre vide n’est ajouté', () => {
  assert.ok(visit(`${BASE}organizer/dashboard.html`).every(h => !h.includes('session=')));
});

test('clé enregistrée par le Dashboard : chaque session relit ses propres résultats', async () => {
  const scrutins = [];
  for (const [id, selection] of [['NAVKEYS1', [0]], ['NAVKEYS2', [1]]]) {
    const s = await createScrutin({ sessionId: id, labels: ['A', 'B'], voters: [{ token: id, selection }], withKey: false });
    // Même format que LaunchPage.#prepareKeys
    localStorage.setItem(`p2pve.keys.${id}`, JSON.stringify({ publicKey: s.publicKey, privateKey: s.privateKey }));
    scrutins.push([id, selection[0]]);
  }
  for (const [id, choix] of scrutins) {
    const report = await new ResultsService().compute(id);
    assert.equal(report.sessionId, id);
    assert.equal(report.results.totals[choix], 1);
    assert.equal(report.results.totals[1 - choix] || 0, 0);
  }
  removeKey('NAVKEYS1');
  assert.equal(loadKey('NAVKEYS1'), null);
  assert.ok(loadKey('NAVKEYS2'));
});

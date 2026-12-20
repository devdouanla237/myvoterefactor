import test from 'node:test';
import assert from 'node:assert/strict';
import { createScrutin, FakeDoc, installDownloadStubs, RESULTS_IDS, PV_IDS } from './helpers.mjs';
import { ResultsService } from '../../src/js/results/ResultsService.js';
import { MinutesExporter } from '../../src/js/results/MinutesExporter.js';
import { ChartRenderer } from '../../src/js/results/ChartRenderer.js';
import { ResultsPage } from '../../src/js/results/results-page.js';
import { PvPage } from '../../src/js/results/pv-page.js';
import { readSessionId, escapeHtml } from '../../src/js/results/format.js';

const win = (search, printed = []) => ({ location: { search }, print: () => printed.push(1) });
const LINKS = ['./pv.html', './results.html', 'https://x.test/other'];

async function scrutin(sessionId = 'PAGES001', labels = ['Alice <b>', 'Bob']) {
  return createScrutin({ sessionId, labels, voters: [
    { token: 'p1', selection: [0] }, { token: 'p2', selection: [0] }, { token: 'p3', selection: [1] }, { token: 'p4', selection: null }] });
}

// ---------- affichage : page Résultats ----------
test('page Résultats : affiche scrutin, tableau classé, statistiques, graphiques, vérifications', async () => {
  await scrutin();
  const doc = new FakeDoc(RESULTS_IDS, ['./pv.html', './results.html']);
  const page = new ResultsPage({ doc, win: win('?session=pages001') });
  await page.init();
  const t = id => doc.getElementById(id).textContent;
  assert.equal(t('electionTitle'), 'Scrutin PAGES001'); assert.equal(t('sessionId'), 'PAGES001'); assert.equal(t('electionType'), 'Vote simple');
  assert.equal(t('totalBallots'), '3'); assert.equal(t('validVotes'), '3'); assert.equal(t('invalidVotes'), '0'); assert.equal(t('participationRate'), '75%');
  const rows = doc.getElementById('resultsTableBody').innerHTML;
  assert.ok(rows.indexOf('Alice &lt;b&gt;') < rows.indexOf('Bob'), 'classement décroissant, libellé échappé');
  assert.ok(rows.includes('66.67%') && rows.includes('width:33.33%'));
  assert.ok(doc.getElementById('pieChart').innerHTML.includes('<svg'));
  assert.ok(doc.getElementById('barChart').innerHTML.includes('bar-row'));
  assert.equal(t('resultState'), 'Résultats certifiés');
  assert.equal(doc.getElementById('chainBadge').className, 'status-pill success');
  assert.equal(doc.getElementById('hashBadge').className, 'status-pill success'); assert.equal(t('hashStatus').length, 64);
  assert.equal(doc.getElementById('consensusBadge').className, 'status-pill pending');
  assert.deepEqual(doc.links.map(l => l.getAttribute('href')), ['./pv.html?session=PAGES001', './results.html?session=PAGES001']);
});

test('page Résultats : registre altéré → non certifié ; anomalies listées', async () => {
  const s = await scrutin('PAGES002');
  const repo = s.repository;
  await repo.appendBlock('PAGES002', { ...s.blocks[0].toJSON(), index: 3, encryptedBallot: 'AAAA' });
  const doc = new FakeDoc(RESULTS_IDS);
  await new ResultsPage({ doc, win: win('?session=PAGES002') }).init();
  assert.equal(doc.getElementById('resultState').textContent, 'Registre altéré : non certifié');
  assert.equal(doc.getElementById('chainBadge').className, 'status-pill danger');
  assert.match(doc.getElementById('errorsContainer').innerHTML, /Bloc 3/);
});

test('page Résultats : erreurs (sans session, session inconnue, scrutin ouvert)', async () => {
  for (const [search, expected] of [['', /invalide/], ['?session=NOEXIST1', /Aucun scrutin/]]) {
    const doc = new FakeDoc(RESULTS_IDS);
    await new ResultsPage({ doc, win: win(search) }).init();
    assert.equal(doc.getElementById('resultState').textContent, 'Indisponible');
    assert.match(doc.getElementById('errorsContainer').innerHTML, expected);
  }
  await createScrutin({ sessionId: 'PAGES0OP', labels: ['A', 'B'], voters: [{ token: 'x', selection: [0] }], endsAt: Date.now() + 3_600_000 });
  const doc = new FakeDoc(RESULTS_IDS);
  await new ResultsPage({ doc, win: win('?session=PAGES0OP') }).init();
  assert.equal(doc.getElementById('resultState').textContent, 'Scrutin en cours');
  assert.equal(doc.getElementById('electionTitle').textContent, 'Scrutin PAGES0OP');   // infos affichées malgré tout
  assert.equal(doc.getElementById('chainBadge').className, 'status-pill success');
});

test('page Résultats : Actualiser relance le calcul ; Exporter JSON télécharge le PV de la session', async () => {
  await scrutin('PAGES003');
  const doc = new FakeDoc(RESULTS_IDS);
  const blobs = installDownloadStubs(doc);
  const page = new ResultsPage({ doc, win: win('?session=PAGES003'), exporter: new MinutesExporter() });
  await page.init();
  doc.getElementById('validVotes').textContent = 'x';
  await doc.getElementById('refreshButton').click();
  assert.equal(doc.getElementById('validVotes').textContent, '3');
  await doc.getElementById('exportButton').click();
  assert.equal(doc.downloads.at(-1).filename, 'pv-PAGES003.json');
  const pv = JSON.parse(await blobs.at(-1).text());
  assert.equal(pv.sessionId, 'PAGES003'); assert.equal(pv.results.sessionId, 'PAGES003'); assert.equal(pv.ledger.integrity.valid, true);
});

// ---------- page PV : affichage, intégrité, impression, téléchargement ----------
test('page PV : informations, résultats, vérification, impression et téléchargement', async () => {
  await scrutin('PAGES004');
  const doc = new FakeDoc(PV_IDS, ['./results.html']);
  const blobs = installDownloadStubs(doc);
  const printed = [];
  await new PvPage({ doc, win: win('?session=PAGES004', printed) }).init();
  const t = id => doc.getElementById(id).textContent;
  assert.equal(t('electionTitle'), 'Scrutin PAGES004'); assert.equal(t('electionStatus'), 'Clôturé'); assert.equal(t('ballotCount'), '3');
  assert.equal(t('electionType'), 'Vote simple'); assert.notEqual(t('closingDate'), 'Non renseignée');
  assert.ok(doc.getElementById('resultsContainer').innerHTML.includes('Alice &lt;b&gt;'));
  assert.equal(doc.links[0].getAttribute('href'), './results.html?session=PAGES004');

  await doc.getElementById('verifyButton').click();
  assert.equal(t('integrityStatus'), 'Valide'); assert.equal(doc.getElementById('integrityBadge').className, 'status-badge success');
  assert.equal(doc.getElementById('verifyButton').disabled, false);

  await doc.getElementById('printButton').click();
  assert.equal(printed.length, 1);

  await doc.getElementById('downloadButton').click();
  assert.equal(doc.downloads.at(-1).filename, 'pv-PAGES004.html');
  const html = await blobs.at(-1).text();
  assert.ok(html.includes('PAGES004') && html.includes('VALIDE') && html.includes('window.print()') && html.includes('Alice &lt;b&gt;'));
});

test('page PV : registre altéré signalé ; session inconnue gérée sans exception', async () => {
  const s = await scrutin('PAGES005');
  await s.repository.appendBlock('PAGES005', { ...s.blocks[0].toJSON(), index: 3 });
  const doc = new FakeDoc(PV_IDS);
  await new PvPage({ doc, win: win('?session=PAGES005') }).init();
  await doc.getElementById('verifyButton').click();
  assert.equal(doc.getElementById('integrityStatus').textContent, 'Anomalie');
  assert.equal(doc.getElementById('integrityBadge').className, 'status-badge danger');

  const bad = new FakeDoc(PV_IDS);
  const page = new PvPage({ doc: bad, win: win('') });
  assert.equal(await page.init(), null);
  assert.equal(bad.getElementById('integrityStatus').textContent, 'Indisponible');
  await bad.getElementById('downloadButton').click();           // ne lève pas
  assert.equal(bad.downloads.length, 0);
});

// ---------- exporter, graphiques, utilitaires ----------
test('PV : build sans sessionId refusé ; rendu HTML échappe les données ; « N/D » sans effectif', async () => {
  const exporter = new MinutesExporter();
  await assert.rejects(() => exporter.build({ election: { title: 'x' }, blocks: [], results: {} }), { code: 'NO_SESSION' });
  const data = await exporter.build({
    election: { sessionId: 'EXPORT01', title: '<script>alert(1)</script>', choices: [{ id: '0', label: '"A"' }], type: 'single' }, blocks: [],
    results: { sessionId: 'EXPORT01', choices: [{ id: '0', label: '"A"' }], totals: { 0: 0 }, percentages: { 0: 0 }, expressed: 0, abstentions: 0, turnout: null }
  });
  const html = exporter.renderHTML(data);
  assert.ok(!html.includes('<script>alert') && html.includes('&lt;script&gt;') && html.includes('N/D') && html.includes('0 blocs'));
});

test('graphiques : camembert (cas 0 voix, 1 seul choix, multiples) et barres', () => {
  const box = () => ({ innerHTML: '' });
  const base = { choices: [{ id: '0', label: 'A' }, { id: '1', label: 'B' }], abstentions: 0 };
  let c = box(); ChartRenderer.pie(c, { ...base, totals: { 0: 0, 1: 0 } }); assert.match(c.innerHTML, /Aucune voix/);
  c = box(); ChartRenderer.pie(c, { ...base, totals: { 0: 5, 1: 0 } }); assert.match(c.innerHTML, /<circle/);
  c = box(); ChartRenderer.pie(c, { ...base, totals: { 0: 2, 1: 1 }, abstentions: 1 }); assert.equal((c.innerHTML.match(/<path/g) || []).length, 3);
  c = box(); ChartRenderer.bars(c, { ...base, totals: { 0: 4, 1: 2 } }); assert.match(c.innerHTML, /width:100%/); assert.match(c.innerHTML, /width:50%/);
  assert.doesNotThrow(() => { ChartRenderer.pie(null, { ...base, totals: {} }); ChartRenderer.bars(null, base); });
});

test('format : readSessionId et escapeHtml', () => {
  assert.equal(readSessionId('?session=%20abcd1234 '), 'ABCD1234'); assert.equal(readSessionId(''), ''); assert.equal(readSessionId(undefined), '');
  assert.equal(escapeHtml(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
});

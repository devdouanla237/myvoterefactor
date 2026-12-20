import test from 'node:test';
import assert from 'node:assert/strict';
import { createScrutin, installLocalStorage } from './helpers.mjs';
import { ResultsService, ResultsError } from '../../src/js/results/ResultsService.js';
import { ResultConsensus } from '../../src/js/results/ResultConsensus.js';
import { LedgerRepository } from '../../src/js/ledger/LedgerRepository.js';
import { saveKey } from '../../src/js/organizer/sessionData.js';

// Deux scrutins distincts, volontairement de types et de votes différents
async function twoScrutins() {
  const a = await createScrutin({ sessionId: 'ISOLAT0A', type: 'single', labels: ['Alice', 'Bob', 'Chloé'], voters: [
    { token: 'a1', selection: [0] }, { token: 'a2', selection: [0] }, { token: 'a3', selection: [0] },
    { token: 'a4', selection: [1] }, { token: 'a5', selection: null }] });
  const b = await createScrutin({ sessionId: 'ISOLAT0B', type: 'multiple', maxChoices: 2, labels: ['Oui', 'Non', 'Blanc'], voters: [
    { token: 'b1', selection: [1, 2] }, { token: 'b2', selection: [1] }, { token: 'b3', selection: [2] }] });
  return { a, b };
}

test('1 et 2. aucun vote d’un scrutin dans l’autre', async () => {
  await twoScrutins();
  const svc = new ResultsService();
  const ra = await svc.compute('ISOLAT0A'), rb = await svc.compute('ISOLAT0B');
  assert.deepEqual(ra.results.totals, { 0: 3, 1: 1, 2: 0 });
  assert.deepEqual(rb.results.totals, { 0: 0, 1: 2, 2: 2 });
  assert.equal(ra.results.validBallots, 4); assert.equal(rb.results.validBallots, 3);
  assert.equal(ra.failures.length + rb.failures.length, 0);
  assert.equal(ra.results.sessionId, 'ISOLAT0A'); assert.equal(rb.results.sessionId, 'ISOLAT0B');
  assert.deepEqual(ra.results.choices.map(c => c.label), ['Alice', 'Bob', 'Chloé']);
  assert.deepEqual(rb.results.choices.map(c => c.label), ['Oui', 'Non', 'Blanc']);
});

test('3. statistiques et pourcentages corrects pour chaque scrutin', async () => {
  await twoScrutins();
  const svc = new ResultsService();
  const { results: a } = await svc.compute('ISOLAT0A'), { results: b } = await svc.compute('ISOLAT0B');
  assert.deepEqual(a.percentages, { 0: 75, 1: 25, 2: 0 });
  assert.equal(a.turnout, 80); assert.equal(a.registeredVoters, 5);
  assert.deepEqual(b.percentages, { 0: 0, 1: 50, 2: 50 });
  assert.equal(b.votes, 4); assert.equal(b.turnout, 100); assert.equal(b.registeredVoters, 3);
});

test('4. rechargement : nouveaux objets, résultats relus par session sans confusion', async () => {
  await twoScrutins();
  await new ResultsService().compute('ISOLAT0A');
  await new ResultsService().compute('ISOLAT0B');
  const reloaded = new ResultsService();            // « nouvelle page »
  const sa = await reloaded.loadSaved('ISOLAT0A'), sb = await reloaded.loadSaved('ISOLAT0B');
  assert.equal(sa.sessionId, 'ISOLAT0A'); assert.equal(sb.sessionId, 'ISOLAT0B');
  assert.deepEqual(sa.results.totals, { 0: 3, 1: 1, 2: 0 });
  assert.deepEqual(sb.results.totals, { 0: 0, 1: 2, 2: 2 });
  assert.equal(await reloaded.loadSaved('ZZZZZZZZ'), null);
});

test('4 bis. un résultat enregistré sous une autre session ou périmé est refusé', async () => {
  const { a } = await twoScrutins();
  const svc = new ResultsService();
  const ra = await svc.compute('ISOLAT0A');
  const repo = new LedgerRepository();
  await repo.saveResult('ISOLAT0B', ra);                       // résultat de A rangé chez B
  assert.equal(await svc.loadSaved('ISOLAT0B'), null);
  await repo.saveResult('ISOLAT0A', { ...ra, ledgerLength: 99 }); // registre qui a changé
  assert.equal(await svc.loadSaved('ISOLAT0A'), null);
  void a;
});

test('5. chaque procès-verbal ne contient que son scrutin', async () => {
  await twoScrutins();
  const svc = new ResultsService();
  const { pv: pa } = await svc.buildMinutes('ISOLAT0A'), { pv: pb } = await svc.buildMinutes('ISOLAT0B');
  assert.equal(pa.sessionId, 'ISOLAT0A'); assert.equal(pb.sessionId, 'ISOLAT0B');
  assert.equal(pa.ledger.length, 4); assert.equal(pb.ledger.length, 3);
  const htmlA = svc.exporter.renderHTML(pa), htmlB = svc.exporter.renderHTML(pb);
  assert.ok(htmlA.includes('Alice') && !htmlA.includes('Oui') && !htmlA.includes('ISOLAT0B'));
  assert.ok(htmlB.includes('Oui') && !htmlB.includes('Alice') && !htmlB.includes('ISOLAT0A'));
  assert.equal(svc.exporter.filename(pa, 'html'), 'pv-ISOLAT0A.html');
  const tokensA = new Set(pa.ledger.blocks.map(b => b.tokenHash));
  assert.ok(pb.ledger.blocks.every(b => !tokensA.has(b.tokenHash)));
});

test('un PV refuse des résultats d’une autre session', async () => {
  await twoScrutins();
  const svc = new ResultsService();
  const ra = await svc.compute('ISOLAT0A');
  const s = await svc.loadSession('ISOLAT0B');
  await assert.rejects(() => svc.exporter.build({ election: s.election, blocks: s.blocks, results: ra.results }), { code: 'SESSION_MISMATCH' });
});

test('injection d’un bloc étranger dans le registre : écarté, résultats inchangés, signalé', async () => {
  const { a, b } = await twoScrutins();
  const repo = new LedgerRepository();
  const intrus = { ...b.blocks[0].toJSON(), index: 4 };       // bloc de B glissé dans A
  await repo.appendBlock('ISOLAT0A', intrus);
  const report = await new ResultsService().compute('ISOLAT0A');
  assert.deepEqual(report.results.totals, { 0: 3, 1: 1, 2: 0 });
  assert.equal(report.failures.some(f => f.code === 'FOREIGN_BLOCK' && f.index === 4), true);
  assert.equal(report.audit.valid, false);                      // chaînage rompu : détecté aussi
  void a;
});

test('clé d’un autre scrutin : aucun bulletin déchiffré, aucun résultat inventé', async () => {
  const { b } = await twoScrutins();
  saveKey('ISOLAT0A', b.privateKey);
  const report = await new ResultsService().compute('ISOLAT0A');
  assert.equal(report.failures.length, 4); assert.equal(report.results.validBallots, 0);
});

test('consensus : les hashs reçus des pairs sont rangés par session', async () => {
  const handlers = {};
  const router = { registerHandler: (t, fn) => { handlers[t] = fn; return () => { }; } };
  const hashOf = c => 'a'.repeat(63) + c;
  const stopA = ResultConsensus.attach(router, 'ISOLAT0A');
  handlers.RESULT_HASH({ payload: { resultHash: hashOf('1'), ledgerLength: 4 }, from: 'peer-1' }, { from: 'peer-1' });
  assert.equal(ResultConsensus.remoteFor('ISOLAT0A').length, 1);
  assert.equal(ResultConsensus.remoteFor('ISOLAT0B').length, 0);
  handlers.RESULT_HASH({ payload: { resultHash: 'zz', ledgerLength: 1 } }, { from: 'p' }); // invalide : ignoré
  assert.equal(ResultConsensus.remoteFor('ISOLAT0A').length, 1);
  stopA();
  assert.equal(ResultConsensus.remoteFor('ISOLAT0A').length, 0);
  const { a } = await twoScrutins(); void a;
  const svc = new ResultsService();
  const ra = await svc.compute('ISOLAT0A'), rb = await svc.compute('ISOLAT0B');
  assert.notEqual(ra.consensus.resultHash, rb.consensus.resultHash);
});

test('erreurs : session invalide, inconnue, scrutin ouvert, clé absente', async () => {
  installLocalStorage();
  const svc = new ResultsService();
  await assert.rejects(() => svc.compute('abc'), { code: 'BAD_SESSION_ID' });
  await assert.rejects(() => svc.compute('NOEXIST1'), { code: 'ELECTION_NOT_FOUND' });
  await createScrutin({ sessionId: 'OPEN0001', labels: ['A', 'B'], voters: [{ token: 'x', selection: [0] }], endsAt: Date.now() + 3_600_000 });
  await assert.rejects(() => svc.compute('OPEN0001'), err => err instanceof ResultsError && err.code === 'ELECTION_OPEN');
  assert.equal((await svc.compute('OPEN0001', { allowOpen: true })).results.validBallots, 1);
  await createScrutin({ sessionId: 'NOKEY001', labels: ['A', 'B'], voters: [{ token: 'x', selection: [0] }], withKey: false });
  await assert.rejects(() => svc.compute('NOKEY001'), { code: 'KEY_NOT_FOUND' });
  assert.equal((await svc.inspect('NOKEY001')).audit.valid, true);   // l'intégrité ne demande pas la clé
});

test('session enregistrée avec un autre sessionId : SESSION_MISMATCH', async () => {
  const { a } = await twoScrutins();
  const svc = new ResultsService({ readElection: () => a.election.toJSON() });
  await assert.rejects(() => svc.loadSession('ISOLAT0B'), { code: 'SESSION_MISMATCH' });
});

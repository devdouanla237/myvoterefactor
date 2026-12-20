import test from 'node:test';
import assert from 'node:assert/strict';
import { createScrutin } from './helpers.mjs';
import { TallyEngine } from '../../src/js/results/TallyEngine.js';
import { ResultsCalculator } from '../../src/js/results/ResultsCalculator.js';

const calc = new ResultsCalculator();
const E = (type, extra = {}) => ({ type, choices: [{ id: 0, label: 'A' }, { id: 1, label: 'B' }, { id: 2, label: 'C' }], ...extra });

test('normalizeBallot : accepte le format réel [2] et [0,3] ainsi que les anciens formats', () => {
  const t = new TallyEngine();
  assert.deepEqual(t.normalizeBallot('[2]').choices, ['2']);
  assert.deepEqual(t.normalizeBallot('[0,3]').choices, ['0', '3']);
  assert.deepEqual(t.normalizeBallot(JSON.stringify({ choiceId: 'x', weight: 4 })), { choices: ['x'], weight: 4 });
  assert.deepEqual(t.normalizeBallot('{"choices":[1]}').choices, ['1']);
  assert.throws(() => t.normalizeBallot(null), /illisible/);
});

test('count : déchiffrement réel RSA-OAEP, poids pris dans le scrutin', async () => {
  const s = await createScrutin({ sessionId: 'TALLY001', type: 'weighted', labels: ['A', 'B'], voters: [
    { token: 't1', weight: 3, selection: [0] }, { token: 't2', weight: 2, selection: [1] }, { token: 't3', selection: null }] });
  const { decrypted, failures } = await new TallyEngine().count(s.blocks, s.privateKey, s.election);
  assert.equal(failures.length, 0);
  assert.deepEqual(decrypted.map(d => [d.choices, d.weight]), [[['0'], 3], [['1'], 2]]);
});

test('count : un bloc corrompu n’interrompt pas le lot', async () => {
  const s = await createScrutin({ sessionId: 'TALLY002', labels: ['A', 'B'], voters: [
    { token: 'a', selection: [0] }, { token: 'b', selection: [1] }, { token: 'c', selection: [0] }] });
  const bad = s.blocks.map(b => b.toJSON());
  bad[1].encryptedBallot = 'AAAA';
  const { decrypted, failures } = await new TallyEngine().count(bad, s.privateKey, s.election);
  assert.equal(decrypted.length, 2);
  assert.deepEqual(failures.map(f => [f.index, f.code]), [[1, 'DECRYPT_FAILED']]);
});

test('count : un bloc d’un autre scrutin est écarté (FOREIGN_BLOCK)', async () => {
  const a = await createScrutin({ sessionId: 'TALLY00A', labels: ['A', 'B'], voters: [{ token: 'x', selection: [0] }] });
  const b = await createScrutin({ sessionId: 'TALLY00B', labels: ['A', 'B'], voters: [{ token: 'y', selection: [1] }] });
  const { decrypted, failures } = await new TallyEngine().count([...a.blocks, ...b.blocks], a.privateKey, a.election);
  assert.equal(decrypted.length, 1);
  assert.equal(failures[0].code, 'FOREIGN_BLOCK');
});

test('count : registre invalide → TypeError', async () => {
  await assert.rejects(() => new TallyEngine().count(null, {}), TypeError);
});

test('calcul single : totaux, pourcentages, abstention, participation', () => {
  const r = calc.calculate([{ choices: ['0'] }, { choices: ['0'] }, { choices: ['1'] }, { choices: [] }], E('single'), 8);
  assert.deepEqual(r.totals, { 0: 2, 1: 1, 2: 0 });
  assert.deepEqual(r.percentages, { 0: 66.67, 1: 33.33, 2: 0 });
  assert.equal(r.abstentions, 1); assert.equal(r.expressed, 3); assert.equal(r.validBallots, 4);
  assert.equal(r.turnout, 50); assert.equal(r.abstentionRate, 12.5);
});

test('calcul single/weighted : plus d’un choix = bulletin invalide', () => {
  for (const type of ['single', 'weighted']) {
    const r = calc.calculate([{ choices: ['0', '1'], weight: 1 }, { choices: ['2'], weight: 1 }], E(type), 2);
    assert.equal(r.invalidBallots, 1, type); assert.equal(r.totals[2], 1, type);
  }
});

test('calcul multiple : une voix par case, maxChoices respecté', () => {
  const r = calc.calculate([{ choices: ['0', '1'] }, { choices: ['1', '2'] }, { choices: ['0', '1', '2'] }], E('multiple', { maxChoices: 2 }), 3);
  assert.deepEqual(r.totals, { 0: 1, 1: 2, 2: 1 });
  assert.equal(r.invalidBallots, 1); assert.equal(r.votes, 4);
  assert.deepEqual(r.percentages, { 0: 25, 1: 50, 2: 25 });
});

test('calcul pondéré : somme des poids', () => {
  const r = calc.calculate([{ choices: ['0'], weight: 5 }, { choices: ['1'], weight: 2 }, { choices: ['0'], weight: 1 }], E('weighted'), 3);
  assert.deepEqual(r.totals, { 0: 6, 1: 2, 2: 0 });
  assert.equal(r.percentages[0], 75);
});

test('calcul : choix inconnu invalide, scrutin vide sans NaN, type inconnu et entrées incomplètes', () => {
  assert.equal(calc.calculate([{ choices: ['9'] }], E('single'), 1).invalidBallots, 1);
  const empty = calc.calculate([], E('single'), 0);
  assert.deepEqual(empty.percentages, { 0: 0, 1: 0, 2: 0 }); assert.equal(empty.turnout, null);
  assert.throws(() => calc.calculate([], E('ranked'), 1), /inconnu/);
  assert.throws(() => calc.calculate(null, E('single'), 1), TypeError);
});

test('de bout en bout : vrais bulletins chiffrés comptés comme voix, pas comme abstentions', async () => {
  const s = await createScrutin({ sessionId: 'TALLY003', labels: ['A', 'B', 'C'], voters: [
    { token: '1', selection: [2] }, { token: '2', selection: [2] }, { token: '3', selection: [0] }, { token: '4', selection: null }] });
  const { decrypted } = await new TallyEngine().count(s.blocks, s.privateKey, s.election);
  const r = calc.calculate(decrypted, s.election, s.election.voters.length);
  assert.deepEqual(r.totals, { 0: 1, 1: 0, 2: 2 });
  assert.equal(r.abstentions, 0); assert.equal(r.turnout, 75); assert.equal(r.sessionId, 'TALLY003');
});

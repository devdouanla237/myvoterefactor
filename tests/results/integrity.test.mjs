import test from 'node:test';
import assert from 'node:assert/strict';
import { createScrutin } from './helpers.mjs';
import { BlockIntegrity } from '../../src/js/results/BlockIntegrity.js';
import { AuditManager } from '../../src/js/results/AuditManager.js';
import { Ledger } from '../../src/js/ledger/Ledger.js';

const make = async () => (await createScrutin({ sessionId: 'INTEG001', labels: ['A', 'B'], voters: ['a', 'b', 'c'].map(t => ({ token: t, selection: [0] })) })).blocks.map(b => b.toJSON());

test('une chaîne produite par Block/Ledger est valide, avec le même hash que Block.computeHash', async () => {
  const blocks = await make();
  const report = await BlockIntegrity.verify(blocks);
  assert.equal(report.valid, true); assert.equal(report.length, 3);
  const ledger = new Ledger(); await ledger.load(blocks);
  assert.equal(report.headHash, await ledger.getLastHash());
  assert.equal((await ledger.verifyChain()).valid, true);
});

test('registre vide : valide, tête GENESIS', async () => {
  assert.deepEqual(await BlockIntegrity.verify([]), { valid: true, invalidIndex: null, reason: 'Chaîne valide.', length: 0, headHash: 'GENESIS' });
});

test('bloc altéré : le bloc suivant est localisé', async () => {
  const blocks = await make();
  blocks[0] = { ...blocks[0], timestamp: blocks[0].timestamp + 1 };
  const r = await BlockIntegrity.verify(blocks);
  assert.equal(r.valid, false); assert.equal(r.invalidIndex, 1); assert.match(r.reason, /précédente/);
});

test('prevHash du premier bloc, index, doublon de jeton, format, type', async () => {
  const blocks = await make();
  assert.equal((await BlockIntegrity.verify([{ ...blocks[0], prevHash: 'f'.repeat(64) }])).invalidIndex, 0);
  assert.equal((await BlockIntegrity.verify([blocks[1]])).valid, false);
  assert.equal((await BlockIntegrity.verify([blocks[0], { ...blocks[1], tokenHash: blocks[0].tokenHash }])).reason, 'Jeton déjà utilisé.');
  assert.match((await BlockIntegrity.verify([{ ...blocks[0], receiptHash: 'x' }])).reason, /Format/);
  assert.equal((await BlockIntegrity.verify('nope')).invalidIndex, -1);
});

test('AuditManager : une empreinte par bloc, « — » pour un bloc illisible', async () => {
  const blocks = await make();
  const audit = await new AuditManager().inspect([blocks[0], { index: 1 }]);
  assert.equal(audit.blocks.length, 2); assert.equal(audit.blocks[0].hash.length, 64); assert.equal(audit.blocks[1].hash, '—');
  assert.equal(audit.valid, false);
});

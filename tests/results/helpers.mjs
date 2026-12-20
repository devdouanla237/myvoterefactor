import 'fake-indexeddb/auto';
import { Election } from '../../src/js/election/Election.js';
import { Block } from '../../src/js/ledger/Block.js';
import { generateKeyPair } from '../../src/js/crypto/keys.js';
import { encryptBallot } from '../../src/js/crypto/ballot.js';
import { buildVoters, generateSalt } from '../../src/js/organizer/tokenHash.js';
import { saveElection, saveKey } from '../../src/js/organizer/sessionData.js';
import { LedgerRepository } from '../../src/js/ledger/LedgerRepository.js';

// localStorage minimal (Node n'en fournit pas)
export function installLocalStorage() {
  const data = new Map();
  globalThis.localStorage = {
    getItem: k => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: k => data.delete(k),
    clear: () => data.clear()
  };
}
installLocalStorage();

const CLOSED = () => Date.now() - 60_000;

/**
 * Crée un scrutin complet et le range dans le stockage, sous son sessionId :
 *   { sessionId, type, labels:[...], voters:[{token, weight?, selection|null}], maxChoices?, endsAt? }
 * `selection` = tableau d'ids de choix (null : le jeton n'a pas voté).
 */
export async function createScrutin({ sessionId, type = 'single', labels, voters, maxChoices, endsAt = CLOSED(), withKey = true }) {
  const { publicKey, privateKey } = await generateKeyPair();
  const salt = generateSalt();
  const list = await buildVoters(voters.map(v => ({ token: v.token, weight: v.weight ?? 1 })), salt);
  const election = new Election({
    sessionId, title: `Scrutin ${sessionId}`, description: `Description ${sessionId}`, type,
    choices: labels.map((label, id) => ({ id, label })),
    endsAt, ...(type === 'multiple' ? { maxChoices } : {}), publicKey, salt, voters: list
  });
  const blocks = [];
  let prevHash = Block.GENESIS;
  for (let i = 0; i < voters.length; i++) {
    if (!voters[i].selection) continue;
    const block = new Block({
      index: blocks.length, tokenHash: list[i].tokenHash,
      encryptedBallot: await encryptBallot(publicKey, [...voters[i].selection].sort((a, b) => a - b)),
      prevHash, timestamp: 1_700_000_000_000 + i, receiptHash: `${sessionId}R${i}`.padEnd(16, '0')
    });
    blocks.push(block);
    prevHash = await block.computeHash();
  }
  saveElection(sessionId, election.toJSON());
  if (withKey) saveKey(sessionId, privateKey);
  const repository = new LedgerRepository();
  await repository.clear(sessionId);
  await repository.save(sessionId, blocks.map(b => b.toJSON()));
  return { sessionId, election, blocks, publicKey, privateKey, salt, repository };
}

// --------------------------- faux DOM ---------------------------
export class FakeEl {
  constructor(id) {
    this._text = '';
    Object.assign(this, { id, innerHTML: '', className: '', disabled: false, hidden: false, style: {}, dataset: {}, listeners: {}, attrs: {} });
  }
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v); }  // comme un vrai nœud DOM
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  async click() { this.clicked = (this.clicked || 0) + 1; for (const fn of this.listeners.click ?? []) await fn({}); }
  getAttribute(n) { return this.attrs[n] ?? null; }
  setAttribute(n, v) { this.attrs[n] = v; }
}

export class FakeDoc {
  constructor(ids, hrefs = []) {
    this.els = new Map(ids.map(id => [id, new FakeEl(id)]));
    this.links = hrefs.map(h => { const a = new FakeEl(); a.attrs.href = h; return a; });
    this.downloads = [];
  }
  getElementById(id) { return this.els.get(id) ?? null; }
  querySelectorAll() { return this.links; }
  createElement() {
    const a = new FakeEl();
    a.click = () => { this.downloads.push({ href: a.href, filename: a.download }); };
    return a;
  }
}

export function installDownloadStubs(doc) {
  const blobs = [];
  globalThis.document = doc;
  globalThis.URL.createObjectURL = blob => { blobs.push(blob); return `blob:${blobs.length}`; };
  globalThis.URL.revokeObjectURL = () => { };
  return blobs;
}

export const RESULTS_IDS = ['refreshButton', 'exportButton', 'electionTitle', 'electionDescription', 'sessionId', 'electionType', 'totalBallots', 'validVotes', 'invalidVotes', 'participationRate', 'resultState', 'resultsTableBody', 'pieChart', 'barChart', 'chainStatus', 'chainBadge', 'hashStatus', 'hashBadge', 'consensusStatus', 'consensusBadge', 'errorsContainer'];
export const PV_IDS = ['verifyButton', 'printButton', 'downloadButton', 'electionStatus', 'ballotCount', 'integrityStatus', 'electionTitle', 'sessionId', 'electionType', 'closingDate', 'electionDescription', 'integrityBadge', 'integrityMessage', 'integrityDetails', 'resultsContainer'];

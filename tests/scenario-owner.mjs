import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
globalThis.IDBKeyRange = IDBKeyRange;
const R = new URL("../src/js/", import.meta.url).href;
const { LedgerRepository } = await import(R + "ledger/LedgerRepository.js");
const { attachPersistence } = await import(R + "ledger/ledgerPersistence.js");
const { Ledger } = await import(R + "ledger/Ledger.js");
const { BlockValidator } = await import(R + "ledger/BlockValidator.js");
const { Election } = await import(R + "election/Election.js");
const { VoteService } = await import(R + "voter/VoteService.js");
const { EligibilityService } = await import(R + "voter/EligibilityService.js");
const { generateKeyPair } = await import(R + "crypto/keys.js");
const { TokenHasher } = await import(R + "organizer/TokenHasher.js");

const sleep = ms => new Promise(r => setTimeout(r, ms));
const hasher = new TokenHasher();
const voters = await hasher.buildVoters([{ token: "T1", weight: 1 }, { token: "T2", weight: 1 }]);
const { publicKey } = await generateKeyPair();
const election = Election.fromDraft(
  { title: "Test", description: "", type: "single", endAt: new Date(Date.now() + 3600e3).toISOString(),
    choices: [{ label: "A" }, { label: "B" }] },
  { sessionId: "ABCD1234", publicKey, salt: hasher.salt, voters });

// Un "navigateur" = sa propre base IndexedDB
async function browser(name) {
  const repo = new LedgerRepository();
  globalThis.indexedDB = new IDBFactory();          // base propre à ce navigateur
  await repo._open();
  return { name, repo };
}
async function boot(b) {                             // = ouverture de la page de vote
  const ledger = new Ledger({ validator: new BlockValidator({ isAuthorized: h => election.isAuthorized(h) }) });
  await attachPersistence(ledger, election.sessionId, b.repo);
  return ledger;
}
async function check(b, ledger, token) {
  const el = new EligibilityService({ election, ledger,
    hasLocalReceipt: async h => (await b.repo.loadReceipt(election.sessionId, h))?.owned === true });
  const r = await el.check(token);
  let own = null;
  if (!r.ok && r.code === "DUPLICATE_TOKEN") own = await VoteService.loadReceipt({ repo: b.repo, election, tokenHash: r.tokenHash });
  return { code: r.ok ? "OK" : r.code, owner: Boolean(own) };
}

const chrome = await browser("Chrome (Alice)");
const firefox = await browser("Firefox (autre)");
const bob = await browser("Bob");

let lc = await boot(chrome), lf = await boot(firefox), lb = await boot(bob);

// Alice vote ; le bloc est "diffusé" à Firefox et Bob
const el = new EligibilityService({ election, ledger: lc, hasLocalReceipt: async () => false });
const vs = new VoteService({ election, ledger: lc, eligibility: el, repo: chrome.repo,
  publish: block => { lf.appendBlock(block.toJSON()); lb.appendBlock(block.toJSON()); } });
const receipt = await vs.cast("T1", [0]);
await sleep(300);
console.log("Alice a voté, reçu", receipt.receiptHash);

console.log("Chrome  (même session, sans recharger) :", await check(chrome, lc, "T1"));
console.log("Firefox (même jeton T1)               :", await check(firefox, lf, "T1"));

// Alice recharge sa page : nouveau Ledger restauré depuis IndexedDB
const lc2 = await boot(chrome);
console.log("Chrome après rechargement              :", await check(chrome, lc2, "T1"));
const lf2 = await boot(firefox);
console.log("Firefox après rechargement             :", await check(firefox, lf2, "T1"));
console.log("Bob avec T2                            :", await check(bob, lb, "T2"));
import { Election } from '../election/Election.js';
import { LedgerRepository } from '../ledger/LedgerRepository.js';
import { loadElection, loadKey } from '../organizer/sessionData.js';
import { SessionStore } from '../organizer/SessionStore.js';
import { TallyEngine } from './TallyEngine.js';
import { ResultsCalculator } from './ResultsCalculator.js';
import { ResultConsensus } from './ResultConsensus.js';
import { AuditManager } from './AuditManager.js';
import { MinutesExporter } from './MinutesExporter.js';

const SESSION_ID = /^[A-Z0-9]{8}$/;

export class ResultsError extends Error {
  constructor(code, message) { super(message); this.name = 'ResultsError'; this.code = code; }
}

/**
 * Unique point d'entrée des pages Results. Toute lecture se fait par `sessionId` :
 *   scrutin  -> loadElection(sessionId)        (organizer/sessionData.js)
 *   blocs    -> LedgerRepository.load(sessionId)
 *   clé      -> loadKey(sessionId) ou LedgerRepository.loadPrivateKey(sessionId) (clé révélée)
 *   résultat -> LedgerRepository.saveResult / loadResult
 * Aucune clé globale : deux scrutins ne peuvent pas se contaminer.
 */
export class ResultsService {
  constructor({
    repository = new LedgerRepository(), readElection = loadElection, readKey = loadKey,
    readStatus = id => new SessionStore().get(id)?.status ?? null,
    engine = new TallyEngine(), calculator = new ResultsCalculator(),
    audit = new AuditManager(), exporter = new MinutesExporter(), now = () => Date.now()
  } = {}) {
    Object.assign(this, { repository, readElection, readKey, readStatus, engine, calculator, audit, exporter, now });
  }

  static checkSessionId(sessionId) {
    if (!SESSION_ID.test(sessionId || '')) throw new ResultsError('BAD_SESSION_ID', 'Identifiant de session absent ou invalide (8 caractères A-Z, 0-9).');
    return sessionId;
  }

  /** Scrutin + registre + clé de CETTE session. */
  async loadSession(sessionId) {
    ResultsService.checkSessionId(sessionId);
    const raw = this.readElection(sessionId);
    if (!raw) throw new ResultsError('ELECTION_NOT_FOUND', `Aucun scrutin enregistré pour la session ${sessionId}.`);
    let election;
    try { election = Election.fromJSON(raw); } catch (e) { throw new ResultsError('BAD_ELECTION', e.message); }
    if (election.sessionId !== sessionId) throw new ResultsError('SESSION_MISMATCH', 'Le scrutin enregistré appartient à une autre session.');
    const blocks = await this.repository.load(sessionId);
    const privateKey = this.readKey(sessionId) ?? await this.repository.loadPrivateKey(sessionId) ?? null;
    let status = null;
    try { status = this.readStatus(sessionId); } catch { /* statut indisponible */ }
    const closed = !election.isOpen(this.now()) || status === 'close';
    return { sessionId, election, blocks, privateKey, closed };
  }

  static integrityOf({ blocks: _rows, ...integrity }) { return integrity; }

  static summary(election, closed) {
    return {
      sessionId: election.sessionId, title: election.title, description: election.description,
      type: election.type, choices: election.choices.map(c => ({ ...c })), maxChoices: election.maxChoices,
      endsAt: election.endsAt, registeredVoters: election.voters.length, closed
    };
  }

  /** Informations et intégrité, sans clé privée : utilisable à tout moment. */
  async inspect(sessionId) {
    const s = await this.loadSession(sessionId);
    return { sessionId, election: ResultsService.summary(s.election, s.closed), audit: await this.audit.inspect(s.blocks), ledgerLength: s.blocks.length };
  }

  /** Dépouillement complet de la session, enregistré sous sa propre clé. */
  async compute(sessionId, { allowOpen = false } = {}) {
    const s = await this.loadSession(sessionId);
    if (!s.closed && !allowOpen) throw new ResultsError('ELECTION_OPEN', 'Le scrutin n’est pas clos : le dépouillement est impossible.');
    if (!s.privateKey) throw new ResultsError('KEY_NOT_FOUND', 'Clé privée introuvable pour cette session.');
    const audit = await this.audit.inspect(s.blocks);
    const tally = await this.engine.count(s.blocks, s.privateKey, s.election);
    const results = this.calculator.calculate(tally.decrypted, s.election, s.election.voters.length);
    const consensus = await ResultConsensus.compare(results, ResultConsensus.remoteFor(sessionId));
    const report = {
      sessionId, election: ResultsService.summary(s.election, s.closed), results, audit, consensus,
      failures: tally.failures, ledgerLength: s.blocks.length, headHash: audit.headHash ?? null, computedAt: results.computedAt
    };
    await this.repository.saveResult(sessionId, report);
    return report;
  }

  /** Résultat enregistré, seulement s'il appartient à cette session et au registre actuel. */
  async loadSaved(sessionId) {
    ResultsService.checkSessionId(sessionId);
    const saved = await this.repository.loadResult(sessionId);
    if (!saved || saved.sessionId !== sessionId || saved.results?.sessionId !== sessionId) return null;
    const blocks = await this.repository.load(sessionId);
    return saved.ledgerLength === blocks.length ? saved : null;
  }

  /** Procès-verbal de la session (résultat enregistré ou recalculé). */
  async buildMinutes(sessionId, options) {
    const report = await this.loadSaved(sessionId) ?? await this.compute(sessionId, options);
    const s = await this.loadSession(sessionId);
    const pv = await this.exporter.build({
      election: s.election, blocks: s.blocks, results: report.results, consensus: report.consensus,
      failures: report.failures, integrity: ResultsService.integrityOf(report.audit)
    });
    return { pv, report };
  }
}

import { decryptBallot } from '../crypto/ballot.js';

/**
 * Déchiffre les bulletins d'UN scrutin. Chaque bloc est traité indépendamment :
 * un échec n'interrompt pas le lot. Quand `election` est fourni :
 *  - un bloc dont le tokenHash n'est pas autorisé par ce scrutin est écarté (FOREIGN_BLOCK) ;
 *  - le poids vient de election.getWeight(tokenHash), jamais du contenu du bulletin.
 */
export class TallyEngine {
  constructor({ decrypt = decryptBallot } = {}) { this.decrypt = decrypt; }

  /** Accepte le format réel du vote ([2], [0,3]) et les anciens formats objet. */
  normalizeBallot(value) {
    let ballot = value;
    if (typeof value === 'string') {
      try { ballot = JSON.parse(value); } catch { ballot = [value]; }
    }
    let choices;
    if (Array.isArray(ballot)) choices = ballot;
    else if (typeof ballot === 'number' || typeof ballot === 'string') choices = [ballot];
    else if (ballot && typeof ballot === 'object') {
      choices = Array.isArray(ballot.choices) ? ballot.choices
        : Array.isArray(ballot.choiceIds) ? ballot.choiceIds
          : ballot.choiceId != null ? [ballot.choiceId]
            : ballot.choice != null ? [ballot.choice] : [];
    } else throw new Error('Contenu de bulletin illisible.');
    return { choices: choices.map(String), weight: Number(ballot?.weight ?? ballot?.voterWeight ?? 1) };
  }

  async count(blocks, privateKeyJwk, election = null) {
    if (!Array.isArray(blocks)) throw new TypeError('Le registre est invalide.');
    const decrypted = [], failures = [];
    for (const block of blocks) {
      const index = Number.isInteger(block?.index) ? block.index : -1;
      try {
        if (!block || typeof block.encryptedBallot !== 'string') throw new Error('Bloc ou bulletin absent.');
        if (election && !election.isAuthorized(block.tokenHash)) {
          failures.push({ index, code: 'FOREIGN_BLOCK', reason: 'Bloc étranger à ce scrutin : ignoré.' });
          continue;
        }
        const ballot = this.normalizeBallot(await this.decrypt(privateKeyJwk, block.encryptedBallot));
        decrypted.push({
          index, choices: ballot.choices,
          weight: election ? election.getWeight(block.tokenHash) : ballot.weight,
          timestamp: block.timestamp, receiptHash: block.receiptHash
        });
      } catch (error) {
        failures.push({ index, code: error.code || 'DECRYPT_FAILED', reason: error.message || 'Déchiffrement impossible.' });
      }
    }
    return { decrypted, failures };
  }
}

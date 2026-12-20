import { Block } from '../ledger/Block.js';

/**
 * Vérification de la chaîne du registre, fondée sur Block (format + hash) :
 * le hash est celui du contrat (Block.computeHash), jamais recalculé ici.
 */
export class BlockIntegrity {

  /** Hash SHA-256 d'un bloc ; lève BAD_FORMAT si le bloc est mal formé. */
  static async hash(block) {
    return new Block(block).computeHash();
  }

  static async verify(blocks) {
    if (!Array.isArray(blocks)) {
      return { valid: false, invalidIndex: -1, reason: 'Le registre doit être un tableau.' };
    }
    const seenTokens = new Set();
    let previousHash = Block.GENESIS;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      const problem = Block.checkFormat(b);
      if (problem) return { valid: false, invalidIndex: i, reason: `Format de bloc invalide : ${problem}` };
      if (b.index !== i) return { valid: false, invalidIndex: i, reason: 'Index de bloc incorrect.' };
      if (seenTokens.has(b.tokenHash)) return { valid: false, invalidIndex: i, reason: 'Jeton déjà utilisé.' };
      seenTokens.add(b.tokenHash);
      if (b.prevHash !== previousHash) return { valid: false, invalidIndex: i, reason: 'Empreinte précédente incorrecte.' };
      previousHash = await this.hash(b);
    }
    return { valid: true, invalidIndex: null, reason: 'Chaîne valide.', length: blocks.length, headHash: previousHash };
  }
}

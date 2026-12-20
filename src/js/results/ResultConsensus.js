const HASH = /^[a-f0-9]{64}$/;

/** Empreinte canonique des résultats d'un scrutin et comparaison des messages RESULT_HASH. */
export class ResultConsensus {
  // Hashs reçus des pairs, séparés par session : jamais de mélange entre scrutins.
  static #remote = new Map();

  static remoteFor(sessionId) { return [...(this.#remote.get(sessionId)?.values() ?? [])]; }

  static canonical(result) {
    return JSON.stringify({
      sessionId: result.sessionId ?? null, type: result.type,
      totals: Object.fromEntries(Object.entries(result.totals).sort()),
      percentages: Object.fromEntries(Object.entries(result.percentages).sort()),
      abstentions: result.abstentions, expressed: result.expressed,
      validBallots: result.validBallots, turnout: result.turnout
    });
  }

  static async hash(result) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(this.canonical(result)));
    return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
  }

  static async compare(localResult, remoteHashes = []) {
    const resultHash = await this.hash(localResult);
    const peers = remoteHashes.filter(x => x && HASH.test(x.resultHash));
    const matching = peers.filter(x => x.resultHash === resultHash).length;
    return { resultHash, matching, checked: peers.length, consistent: peers.every(x => x.resultHash === resultHash) };
  }

  /** Écoute RESULT_HASH pour la session `sessionId` ; retourne la fonction d'arrêt. */
  static attach(router, sessionId, onUpdate = () => { }) {
    if (!router?.registerHandler) throw new Error('Routeur indisponible.');
    if (!sessionId) throw new Error('sessionId requis.');
    const unregister = router.registerHandler('RESULT_HASH', (message, meta) => {
      const { resultHash, ledgerLength } = message.payload || {};
      if (!HASH.test(resultHash || '') || !Number.isInteger(ledgerLength)) return;
      const from = meta?.from ?? message.from;
      if (!this.#remote.has(sessionId)) this.#remote.set(sessionId, new Map());
      this.#remote.get(sessionId).set(from, { resultHash, ledgerLength, receivedAt: message.timestamp });
      onUpdate(this.remoteFor(sessionId));
    });
    return () => { this.#remote.delete(sessionId); if (typeof unregister === 'function') unregister(); };
  }

  static async broadcast(result, router, ledgerLength) {
    const resultHash = await this.hash(result);
    if (router?.create && router?.broadcast) {
      await router.broadcast(router.create('RESULT_HASH', { resultHash, ledgerLength }));
    }
    return resultHash;
  }
}

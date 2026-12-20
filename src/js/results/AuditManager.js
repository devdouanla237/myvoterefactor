import { BlockIntegrity } from './BlockIntegrity.js';

/** Rapport d'audit : verdict d'intégrité + empreinte de chaque bloc lisible. */
export class AuditManager {
  async inspect(blocks) {
    const integrity = await BlockIntegrity.verify(blocks);
    const rows = await Promise.all((blocks || []).map(async (b, i) => ({
      index: b?.index ?? i,
      hash: await BlockIntegrity.hash(b).catch(() => '—'),
      timestamp: b?.timestamp ?? null,
      receiptHash: b?.receiptHash ?? '—'
    })));
    return { ...integrity, blocks: rows };
  }
}

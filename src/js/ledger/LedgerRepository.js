/**
 * LedgerRepository.js : sauvegarde locale du registre (IndexedDB) pour survivre
 * à un rafraîchissement de la page.
 *
 * Trois choses sont stockées, par session :
 *   - les blocs du registre            (store "blocks", clé [sessionId, index])
 *   - le reçu de l'électeur            (store "meta", clé "<sessionId>:receipt")
 *   - la clé privée révélée / résultat (store "meta", clés "<sessionId>:privateKey" et ":result")
 *
 * Si IndexedDB est indisponible (navigation privée stricte...), un repli sur
 * localStorage est utilisé pour que l'application continue de fonctionner.
 *
 * Utilisation :
 *   const repo = new LedgerRepository();
 *   await repo.appendBlock(sessionId, block);      // un bloc
 *   const blocks = await repo.load(sessionId);     // tableau trié par index
 *   await repo.saveResult(sessionId, result);
 */

const DB_NAME = "p2pve-ledger";
const DB_VERSION = 1;
const STORE_BLOCKS = "blocks";
const STORE_META = "meta";
const LS_PREFIX = "p2pve.ledger.";


function requestToPromise(request) {

    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}


function transactionDone(tx) {

    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error ?? new Error("Transaction annulée."));
    });
}


export class LedgerRepository {

    constructor() {

        this._dbPromise = null;
    }


    // ------------------------------------------------------------------
    // Ouverture de la base
    // ------------------------------------------------------------------

    _open() {

        if (this._dbPromise) {
            return this._dbPromise;
        }

        this._dbPromise = new Promise((resolve, reject) => {

            if (typeof indexedDB === "undefined") {
                reject(new Error("IndexedDB indisponible."));
                return;
            }

            const request = indexedDB.open(DB_NAME, DB_VERSION);

            request.onupgradeneeded = () => {

                const db = request.result;

                if (!db.objectStoreNames.contains(STORE_BLOCKS)) {
                    db.createObjectStore(STORE_BLOCKS, { keyPath: ["sessionId", "index"] });
                }

                if (!db.objectStoreNames.contains(STORE_META)) {
                    db.createObjectStore(STORE_META, { keyPath: "key" });
                }
            };

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
            request.onblocked = () => reject(new Error("Ouverture d'IndexedDB bloquée."));
        });

        // Si l'ouverture échoue, on pourra réessayer plus tard
        this._dbPromise.catch(() => { this._dbPromise = null; });

        return this._dbPromise;
    }


    // ------------------------------------------------------------------
    // Repli localStorage
    // ------------------------------------------------------------------

    _lsRead(key, fallback) {

        try {
            const raw = localStorage.getItem(LS_PREFIX + key);
            return raw === null ? fallback : JSON.parse(raw);
        } catch {
            return fallback;
        }
    }

    _lsWrite(key, value) {

        try {
            localStorage.setItem(LS_PREFIX + key, JSON.stringify(value));
            return true;
        } catch {
            return false;
        }
    }

    _lsRemove(key) {

        try { localStorage.removeItem(LS_PREFIX + key); } catch { /* ignoré */ }
    }


    // ------------------------------------------------------------------
    // Blocs
    // ------------------------------------------------------------------

    /**
     * Enregistre UN bloc (remplace celui qui a le même index).
     * @returns {Promise<boolean>} false si rien n'a pu être écrit
     */
    async appendBlock(sessionId, block) {

        const data = typeof block.toJSON === "function" ? block.toJSON() : { ...block };

        try {

            const db = await this._open();

            const tx = db.transaction(STORE_BLOCKS, "readwrite");

            tx.objectStore(STORE_BLOCKS).put({ sessionId, ...data });

            await transactionDone(tx);

            return true;

        } catch (error) {

            console.warn("[LedgerRepository] IndexedDB indisponible, repli localStorage :", error.message);

            const blocks = this._lsRead(`${sessionId}.blocks`, []);

            blocks[data.index] = data;

            return this._lsWrite(`${sessionId}.blocks`, blocks);
        }
    }

    /** Enregistre plusieurs blocs d'un coup (ex. après une synchronisation). */
    async save(sessionId, blocks) {

        for (const block of blocks) {
            await this.appendBlock(sessionId, block);
        }

        return true;
    }

    /**
     * Relit les blocs sauvegardés, triés par index.
     * @returns {Promise<object[]>}
     */
    async load(sessionId) {

        try {

            const db = await this._open();

            const tx = db.transaction(STORE_BLOCKS, "readonly");

            const range = IDBKeyRange.bound([sessionId, 0], [sessionId, Number.MAX_SAFE_INTEGER]);

            const rows = await requestToPromise(tx.objectStore(STORE_BLOCKS).getAll(range));

            return rows
                .sort((a, b) => a.index - b.index)
                .map(({ sessionId: _ignored, ...block }) => block);

        } catch (error) {

            return this._lsRead(`${sessionId}.blocks`, []).filter(Boolean);
        }
    }


    // ------------------------------------------------------------------
    // Données annexes : reçu, clé privée révélée, résultat
    // ------------------------------------------------------------------

    async _putMeta(sessionId, name, value) {

        try {

            const db = await this._open();

            const tx = db.transaction(STORE_META, "readwrite");

            tx.objectStore(STORE_META).put({ key: `${sessionId}:${name}`, value });

            await transactionDone(tx);

            return true;

        } catch {

            return this._lsWrite(`${sessionId}.${name}`, value);
        }
    }

    async _getMeta(sessionId, name) {

        try {

            const db = await this._open();

            const tx = db.transaction(STORE_META, "readonly");

            const row = await requestToPromise(tx.objectStore(STORE_META).get(`${sessionId}:${name}`));

            return row ? row.value : null;

        } catch {

            return this._lsRead(`${sessionId}.${name}`, null);
        }
    }

    saveReceipt(sessionId, receipt) { return this._putMeta(sessionId, "receipt", receipt); }
    loadReceipt(sessionId) { return this._getMeta(sessionId, "receipt"); }

    savePrivateKey(sessionId, jwk) { return this._putMeta(sessionId, "privateKey", jwk); }
    loadPrivateKey(sessionId) { return this._getMeta(sessionId, "privateKey"); }

    saveResult(sessionId, result) { return this._putMeta(sessionId, "result", result); }
    loadResult(sessionId) { return this._getMeta(sessionId, "result"); }


    // ------------------------------------------------------------------
    // Suppression
    // ------------------------------------------------------------------

    async clear(sessionId) {

        try {

            const db = await this._open();

            const tx = db.transaction([STORE_BLOCKS, STORE_META], "readwrite");

            tx.objectStore(STORE_BLOCKS).delete(
                IDBKeyRange.bound([sessionId, 0], [sessionId, Number.MAX_SAFE_INTEGER])
            );

            ["receipt", "privateKey", "result"].forEach(name =>
                tx.objectStore(STORE_META).delete(`${sessionId}:${name}`));

            await transactionDone(tx);

        } catch { /* on nettoie aussi le repli */ }

        ["blocks", "receipt", "privateKey", "result"].forEach(name =>
            this._lsRemove(`${sessionId}.${name}`));
    }
}

export default LedgerRepository;
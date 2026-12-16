/**
 * VoteService.js : de la sélection au bloc dans le registre, puis au reçu.
 *
 *   1. éligibilité (jeton autorisé, pas déjà voté, scrutin ouvert)
 *   2. election.checkSelection(selection)
 *   3. encryptBallot(clé publique, selection)        -> crypto/ballot.js existant
 *   4. bloc {index, prevHash} d'après le registre local ; reçu = receiptHash(contenu du bloc)
 *   5. ledger.appendBlock() (BlockValidator), puis publish(block) vers les pairs
 *   6. reçu enregistré dans IndexedDB (LedgerRepository), jamais le choix ni le jeton.
 *      Le receiptHash est aussi dans le bloc : il voyage avec BALLOT_BLOCK vers tous les nœuds,
 *      donc le reçu peut être reconstruit depuis le registre si la base locale est vide.
 *
 * Erreurs (.code) : INVALID_TOKEN, DUPLICATE_TOKEN, ELECTION_CLOSED, BAD_SELECTION,
 *   BALLOT_TOO_LONG, BUSY, LEDGER_BUSY, ou un motif REJECT du Ledger.
 */

import "../crypto/receiptHash.js";                     // définit globalThis.receiptHash (RHE-128)
import { Block } from "../ledger/Block.js";
import { encryptBallot } from "../crypto/ballot.js";

const RETRYABLE = ["BAD_INDEX", "BAD_PREV_HASH"];
const MAX_ATTEMPTS = 3;

const voteError = (code, message = code) => Object.assign(new Error(message), { code });

/** Reçu : 24 caractères alphanumériques (base 36), calculés sur le contenu du bloc. */
export function computeReceipt({ index, tokenHash, encryptedBallot, prevHash, timestamp }) {

    return globalThis.receiptHash(JSON.stringify(["receipt", index, tokenHash, encryptedBallot, prevHash, timestamp]));
}

export class VoteService {

    /**
     * @param {object} deps
     * @param {object} deps.election
     * @param {object} deps.ledger
     * @param {EligibilityService} deps.eligibility
     * @param {LedgerRepository} deps.repo            base IndexedDB (reçu)
     * @param {function(Block):void} [deps.publish]  diffuse le bloc (BALLOT_BLOCK)
     */
    constructor({ election, ledger, eligibility, repo, publish = () => {} }) {
        this.election = election;
        this.ledger = ledger;
        this.eligibility = eligibility;
        this.repo = repo;
        this.publish = publish;
        this._busy = false;
    }

    /**
     * Reçu d'un électeur : d'abord IndexedDB ; sinon reconstruit depuis son bloc du registre
     * (le bloc a été distribué à tous les nœuds) puis réenregistré.
     * @returns {Promise<object|null>}
     */
    static async loadReceipt({ repo, ledger, election, tokenHash }) {

        const saved = await repo.loadReceipt(election.sessionId, tokenHash);

        if (saved) {
            return saved;
        }

        const block = ledger.getBlocks().find(item => item.tokenHash === tokenHash);

        if (!block) {
            return null;
        }

        const receipt = {
            receiptHash: block.receiptHash,
            index: block.index,
            timestamp: block.timestamp,
            sessionId: election.sessionId,
            title: election.title
        };

        await repo.saveReceipt(election.sessionId, tokenHash, receipt);

        return receipt;
    }

    /**
     * @param {string} token
     * @param {number[]} selection  identifiants de choix
     * @returns {Promise<{receiptHash:string, index:number, timestamp:number, sessionId:string, title:string, block:Block}>}
     */
    async cast(token, selection) {

        console.log("[VoteService] cast() démarré | nombre de choix :", selection.length, "| scrutin :", this.election.sessionId);

        if (this._busy) {
            console.warn("[VoteService] refusé : BUSY (un vote est déjà en cours)");
            throw voteError("BUSY");
        }

        this._busy = true;

        try {

            console.log("[VoteService] 1/6 éligibilité…");
            const check = await this.eligibility.check(token);

            if (!check.ok) {
                throw voteError(check.code);
            }

            console.log("[VoteService] 2/6 contrôle de la sélection…");
            const problem = this.election.checkSelection(selection);

            if (problem) {
                console.warn("[VoteService] sélection refusée :", problem);
                throw voteError("BAD_SELECTION", problem);
            }

            console.log("[VoteService] 3/6 chiffrement RSA-OAEP… (clé n =", this.election.publicKey.n.slice(0, 10) + "…)");
            const encryptedBallot = await encryptBallot(
                this.election.publicKey,
                [...selection].sort((a, b) => a - b)
            );
            console.log("[VoteService] bulletin chiffré :", encryptedBallot.length, "caractères base64");

            console.log("[VoteService] 4/6 création du bloc et ajout au registre…");
            const block = await this._append(check.tokenHash, encryptedBallot);
            console.log("[VoteService] bloc ajouté : index", block.index, "| reçu", block.receiptHash,
                "| registre =", this.ledger.getLength(), "bloc(s)");

            // Le bloc est dans le registre local : le vote est acquis même si la diffusion échoue
            console.log("[VoteService] 5/6 diffusion BALLOT_BLOCK…");
            try {
                const sent = this.publish(block);
                console.log("[VoteService] diffusion terminée | pairs atteints :", sent ?? "(non renseigné)");
            } catch (error) {
                console.error("[VoteService] diffusion du bloc impossible :", error);
            }

            const receipt = {
                receiptHash: block.receiptHash,
                index: block.index,
                timestamp: block.timestamp,
                sessionId: this.election.sessionId,
                title: this.election.title
            };

            console.log("[VoteService] 6/6 reçu enregistré dans IndexedDB");
            const saved = await this.repo.saveReceipt(this.election.sessionId, check.tokenHash, receipt);

            if (!saved) {
                console.warn("[VoteService] reçu non enregistré : il reste affiché à l'écran");
            }

            return { ...receipt, block };

        } catch (error) {

            console.error("[VoteService] cast() échoué :", error.code ?? error.name, "-", error.message);
            throw error;

        } finally {

            this._busy = false;
        }
    }

    // Un bloc d'un pair peut arriver pendant le chiffrement : on reconstruit index/prevHash
    async _append(tokenHash, encryptedBallot) {

        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {

            const fields = {
                index: this.ledger.getLength(),
                tokenHash,
                encryptedBallot,
                prevHash: await this.ledger.getLastHash(),
                timestamp: Date.now()
            };

            console.log(`[VoteService] tentative ${attempt}/${MAX_ATTEMPTS} : index`, fields.index,
                "| prevHash", String(fields.prevHash).slice(0, 12) + "…");

            const block = new Block({ ...fields, receiptHash: computeReceipt(fields) });

            try {

                await this.ledger.appendBlock(block);

                return block;

            } catch (error) {

                console.warn("[VoteService] bloc refusé par le registre :", error.code, "-", error.message);

                if (!RETRYABLE.includes(error.code)) {
                    throw error;
                }

                console.log("[VoteService] le registre a changé, nouvelle tentative…");
            }
        }

        throw voteError("LEDGER_BUSY");
    }
}

export default VoteService;
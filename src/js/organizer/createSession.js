/**
 * createSession.js : crée une session de vote complète sur ce navigateur.
 *
 * Étapes :
 *   1. SessionStore.create       -> identifiant de session (8 caractères)
 *   2. generateSalt              -> sel de la session
 *   3. generateKeyPair           -> clé publique (dans le scrutin) et clé privée (gardée en secret)
 *   4. buildVoters               -> jetons remplacés par leurs empreintes (les jetons en clair ne sont pas gardés)
 *   5. Election.fromDraft        -> le scrutin complet, vérifié
 *   6. saveElection / saveKey    -> enregistrement
 *
 * Si une étape échoue, tout ce qui a été créé est supprimé : il ne reste jamais de session à moitié créée.
 *
 * Utilisation :
 *   const { session, fingerprint } = await createSession(brouillon, jetons);
 *   // brouillon : objet de draft.js ; jetons : [{ token, weight }]
 */

import { generateKeyPair } from "../crypto/keys.js";
import { Election } from "../election/Election.js";
import { generateSalt, buildVoters } from "../election/tokenHash.js";
import { SessionStore } from "./SessionStore.js";
import { saveElection, saveKey, removeElection, removeKey } from "./sessionData.js";


export async function createSession(brouillon, jetons) {

    const magasin = new SessionStore();

    const session = magasin.create({
        title: brouillon.title,
        endsAt: Date.parse(brouillon.endAt)
    });

    try {

        const sel = generateSalt();

        const { publicKey, privateKey } = await generateKeyPair();

        const electeurs = await buildVoters(jetons, sel);

        const scrutin = Election.fromDraft(brouillon, {
            sessionId: session.sessionId,
            publicKey: publicKey,
            salt: sel,
            voters: electeurs
        });

        saveElection(session.sessionId, scrutin.toJSON());

        saveKey(session.sessionId, privateKey);

        const empreinte = Election.formatFingerprint(await scrutin.computeFingerprint());

        return { session: session, fingerprint: empreinte };

    } catch (erreur) {

        magasin.remove(session.sessionId);
        removeElection(session.sessionId);
        removeKey(session.sessionId);

        throw erreur;
    }
}
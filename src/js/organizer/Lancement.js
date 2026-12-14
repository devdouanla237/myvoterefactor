/**
 * lancement.js : page « Lancement de la session » (étape 3 de l'organisateur).
 *
 * Données lues :
 *   - brouillon du scrutin     localStorage "p2pve.ballotDraft"   (draft.js, étape 1)
 *   - registre des jetons      registreVault.loadRegistry()        (étape 2)
 *   - session                  SessionStore, ?session=XXXXXXXX dans l'adresse (sinon créée ici)
 *
 * Déroulement du bouton « Démarrer la session » :
 *   1. clés RSA            keys.generateKeyPair()
 *   2. scrutin             sel + tokenHash de chaque jeton -> Election.fromDraft()
 *   3. réseau              hostSession() -> startMesh() -> ElectionInfoSync
 *
 * Si la session a déjà été préparée (clés + scrutin enregistrés), les étapes 1 et 2 sont
 * reprises telles quelles : le Session ID et la clé publique ne changent jamais.
 *
 * La clé privée n'est jamais envoyée sur le réseau (elle ne sert qu'à la clôture, KEY_REVEAL).
 */
import { BlockGossip } from "../NetworkManager/BlockGossip.js";
import { router } from "../NetworkManager/router.js";
import { generateKeyPair } from "../crypto/keys.js";
import { Election } from "../election/Election.js";
import { ElectionInfoSync } from "../election/ElectionInfoSync.js";
import { network, hostSession } from "../NetworkManager/host.js";
import { startMesh } from "../NetworkManager/mesh.js";
import { RegistryVault } from "../organizer/RegistryVault.js"; import { SessionStore } from "./SessionStore.js";          // adapter si le fichier est dans organizer/
import { generateSalt, buildVoters } from "./tokenHash.js";
import { startSync } from "../NetworkManager/sync.js";
import { Ledger } from "../ledger/Ledger.js";
import { BlockValidator } from "../ledger/BlockValidator.js";
const DRAFT_KEY = "p2pve.ballotDraft";
const keysKey = id => `p2pve.keys.${id}`;
const electionKey = id => `p2pve.election.${id}`;

const root = document.documentElement;
const $ = (id) => document.getElementById(id);
const read = (key) => { try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };

/* ---------- Textes dynamiques (les textes fixes passent par data-i18n) ---------- */
const TEXTS = {
    fr: {
        types: { single: "Unique", multiple: "Multiple", weighted: "Pondéré" },
        choices: "{n} choix", voters: "{n} électeur(s)", votersW: "{n} électeur(s) · {w} voix",
        noDraft: ["Aucun scrutin défini.", "Créez d'abord le scrutin.", "Créer le scrutin"],
        noRegistry: ["Registre indisponible.", "Aucun électeur n'a pu être relu (liste vide ou onglet fermé).", "Retour au registre"],
        keysDone: "Paire RSA-OAEP 2048 bits générée.", keysReused: "Clés existantes reprises.",
        electionDone: "{n} jeton(s) transformé(s) en tokenHash (SHA-256 avec sel).", electionReused: "Scrutin existant repris.",
        networkWait: "Connexion au serveur de signalisation…", networkDone: "Hôte prêt : les électeurs peuvent rejoindre.",
        networkWarn: "Hôte prêt, mais la diffusion du scrutin est indisponible (voir router.js).",
        errors: {
            SESSION_ID_TAKEN: "Ce Session ID est déjà utilisé. Rechargez la page.",
            TIMEOUT: "Le serveur ne répond pas (10 secondes). Rechargez la page puis réessayez.",
            NETWORK_ERROR: "Problème de connexion. Vérifiez Internet, rechargez la page puis réessayez.",
            HOST_ALREADY_STARTED: "La session est déjà démarrée dans cet onglet.",
            SAVE: "Impossible d'enregistrer les données sur cet appareil (stockage plein ou bloqué).",
            DEFAULT: "Une erreur est survenue : "
        },
        start: "Démarrer la session", starting: "Démarrage…", retry: "Recharger et réessayer",
        net: { on: "Session ouverte · {n} électeur(s)", off: "Session non démarrée" },
        copied: "Session ID copié.", copyFail: "Copie impossible : sélectionnez le code à la main.",
        backup: "Clé privée enregistrée dans un fichier. Conservez-le en lieu sûr."
    },
    en: {
        types: { single: "Single", multiple: "Multiple", weighted: "Weighted" },
        choices: "{n} choices", voters: "{n} voter(s)", votersW: "{n} voter(s) · {w} votes",
        noDraft: ["No ballot defined.", "Create the ballot first.", "Create the ballot"],
        noRegistry: ["Register unavailable.", "No voter could be read back (empty list or tab closed).", "Back to the register"],
        keysDone: "RSA-OAEP 2048-bit key pair generated.", keysReused: "Existing keys reused.",
        electionDone: "{n} token(s) converted to tokenHash (SHA-256 with salt).", electionReused: "Existing ballot reused.",
        networkWait: "Connecting to the signaling server…", networkDone: "Host ready: voters can join.",
        networkWarn: "Host ready, but ballot broadcasting is unavailable (see router.js).",
        errors: {
            SESSION_ID_TAKEN: "This Session ID is already in use. Reload the page.",
            TIMEOUT: "The server is not responding (10 seconds). Reload the page and try again.",
            NETWORK_ERROR: "Connection problem. Check your Internet, reload the page and try again.",
            HOST_ALREADY_STARTED: "The session is already started in this tab.",
            SAVE: "Could not save data on this device (storage full or blocked).",
            DEFAULT: "An error occurred: "
        },
        start: "Start the session", starting: "Starting…", retry: "Reload and retry",
        net: { on: "Session open · {n} voter(s)", off: "Session not started" },
        copied: "Session ID copied.", copyFail: "Copy failed: select the code manually.",
        backup: "Private key saved to a file. Keep it somewhere safe."
    }
};

const lang = () => (root.lang === "en" ? "en" : "fr");
const T = () => TEXTS[lang()];
const fill = (text, vars = {}) => text.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");


class LaunchPage {
    #registryVault = new RegistryVault();
    #store = new SessionStore();
    #draft = null;
    #entries = [];
    #stored = null;          // { keys, election } déjà préparés pour cette session
    #session = null;
    #election = null;
    #keys = null;
    #mesh = null;
    #launched = false;
    #lastTaskState = {};
#ledger = null;
#sync = null;
    async init() {
        this.#draft = this.#readDraft();
        this.#session = this.#store.get(new URLSearchParams(location.search).get("session"));

        if (this.#session) {
            const keys = read(keysKey(this.#session.sessionId));
            const election = read(electionKey(this.#session.sessionId));
            if (keys && election) this.#stored = { keys, election };
        }

        if (!this.#draft && !this.#stored) return this.#blockWith("noDraft", "create-scrutin.html");

        if (!this.#stored) {

            console.log("[Lancement] Lecture du registre des électeurs...");

            try {
                const registry = await this.#registryVault.load();

                console.log("[Lancement] État du registre :", registry.status);

                // Vérifier si le registre a été correctement chargé
                if (registry.status !== "ok") {

                    console.warn(
                        "[Lancement] Impossible de charger le registre :",
                        registry.status
                    );

                    return this.#blockWith("noRegistry", "registre.html");
                }

                // Récupérer les électeurs
                this.#entries = registry.entries;

                console.log(
                    "[Lancement] Nombre d'électeurs chargés :",
                    this.#entries.length
                );

                // Vérifier que le registre contient des électeurs
                if (this.#entries.length === 0) {

                    console.warn("[Lancement] Le registre est vide.");

                    return this.#blockWith("noRegistry", "registre.html");
                }

            } catch (error) {

                console.error(
                    "[Lancement] Erreur pendant la lecture du registre :",
                    error
                );

                return this.#blockWith("noRegistry", "registre.html");
            }
        }

        this.#bindEvents();
        this.#renderRecap();
        $("launchBtn").disabled = false;

        // Retraduire les textes dynamiques au changement de langue (theme_lang.js pose <html lang>)
        new MutationObserver(() => this.#refreshTexts()).observe(root, { attributes: true, attributeFilter: ["lang"] });
        window.addEventListener("beforeunload", () => this.#launched && network.destroy());
        this.#refreshTexts();
    }

    /* ---------- Lecture et affichage ---------- */

    #readDraft() {
        const d = read(DRAFT_KEY);
        return d && d.title && Array.isArray(d.choices) ? d : null;
    }

    #blockWith(key, link) {
        const [title, text, label] = T()[key];
        $("missingTitle").textContent = title;
        $("missingText").textContent = text;
        $("missingLink").textContent = label;
        $("missingLink").href = link;
        $("missing").hidden = false;
        $("launchBtn").disabled = true;
        $("recapCard").hidden = true;
    }

    #renderRecap() {
        const source = this.#stored?.election ?? this.#draft;
        const endMs = this.#stored?.election ? source.endsAt : Date.parse(source.endAt);
        const voters = this.#stored?.election ? source.voters.length : this.#entries.length;
        const total = this.#stored?.election
            ? source.voters.reduce((s, v) => s + v.weight, 0)
            : this.#entries.reduce((s, e) => s + e.weight, 0);
        const weighted = source.type === "weighted";

        $("rcTitle").textContent = source.title;
        $("rcType").textContent = T().types[source.type] ?? source.type;
        $("rcEnd").textContent = new Date(endMs).toLocaleString(lang(), { dateStyle: "medium", timeStyle: "short" });
        $("rcChoices").textContent = fill(T().choices, { n: source.choices.length });
        $("rcVoters").textContent = fill(weighted ? T().votersW : T().voters, { n: voters, w: total });
    }

    #refreshTexts() {
        if (this.#draft || this.#stored) this.#renderRecap();
        $("launchLabel").textContent = $("launchBtn").classList.contains("is-loading") ? T().starting : T().start;
        Object.entries(this.#lastTaskState).forEach(([task, s]) => this.#setTask(task, s.status, s.key, s.vars));
        this.#renderNet();
    }

    #setTask(task, status, key = null, vars = {}) {
        this.#lastTaskState[task] = { status, key, vars };
        const li = document.querySelector(`.task[data-task="${task}"]`);
        li.dataset.status = status;
        li.querySelector(".task__detail").textContent = key ? fill(T()[key], vars) : "";
    }

    #renderNet() {
        const n = this.#mesh ? this.#mesh.getPeers().length : 0;
        $("net").dataset.state = this.#launched ? "online" : "offline";
        $("netLabel").textContent = this.#launched ? fill(T().net.on, { n }) : T().net.off;
        $("peerCount").textContent = String(n);
    }

    #toast(message, kind = "info") {
        const el = Object.assign(document.createElement("div"), { className: `toast toast--${kind}`, textContent: message });
        $("toasts").append(el);
        setTimeout(() => el.remove(), 4500);
    }

    /* ---------- Événements ---------- */

    #bindEvents() {
        $("launchBtn").addEventListener("click", () => this.#launch());

        $("copyId").addEventListener("click", async () => {
            try { await navigator.clipboard.writeText($("sessionId").textContent); this.#toast(T().copied, "success"); }
            catch { this.#toast(T().copyFail, "error"); }
        });

        $("backupKey").addEventListener("click", () => this.#downloadKey());
    }

    #setBusy(on) {
        const btn = $("launchBtn");
        btn.disabled = on;
        btn.classList.toggle("is-loading", on);
        btn.setAttribute("aria-busy", String(on));
        $("spinner").hidden = !on;
        $("launchLabel").textContent = on ? T().starting : T().start;
    }

    /* ---------- Démarrage ---------- */

    async #launch() {
        $("errorBox").hidden = true;
        this.#setBusy(true);
        ["keys", "election", "network"].forEach(t => this.#setTask(t, "pending"));

        let step = "keys";

        try {
            this.#session ??= this.#createSession();
            const id = this.#session.sessionId;
            history.replaceState(null, "", `?session=${id}`);

            step = "keys";
            await this.#prepareKeys(id);

            step = "election";
            await this.#prepareElection(id);

            step = "network";
            await this.#openNetwork(id);

            this.#showLive(id);

        } catch (error) {
            this.#setTask(step, "error");
            this.#fail(error, step);
        }
    }

    #createSession() {
        return this.#store.create({ title: this.#draft.title, endsAt: Date.parse(this.#draft.endAt) });
    }

    async #prepareKeys(id) {
        this.#setTask("keys", "active");

        if (this.#stored) {
            this.#keys = this.#stored.keys;
            this.#setTask("keys", "done", "keysReused");
            return;
        }

        this.#keys = await generateKeyPair();

        if (!write(keysKey(id), this.#keys)) throw this.#coded("SAVE");

        this.#setTask("keys", "done", "keysDone");
    }

    async #prepareElection(id) {
        this.#setTask("election", "active");

        if (this.#stored) {
            this.#election = Election.fromJSON(this.#stored.election);
            this.#setTask("election", "done", "electionReused");
            return;
        }

        const salt = generateSalt();
        const voters = await buildVoters(this.#entries, salt);

        this.#election = Election.fromDraft(this.#draft, {
            sessionId: id,
            publicKey: this.#keys.publicKey,
            salt,
            voters
        });

        if (!write(electionKey(id), this.#election.toJSON())) throw this.#coded("SAVE");

        this.#setTask("election", "done", "electionDone", { n: voters.length });
    }

    async #openNetwork(id) {
        this.#setTask("network", "active", "networkWait");

        await hostSession(id);

        this.#mesh = startMesh(network, { isHost: true });
        this.#launched = true;

        this.#mesh.on("peer-joined", () => this.#renderNet());
        this.#mesh.on("peer-left", () => this.#renderNet());

        // ELECTION_REQUEST / ELECTION_INFO doivent exister dans router.js (voir ElectionInfoSync)
        let broadcast = true;
        // Registre de l'hôte + réponse aux LEDGER_REQUEST
this.#ledger = new Ledger({
    validator: new BlockValidator({ isAuthorized: h => this.#election.isAuthorized(h) })
});
this.#sync = startSync({ ledger: this.#ledger, mesh: this.#mesh });
new BlockGossip({ router, ledger: this.#ledger }).start();
console.log("[lancement] LedgerSync démarré | blocs =", this.#ledger.getLength());

try {
    new ElectionInfoSync({ election: this.#election }).start();
} catch (error) {
    broadcast = false;
    console.warn("[lancement] ElectionInfoSync indisponible :", error.message);
}

        this.#store.setStatus(id, "ouverte");
        this.#setTask("network", broadcast ? "done" : "warning", broadcast ? "networkDone" : "networkWarn");
    }

    async #showLive(id) {
        $("sessionId").textContent = id;
        $("fingerprint").textContent = Election.formatFingerprint(await this.#election.computeFingerprint());
        $("liveCard").hidden = false;
        $("launchCard").querySelector(".actions").hidden = true;
        this.#renderNet();
        $("liveCard").scrollIntoView({ behavior: "smooth", block: "start" });
    }

    /* ---------- Erreurs ---------- */

    #coded(code) {
        const error = new Error(code);
        error.code = code;
        return error;
    }

    #fail(error, step) {
        const errors = T().errors;
        const message = errors[error.code] ?? errors.DEFAULT + (error.message ?? "");
        const box = $("errorBox");
        box.textContent = message;
        box.hidden = false;
        this.#setBusy(false);

        // Après un échec réseau, host.js a détruit le réseau : il faut recharger la page
        if (step === "network" && error.code !== "HOST_ALREADY_STARTED") {
            const btn = $("launchBtn");
            $("launchLabel").textContent = T().retry;
            btn.replaceWith(btn.cloneNode(true));
            $("launchBtn").addEventListener("click", () => location.reload());
        }
    }

    /* ---------- Sauvegarde de la clé privée ---------- */

    #downloadKey() {
        const id = this.#session.sessionId;
        const blob = new Blob([JSON.stringify({ sessionId: id, privateKey: this.#keys.privateKey }, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = Object.assign(document.createElement("a"), { href: url, download: `cle-privee-${id}.json` });
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        this.#toast(T().backup, "success");
    }
}

new LaunchPage().init();
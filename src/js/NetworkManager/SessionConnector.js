export const SESSION_ID_PATTERN = /^[A-Z0-9]{8}$/;
export const HOST_TIMEOUT_MS = 10000;
export const JOIN_TIMEOUT_MS = 10000;

export const SESSION_ERRORS = Object.freeze({
    INVALID_SESSION_ID: "INVALID_SESSION_ID",
    SESSION_NOT_FOUND: "SESSION_NOT_FOUND",
    SESSION_ID_TAKEN: "SESSION_ID_TAKEN",
    HOST_ALREADY_STARTED: "HOST_ALREADY_STARTED",
    TIMEOUT: "TIMEOUT",
    NETWORK_ERROR: "NETWORK_ERROR"
});

const MESSAGES = Object.freeze({
    INVALID_SESSION_ID: "Le Session ID est invalide.",
    SESSION_NOT_FOUND: "Session introuvable. Vérifiez le Session ID ou demandez à l'organisateur s'il a bien démarré.",
    SESSION_ID_TAKEN: "Ce Session ID est déjà utilisé",
    HOST_ALREADY_STARTED: "Hôte déjà démarré",
    TIMEOUT: "L'organisateur ne répond pas (délai de 10 secondes dépassé). Réessayez dans un instant.",
    NETWORK_ERROR: "Problème de connexion réseau. Vérifiez votre connexion Internet puis réessayez."
});

export class SessionError extends Error {
    constructor(code, detail) {
        super(MESSAGES[code] || "Erreur inconnue.");
        this.name = "SessionError";
        this.code = code;
        this.detail = detail;
    }
}

export class SessionConnector {

    #network;
    #isHost = false;
    #starting = false;

    constructor(network) {
        if (!network) {
            throw new Error("NetworkManager requis.");
        }
        this.#network = network;
    }

    get isHost() { return this.#isHost; }

    // ------------------------------------------------------------ hôte
    // Après un échec, le réseau est détruit : recharger la page pour réessayer.
    async host(sessionId) {

        if (this.#isHost || this.#starting) {
            throw new SessionError(SESSION_ERRORS.HOST_ALREADY_STARTED);
        }

        if (typeof sessionId !== "string" || !SESSION_ID_PATTERN.test(sessionId)) {
            throw new SessionError(SESSION_ERRORS.INVALID_SESSION_ID);
        }

        this.#starting = true;
        let timer;

        try {
            const timeout = new Promise((_, reject) => {
                timer = setTimeout(
                    () => reject(new SessionError(SESSION_ERRORS.TIMEOUT)),
                    HOST_TIMEOUT_MS
                );
            });

            await Promise.race([this.#network.init(sessionId), timeout]);

            this.#isHost = true;
            return sessionId;

        } catch (error) {

            this.#network.destroy();
            this.#isHost = false;

            if (error instanceof SessionError) throw error;

            if (error?.type === "unavailable-id") {
                throw new SessionError(SESSION_ERRORS.SESSION_ID_TAKEN, error.message);
            }

            throw new SessionError(SESSION_ERRORS.NETWORK_ERROR, error?.message);

        } finally {
            clearTimeout(timer);
            this.#starting = false;
        }
    }

    // --------------------------------------------------------- invité
    join(sessionId) {

        const network = this.#network;
        const id = String(sessionId ?? "").trim().toUpperCase();

        if (!SESSION_ID_PATTERN.test(id)) {
            return Promise.reject(new SessionError(SESSION_ERRORS.INVALID_SESSION_ID));
        }

        return new Promise((resolve, reject) => {

            let settled = false;
            let timerId = null;

            const cleanup = () => {
                clearTimeout(timerId);
                network.off("connection", onConnection);
                network.off("error", onError);
            };

            const finish = (action, value) => {
                if (settled) return;
                settled = true;
                cleanup();
                action(value);
            };

            const fail = (code, detail) =>
                finish(reject, new SessionError(code, detail));

            // Succès seulement si le pair connecté est l'hôte (id = Session ID)
            function onConnection(peerId) {
                if (peerId === id) finish(resolve, id);
            }

            function onError(err) {
                const detail = err?.message ?? String(err?.type ?? "inconnue");
                fail(err?.type === "peer-unavailable"
                    ? SESSION_ERRORS.SESSION_NOT_FOUND
                    : SESSION_ERRORS.NETWORK_ERROR, detail);
            }

            timerId = setTimeout(() => fail(SESSION_ERRORS.TIMEOUT), JOIN_TIMEOUT_MS);

            // On écoute AVANT de se connecter pour ne rien rater
            network.on("connection", onConnection);
            network.on("error", onError);

            const ready = network.getPeerId() !== null ? Promise.resolve() : network.init();

            ready
                .then(() => { if (!settled) network.connectTo(id); })
                .catch(err => fail(SESSION_ERRORS.NETWORK_ERROR, err?.message ?? String(err)));
        });
    }
}

export default SessionConnector;
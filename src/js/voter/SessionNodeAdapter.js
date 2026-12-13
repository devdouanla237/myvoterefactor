import { SessionNode } from "../NetworkManager/SessionNode.js";
import { TokenHasher } from "../organizer/TokenHasher.js";
import { JoinPage } from "./JoinPage.js";
import { PENDING_KEY } from "./EligibilityService.js";
const makeError = code => Object.assign(new Error(code), { code });

export class SessionNodeAdapter {
    #node = new SessionNode({ role: "voter", autoSync: false });
    #sessionId = "";
    #statusCb = null;

    get node() { return this.#node; }

    async connectToHost(sessionId) {
        this.#sessionId = sessionId;
        await this.#node.join(sessionId);
        const notify = () => this.#statusCb?.({ status: "connected", peerCount: this.#node.getPeers().length });
        this.#node.mesh.on("peer-joined", notify);
        this.#node.mesh.on("peer-left", notify);
        notify();
    }

    // Première fois : attend "mesh-ready". Réessai : reconnecte les pairs injoignables.
    async meshWithPeers({ signal, retryOnly }) {
        const mesh = this.#node.mesh;

        if (Array.isArray(retryOnly) && retryOnly.length) {
            const failed = [];
            for (const id of retryOnly) {
                if (signal.aborted) throw makeError("ABORTED");
                try { await this.#connectOne(id); } catch { failed.push(id); }
            }
            const connected = mesh.getPeers().length;
            return { connected, total: connected + failed.length, failed };
        }

        return new Promise((resolve, reject) => {
            const off = mesh.on("mesh-ready", info => {
                off();
                resolve({
                    connected: info.peers.length,
                    total: info.peers.length + info.failed.length,
                    failed: info.failed
                });
            });
            signal.addEventListener("abort", () => { off(); reject(makeError("ABORTED")); }, { once: true });
        });
    }

    #connectOne(peerId, timeoutMs = 10000) {
        const network = this.#node.network;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => { network.off("connection", onOpen); reject(makeError("TIMEOUT")); }, timeoutMs);
            const onOpen = id => {
                if (id !== peerId) return;
                clearTimeout(timer);
                network.off("connection", onOpen);
                resolve();
            };
            network.on("connection", onOpen);
            try { network.connectTo(peerId); } catch (e) { clearTimeout(timer); network.off("connection", onOpen); reject(e); }
        });
    }

    // Scrutin -> registre -> vérification locale du jeton (le jeton ne circule jamais)
    async syncLedger({ signal, onProgress }) {
    const node = this.#node;

    console.log("[Adapter] 1/3 demande du scrutin à", this.#sessionId);
    const election = await node.requestElection(this.#sessionId);
    console.log("[Adapter] scrutin reçu :", election?.title, "| électeurs :", election?.voters?.length);
    if (signal.aborted) throw makeError("ABORTED");

    const sync = node.sync;
    const off = [
        sync.on("progress", p => onProgress?.(p))   // nécessite l'événement "progress" (voir plus haut)
    ];

    try {
        console.log("[Adapter] 2/3 requestSync vers", node.mesh.hostId);
        const res = await sync.requestSync(node.mesh.hostId);
        console.log("[Adapter] registre synchronisé :", res);
    } finally {
        off.forEach(fn => fn());
    }
    if (signal.aborted) throw makeError("ABORTED");

    console.log("[Adapter] 3/3 vérification du jeton");
    await this.#checkToken(election);

    const blocks = node.ledger.getLength();
    onProgress?.({ received: blocks, total: blocks });
    return { blocks };
}

    async #checkToken(election) {
        let pending = null;
try { pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || "null"); } catch { /* ignoré */ }        if (!pending?.token) return;

        const tokenHash = await new TokenHasher(election.salt).hash(pending.token);
        if (!election.isAuthorized(tokenHash)) throw makeError("INVALID_TOKEN");
        if (this.#node.ledger.hasToken(tokenHash)) throw makeError("DUPLICATE_TOKEN");
    }

    onNetworkStatus(callback) { this.#statusCb = callback; }

    leave() { this.#node.leave(); }
}
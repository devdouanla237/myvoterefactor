export class JoinPage {
    static PENDING_KEY = "p2pve.pendingJoin";
    static WAITING_PAGE = "salle-attente.html";

    #t;
    #el = {};

    constructor({ translator }) { this.#t = translator; }

    init() {
        const $ = id => document.getElementById(id);
        ["joinForm", "sessionId", "token", "submit", "counter", "fSession", "fToken", "banner",
            "bannerMsg", "retry", "spinner", "label", "showToken"].forEach(id => { this.#el[id] = $(id); });
        const el = this.#el;

        // Majuscules automatiques, 8 caractères alphanumériques
        el.sessionId.addEventListener("input", () => {
            el.sessionId.value = el.sessionId.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
            this.#clearErrors();
            this.#update();
        });
        el.token.addEventListener("input", () => { this.#clearErrors(); this.#update(); });

        el.showToken.addEventListener("click", () => {
            const show = el.token.type === "password";
            el.token.type = show ? "text" : "password";
            this.#syncToggle();
        });

        el.joinForm.addEventListener("submit", ev => { ev.preventDefault(); this.submit(); });
        el.retry.addEventListener("click", () => this.submit());

        new MutationObserver(() => { this.#syncToggle(); this.#update(); })
            .observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });

        this.#update();
        return this;
    }

    #syncToggle() {
        const el = this.#el, show = el.token.type === "text";
        el.showToken.textContent = this.#t.t(show ? "token.hide" : "token.show");
        el.showToken.setAttribute("aria-pressed", String(show));
    }

    #isValid() {
        // Règle de normalisation : trim seulement (identique côté organisateur)
        return this.#el.sessionId.value.length === 8 && this.#el.token.value.trim() !== "";
    }

    #update() {
        const el = this.#el, len = el.sessionId.value.length;
        el.counter.hidden = len === 0;
        el.counter.textContent = `${len}/8`;
        el.submit.disabled = !this.#isValid();
    }

    #clearErrors() {
        const el = this.#el;
        el.fSession.classList.remove("has-error");
        el.fToken.classList.remove("has-error");
        document.getElementById("sessionErr")?.setAttribute("hidden", "");   // absents du HTML actuel
        document.getElementById("tokenErr")?.setAttribute("hidden", "");
        el.banner.hidden = true;
    }

    // Les éléments #sessionErr / #tokenErr sont commentés dans le HTML : repli sur la bannière
    #showError(field, key) {
        this.#clearErrors();
        const el = this.#el, msg = this.#t.t(key);
        el[field].classList.add("has-error");
        const inline = document.getElementById(field === "fSession" ? "sessionErr" : "tokenErr");
        if (inline) { inline.textContent = msg; inline.hidden = false; return; }
        el.bannerMsg.textContent = msg;
        el.retry.hidden = true;
        el.banner.hidden = false;
    }

    submit() {
        const el = this.#el;
        const sessionId = el.sessionId.value;
        const token = el.token.value.trim();

        if (sessionId.length !== 8) return this.#showError("fSession", "errors.sessionInvalid");
        if (!token) return this.#showError("fToken", "errors.tokenRequired");

        this.#clearErrors();
        el.joinForm.classList.add("is-loading");
        el.spinner.hidden = false;
        el.label.textContent = this.#t.t("actions.joining");
        el.sessionId.disabled = el.token.disabled = el.submit.disabled = true;

        try {
            sessionStorage.setItem(JoinPage.PENDING_KEY, JSON.stringify({ sessionId, token }));
        } catch { /* sans stockage, la vérification du jeton sera ignorée */ }

        location.href = `${JoinPage.WAITING_PAGE}?session=${encodeURIComponent(sessionId)}`;
    }
}

export default function init({ translator }) {
    return new JoinPage({ translator }).init();
}
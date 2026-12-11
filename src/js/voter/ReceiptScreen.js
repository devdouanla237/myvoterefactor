export class ReceiptScreen {
    static FILE_NAME = "recu.txt";
    static COPIED_MS = 2000;

    #receipt = "";
    #blob = null;
    #timer = null;
    #bound = false;

    static isValid(value) { return typeof value === "string" && value.trim() !== ""; }

    get receipt() { return this.#receipt; }
    get blob() { return this.#blob; }

    #el(id) { return document.getElementById(id); }

    #message(text, isError = false) {
        const p = this.#el("receipt-message");
        if (!p) return;
        clearTimeout(this.#timer);
        p.textContent = text;
        p.classList.toggle("is-error", isError);
        this.#timer = setTimeout(() => { p.textContent = ""; p.classList.remove("is-error"); }, ReceiptScreen.COPIED_MS);
    }

    #legacyCopy(text) {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        Object.assign(area.style, { position: "fixed", top: "0", left: "-9999px" });
        document.body.appendChild(area);
        area.select();
        let ok = false;
        try { ok = document.execCommand("copy"); } catch { ok = false; }
        document.body.removeChild(area);
        return ok;
    }

    async copy() {
        if (!ReceiptScreen.isValid(this.#receipt)) return;
        let ok = false;
        if (navigator.clipboard?.writeText) {
            try { await navigator.clipboard.writeText(this.#receipt); ok = true; }
            catch { ok = this.#legacyCopy(this.#receipt); }
        } else {
            ok = this.#legacyCopy(this.#receipt);
        }
        if (ok) this.#message("Copié");
        else this.#message("Copie impossible : sélectionne le reçu et copie-le à la main.", true);
    }

    download() {
        if (!ReceiptScreen.isValid(this.#receipt)) return;
        this.#blob = new Blob([this.#receipt], { type: "text/plain" });   // contenu = reçu exact
        const url = URL.createObjectURL(this.#blob);
        const link = Object.assign(document.createElement("a"), { href: url, download: ReceiptScreen.FILE_NAME });
        link.style.display = "none";
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    #bind() {
        if (this.#bound) return;
        this.#el("receipt-copy")?.addEventListener("click", () => this.copy());
        this.#el("receipt-download")?.addEventListener("click", () => this.download());
        this.#bound = true;
    }

    show(receipt) {
        this.#bind();
        const text = this.#el("receipt-text");
        const copyBtn = this.#el("receipt-copy");
        const downloadBtn = this.#el("receipt-download");

        clearTimeout(this.#timer);
        const message = this.#el("receipt-message");
        if (message) { message.textContent = ""; message.classList.remove("is-error"); }

        const valid = ReceiptScreen.isValid(receipt);
        this.#receipt = valid ? receipt : "";
        this.#blob = null;
        // textContent : le reçu n'est jamais interprété comme du HTML
        if (text) text.textContent = valid ? receipt : "Reçu indisponible.";
        if (copyBtn) copyBtn.disabled = !valid;
        if (downloadBtn) downloadBtn.disabled = !valid;
        if (!valid) console.error("ReceiptScreen : reçu invalide ou vide", receipt);

        const screen = this.#el("screen-receipt");
        if (screen) screen.hidden = false;
    }
}

export default ReceiptScreen;
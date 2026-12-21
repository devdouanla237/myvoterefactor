/**
 * DashboardPanel.js : affiche Résultats et PV par-dessus le Dashboard, dans le même onglet.
 * Le Dashboard reste chargé, donc la session P2P n'est pas coupée.
 */

const PANEL_PAGES = /\/(results|pv)\.html$/;
const DASHBOARD = /\/dashboard\.html$/;

/** Clic gauche simple sur un lien (Ctrl+clic et clic molette restent au navigateur). */
const linkOf = event =>
    event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey
        ? event.target.closest?.("a[href]") ?? null
        : null;

export class DashboardPanel {

    #frame = null;

    constructor() {

        document.addEventListener("click", event => {

            const link = linkOf(event);

            if (!link) return;

            if (PANEL_PAGES.test(link.pathname)) {

                event.preventDefault();
                this.#open(link.href);

            } else if (DASHBOARD.test(link.pathname)) {

                // Recharger le Dashboard couperait la session.
                event.preventDefault();
            }
        });

        // Bouton Retour du navigateur : ferme le panneau.
        window.addEventListener("popstate", () => this.#remove());
    }

    #open(url) {

        this.#frame = document.createElement("iframe");
        this.#frame.id = "dashboardPanel";
        this.#frame.title = "Résultats";
        this.#frame.style.cssText =
            "position:fixed;inset:0;width:100%;height:100%;border:0;z-index:1000;background:var(--bg,#fff)";

        this.#frame.addEventListener("load", () => this.#watch());
        this.#frame.src = url;

        history.pushState({ panel: true }, "");
        document.body.style.overflow = "hidden";
        document.body.append(this.#frame);
    }

    /** Prend en main les liens de la page affichée dans le panneau. */
    #watch() {

        const inner = this.#frame?.contentWindow;

        inner?.document.addEventListener("click", event => {

            const link = linkOf(event);

            if (!link) return;

            if (DASHBOARD.test(link.pathname)) {

                event.preventDefault();
                history.back();

            } else if (PANEL_PAGES.test(link.pathname)) {

                // replace : un seul Retour suffit pour revenir au Dashboard.
                event.preventDefault();
                inner.location.replace(link.href);

            } else if (!link.getAttribute("href").startsWith("#")) {

                // Toute autre page quitte le panneau (le navigateur demande confirmation).
                link.target = "_top";
            }
        });

        inner?.focus();
    }

    #remove() {

        if (!this.#frame) return;

        this.#frame.remove();
        this.#frame = null;
        document.body.style.overflow = "";

        // Le thème a pu être changé depuis le panneau.
        try {
            const theme = localStorage.getItem("p2pve.theme");
            if (theme) document.documentElement.dataset.theme = theme;
        } catch { /* stockage indisponible */ }
    }
}

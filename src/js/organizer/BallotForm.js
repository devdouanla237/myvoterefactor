import { BallotValidator } from "./BallotValidator.js";
import { BallotDraft } from "./BallotDraft.js";
import { ChoiceList } from "./ChoiceList.js";

const IDS = [
    "ballotForm", "formFields", "title", "desc", "maxField", "maxChoices",
    "weightField", "defaultWeight", "endDate", "endTime", "typeHint",
    "choicesCount", "nextBtn", "nextLabel", "nextArrow", "cancelBtn",
    "statusHint", "statusValid", "leaveDialog"
];

const TYPE_HINT = {
    single: "hintSingle",
    multiple: "hintMultiple",
    weighted: "hintWeighted"
};

const FIELD_INPUT = [
    ["title", "title"],
    ["max", "maxChoices"],
    ["weight", "defaultWeight"],
    ["date", "endDate"],
    ["time", "endTime"]
];

const pad = n => String(n).padStart(2, "0");

export class BallotForm {

    static HOME_PAGE = "../../../index.html";
    static NEXT_PAGE = "registre.html";
    static SAVE_DELAY = 900;
    static REDIRECT_DELAY = 1200;

    #t;
    #toaster;
    #validator;
    #draft;
    #choices;

    #el = {};
    #spinner;

    #touched = new Set();
    #errors = {};

    #loading = false;
    #type = "single";

    constructor({
        translator,
        toaster,
        validator = new BallotValidator(),
        draft = new BallotDraft()
    }) {
        this.#t = translator;
        this.#toaster = toaster;
        this.#validator = validator;
        this.#draft = draft;

        this.#choices = new ChoiceList({
            translator,
            toaster,
            onChange: touched => {
                if (touched) {
                    this.#touched.add("choices");
                }

                this.refresh();
            }
        });
    }

    // =========================================
    // INITIALISATION
    // =========================================

    init() {
/*
        IDS.forEach(id => {
            this.#el[id] = document.getElementById(id);
        });

        // Vérification des éléments indispensables
        const missing = IDS.filter(id => !this.#el[id]);

        if (missing.length) {
            throw new Error(
                `BallotForm : éléments HTML introuvables : ${missing.join(", ")}`
            );
        }
*/
        //this.#spinner = this.#el.nextBtn.querySelector(".spinner");

       /* if (!this.#spinner) {
            throw new Error("BallotForm : élément .spinner introuvable.");
        }*/

        // Date minimale
        const d = new Date();

        this.#el.endDate.min =
            `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

        // Récupération du brouillon
        const saved = this.#draft.restore();

        if (saved) {
            this.#fill(saved);
        } else {
            this.#choices.load([{}, {}]);
        }

        this.#choices.init().render();

        this.#bind();

        this.#applyType(this.#type);

        this.refresh();

        return this;
    }

    // =========================================
    // RESTAURATION DU BROUILLON
    // =========================================

    #fill(d) {

        const el = this.#el;

        el.title.value = d.title || "";
        el.desc.value = d.description || "";

        const radio = document.querySelector(
            `input[name="type"][value="${d.type}"]`
        );

        if (radio) {
            radio.checked = true;
            this.#type = d.type;
        }

        if (d.maxChoices) {
            el.maxChoices.value = d.maxChoices;
        }

        if (d.weighting?.defaultWeight) {
            el.defaultWeight.value = d.weighting.defaultWeight;
        }

        if (d.endAt) {

            const end = new Date(d.endAt);

            el.endDate.value =
                `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`;

            el.endTime.value =
                `${pad(end.getHours())}:${pad(end.getMinutes())}`;
        }

        this.#choices.load(d.choices);
    }

    // =========================================
    // RÉCUPÉRATION DES VALEURS
    // =========================================

    #values() {

        const el = this.#el;

        return {
            title: el.title.value,
            description: el.desc.value,
            type: this.#type,

            endDate: el.endDate.value,
            endTime: el.endTime.value,

            maxChoices: el.maxChoices.value,
            defaultWeight: el.defaultWeight.value,

            labels: this.#choices.labels,
            choices: this.#choices.items
        };
    }

    // =========================================
    // ÉVÉNEMENTS
    // =========================================

    #bind() {

        const el = this.#el;

        // Changement du type de scrutin
        document.querySelectorAll('input[name="type"]').forEach(r => {

            r.addEventListener("change", () => {

                this.#applyType(r.value);

                this.refresh();
            });
        });

        // Champs touchés
        FIELD_INPUT.forEach(([key, id]) => {

            el[id].addEventListener("blur", () => {

                this.#touched.add(key);

                this.refresh();
            });
        });

        // Champs textuels
        ["title", "desc", "maxChoices", "defaultWeight"].forEach(id => {

            el[id].addEventListener("input", () => this.refresh());
        });

        // Date et heure
        [["date", "endDate"], ["time", "endTime"]].forEach(([key, id]) => {

            el[id].addEventListener("input", () => {

                this.#touched.add(key);

                this.refresh();
            });
        });

        // Soumission
        el.ballotForm.addEventListener("submit", ev => this.submit(ev));

        // Annulation
        el.cancelBtn.addEventListener("click", () => this.#cancel());

        // Confirmation de sortie
        el.leaveDialog.addEventListener("close", () => {

            if (el.leaveDialog.returnValue === "leave") {

                this.#draft.clear();

                location.href = BallotForm.HOME_PAGE;
            }
        });

        // Mise à jour lors du changement de langue
        new MutationObserver(() => {

            this.#applyType(this.#type);

            this.#choices.refreshLabels();

            this.#el.nextLabel.textContent = this.#t.t(
                this.#loading ? "actions.loading" : "actions.next"
            );

            this.refresh();

        }).observe(document.documentElement, {
            attributes: true,
            attributeFilter: ["lang"]
        });
    }

    // =========================================
    // APPLICATION DU TYPE DE SCRUTIN
    // =========================================

    #applyType(type) {

        const el = this.#el;

        this.#type = type;

        el.maxField.hidden = type !== "multiple";

        el.weightField.hidden = type !== "weighted";

        el.typeHint.textContent = this.#t.t(
            `type.${TYPE_HINT[type]}`
        );

        document.getElementById("hint-weight").textContent =
            this.#t.t("weight.hint");

        document.getElementById("weightUnit").textContent =
            this.#t.t("weight.unit");

        document.getElementById("weightLabel").textContent =
            this.#t.t("weight.label");
    }

    // =========================================
    // TRADUCTION DES ERREURS
    // =========================================

    #text(err) {

        return err ? this.#t.t(err.key, err.vars) : "";
    }

    // =========================================
    // AFFICHAGE DES ERREURS
    // =========================================

    #showError(key) {

        const p = document.getElementById(`err-${key}`);

        if (!p) return;

        const msg = this.#text(this.#errors[key]);

        const visible = Boolean(msg) && this.#touched.has(key);

        p.hidden = !visible;

        p.querySelector("span").textContent = visible ? msg : "";

        if (key !== "choices") {

            p.closest(".field")
                ?.querySelectorAll(".control")
                .forEach(c => c.classList.toggle("is-invalid", visible));
        }

        if (key === "title") {

            this.#el.title.setAttribute(
                "aria-invalid",
                String(visible)
            );
        }
    }

    // =========================================
    // ACTUALISATION DU FORMULAIRE
    // =========================================

    refresh() {

        const el = this.#el;

        const e = this.#errors = this.#validator.validate(
            this.#values()
        );

        const hasErrors = Object.keys(e).length > 0;

        ["title", "max", "weight", "choices", "date", "time"]
            .forEach(k => this.#showError(k));

        const show = this.#touched.has("choices");

        this.#choices.markEmpty(
            show &&
            Boolean(e.choices) &&
            e.choices.key !== "errors.choicesMin"
        );

        el.choicesCount.classList.toggle(
            "is-error",
            show && Boolean(e.choices)
        );

        const n = this.#choices.count;

        el.choicesCount.textContent = this.#t.t(
            "choices.count",
            {
                n,
                min: ChoiceList.MIN
            }
        );

        document.getElementById("hint-max").textContent =
            this.#t.t("max.hint", {
                n: Math.max(n - 1, 1)
            });

        el.statusValid.hidden = hasErrors || this.#loading;

        el.statusHint.hidden = !(hasErrors || this.#loading);

        el.statusHint.textContent = this.#t.t(
            this.#loading ? "status.saving" : "status.incomplete"
        );

        // Ne jamais activer le bouton pendant la sauvegarde
        //el.nextBtn.disabled = hasErrors || this.#loading;
    }

    // =========================================
    // GESTION DU CHARGEMENT
    // =========================================

    #setLoading(on) {

        const el = this.#el;

        this.#loading = on;

        el.formFields.disabled = on;

        el.cancelBtn.disabled = on;

        this.#spinner.hidden = !on;

        el.nextArrow.hidden = on;

       // el.nextBtn.classList.toggle("is-loading", on);

        //el.nextBtn.setAttribute("aria-busy", String(on));

        el.nextLabel.textContent = this.#t.t(
            on ? "actions.loading" : "actions.next"
        );

        this.refresh();
    }

    // =========================================
    // FOCUS SUR LA PREMIÈRE ERREUR
    // =========================================

    #focusFirstError() {

        const hit = FIELD_INPUT.find(([k]) => this.#errors[k]);

        if (hit) {
            this.#el[hit[1]].focus();
        } else {
            this.#choices.focusFirst();
        }
    }

    // =========================================
    // SOUMISSION DU BULLETIN
    // =========================================

    async submit(ev) {

        ev.preventDefault();

        // Empêcher les soumissions multiples
        if (this.#loading) return;

        // Tous les champs deviennent touchés
        [
            "title",
            "date",
            "time",
            "max",
            "weight",
            "choices"
        ].forEach(k => this.#touched.add(k));

        this.refresh();

        // Vérification des erreurs
        if (Object.keys(this.#errors).length) {

            return this.#focusFirstError();
        }

        // Vérification de la connexion
        if (!navigator.onLine) {

            return this.#toaster.error(
                this.#t.t("toast.offline")
            );
        }

        this.#setLoading(true);

        let ok = false;

        try {

            // Simulation du délai de sauvegarde
            await new Promise(resolve =>
                setTimeout(resolve, BallotForm.SAVE_DELAY)
            );

            // Construction des données
            const data = this.#draft.build(
                this.#values()
            );

            // Sauvegarde du brouillon
            ok = await this.#draft.save(data);

        } catch (error) {

            console.error(
                "Erreur lors de la sauvegarde du bulletin :",
                error
            );

            this.#toaster.error(
                this.#t.t("toast.saveError")
            );

            return;

        } finally {

            // Toujours arrêter le spinner
            this.#setLoading(false);
        }

        // Vérification du résultat
        if (!ok) {

            return this.#toaster.error(
                this.#t.t("toast.saveError")
            );
        }

        // Succès
        this.#toaster.success(
            this.#t.t("toast.saved")
        );

        // Redirection
        setTimeout(() => {

            location.href = BallotForm.NEXT_PAGE;

        }, BallotForm.REDIRECT_DELAY);
    }

    // =========================================
    // ANNULATION
    // =========================================

    #cancel() {

        const v = this.#values();

        const dirty =
            v.title.trim() ||
            v.description.trim() ||
            v.endDate ||
            v.endTime ||
            v.labels.some(l => l.trim());

        if (!dirty) {

            location.href = BallotForm.HOME_PAGE;

        } else {

            this.#el.leaveDialog.showModal();
        }
    }
}

// =========================================
// FONCTION D'INITIALISATION
// =========================================

export default function init({
    storage,
    translator,
    toaster
}) {

    return new BallotForm({
        translator,
        toaster,
        draft: new BallotDraft(storage)
    }).init();
}

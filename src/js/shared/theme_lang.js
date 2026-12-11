import { I18N } from "./I8n.js";
import { SafeStorage } from "./SafeStorage.js";
import { ThemeManager } from "./ThemeManager.js";
import { Translator } from "./Translator.js";

export const getTranslation = Translator.lookup;   // export historique conservé

const page = window.location.pathname.split("/").filter(Boolean).pop()
    ?.replace(/\.html$/, "") || "index";
const pageName = page === "" ? "index" : page;

const storage = new SafeStorage();

export const theme = new ThemeManager(storage).init();
export const translator = new Translator({ storage, i18n: I18N, page: pageName }).init();

// Contrôleurs de page : on ajoute une ligne à chaque étape du refactoring
const CONTROLLERS = {
    // "create-scrutin": () => import("../organizer/BallotForm.js"),
    // "registre":       () => import("../organizer/RegistryPage.js"),
    // "join-session":   () => import("../voter/JoinPage.js"),
};

CONTROLLERS[pageName]?.().then(module => module.default?.({ storage, theme, translator }));
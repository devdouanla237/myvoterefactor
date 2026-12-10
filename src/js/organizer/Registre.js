/**
 * registre.js : page « Registre des électeurs » (registre.html).
 *
 * Ce que fait la page :
 *   1. lit le scrutin préparé à la page précédente (brouillon enregistré par draft.js) ;
 *   2. l'organisateur charge la liste des jetons (fichier .txt ou .csv, ou saisie à la main) ;
 *   3. la liste est affichée (jetons masqués) et enregistrée chiffrée (registreVault.js)
 *      pour survivre à un rafraîchissement de la page ;
 *   4. le bouton « Suivant » crée la session (createSession.js), puis ouvre « Mes sessions ».
 *
 * Fichiers utilisés :
 *   registreParse.js   lire et vérifier les jetons
 *   registreVault.js   enregistrement chiffré de la liste
 *   createSession.js   création de la session
 *   I8n.js             textes FR / EN (clés « registre.* », voir la fonction t)
 */

import { I18N } from "../shared/I8n.js";
import { LIMITS, parseLines, mergeEntries, maskToken, checkFile } from "./registreParse.js";
import { saveRegistry, loadRegistry, clearRegistry } from "./registreVault.js";
import { createSession } from "./createSession.js";


// ----------------------------------------------------------------------
// Réglages
// ----------------------------------------------------------------------

const CLE_BROUILLON = "p2pve.ballotDraft";
const PAGE_RETOUR = "admin.html";
const PAGE_SUIVANTE = "mes-sessions.html";
const DELAI_SAUVEGARDE = 500;     // ms entre la dernière modification d'un poids et l'enregistrement
const DUREE_MESSAGE = 4500;       // ms d'affichage d'un message


// ----------------------------------------------------------------------
// Éléments de la page
// ----------------------------------------------------------------------

const $ = (selecteur, racine = document) => racine.querySelector(selecteur);

const el = {};

[
    "alerts", "noBallot", "ballotSummary", "weightedNote", "weightedText", "dropzone", "dropFormat",
    "importBtn", "fileInput", "manualLabel", "manualInput", "manualHint", "addBtn", "counterNum",
    "counterText", "counterWeight", "clearBtn", "tableWrap", "thWeight", "rows", "emptyState", "vault",
    "statusHint", "statusValid", "backBtn", "nextBtn", "nextLabel", "nextArrow", "clearDialog",
    "clearText", "toasts", "net", "netLabel"
].forEach(function (id) {
    el[id] = document.getElementById(id);
});

const roueChargement = $(".spinner", el.nextBtn);


// ----------------------------------------------------------------------
// Textes (français / anglais)
// ----------------------------------------------------------------------

// Messages ajoutés pour la création de la session (absents du dictionnaire I8n.js)
const TEXTES_CREATION = {
    fr: {
        creer: {
            ok: "Session {id} créée.",
            erreurTitre: "La session n'a pas pu être créée",
            stockage: "L'espace de stockage du navigateur est plein : réduisez les photos ou le nombre d'électeurs."
        }
    },
    en: {
        creer: {
            ok: "Session {id} created.",
            erreurTitre: "The session could not be created",
            stockage: "The browser storage is full: use fewer photos or fewer voters."
        }
    }
};

function langue() {
    return document.documentElement.lang === "en" ? "en" : "fr";
}

// Cherche « a.b.c » dans un objet imbriqué
function chercher(objet, cle) {

    let valeur = objet;

    for (const partie of cle.split(".")) {
        valeur = valeur ? valeur[partie] : undefined;
    }

    return valeur;
}

// Texte traduit ; remplace {nom} par vars.nom ; renvoie la clé si le texte n'existe pas
function t(cle, vars = {}) {

    const texte =
        chercher(TEXTES_CREATION[langue()], cle) ??
        chercher(I18N[langue()] && I18N[langue()].registre, cle) ??
        chercher(I18N.fr && I18N.fr.registre, cle) ??
        cle;

    return String(texte).replace(/\{(\w+)\}/g, function (_, nom) {
        return vars[nom] ?? "";
    });
}

// Singulier ou pluriel : « base.one » ou « base.many »
function pluriel(n, base, vars = {}) {

    const estUn = langue() === "fr" ? n < 2 : n === 1;

    return t(base + (estUn ? ".one" : ".many"), { n: n, ...vars });
}


// ----------------------------------------------------------------------
// État de la page
// ----------------------------------------------------------------------

function lireScrutin() {

    try {

        const brouillon = JSON.parse(localStorage.getItem(CLE_BROUILLON) || "null");

        return brouillon && brouillon.title && Array.isArray(brouillon.choices) ? brouillon : null;

    } catch (e) {

        return null;
    }
}

let scrutin = lireScrutin();       // brouillon du scrutin, ou null
let jetons = [];                   // [{ token, weight }]
let etatCoffre = "idle";           // idle | saving | saved | error
let creationEnCours = false;

const estPondere = () => scrutin !== null && scrutin.type === "weighted";

const poidsParDefaut = () => Number(scrutin && scrutin.weighting && scrutin.weighting.defaultWeight) || 1;

const poidsValide = poids => Number.isInteger(poids) && poids >= 1 && poids <= LIMITS.MAX_WEIGHT;

const poidsInvalides = () => (estPondere() ? jetons.filter(j => !poidsValide(j.weight)) : []);

function poidsTotal() {

    return jetons.reduce(function (somme, j) {
        return somme + (poidsValide(j.weight) ? j.weight : 0);
    }, 0);
}


// ----------------------------------------------------------------------
// Messages : petites notifications et alertes
// ----------------------------------------------------------------------

function notifier(message, type = "info") {

    const bulle = document.createElement("div");

    bulle.className = "toast toast--" + type;
    bulle.textContent = message;

    el.toasts.append(bulle);

    setTimeout(function () {
        bulle.remove();
    }, DUREE_MESSAGE);
}

function supprimerAlertes(...groupes) {

    groupes.forEach(function (groupe) {
        el.alerts.querySelectorAll('[data-groupe="' + groupe + '"]').forEach(function (alerte) {
            alerte.remove();
        });
    });
}

// Une seule alerte par groupe : la nouvelle remplace l'ancienne
function afficherAlerte(groupe, type, titre, corps = "", details = []) {

    supprimerAlertes(groupe);

    const boite = document.createElement("div");

    boite.className = "alert alert--" + type;
    boite.dataset.groupe = groupe;
    boite.setAttribute("role", type === "error" ? "alert" : "status");

    boite.innerHTML =
        '<svg class="icon"><use href="#' + (type === "info" ? "i-info" : "i-alert") + '"/></svg>' +
        '<div class="alert__body"><strong></strong><p></p><ul></ul></div>' +
        '<button type="button" class="alert__close"><svg class="icon icon--sm"><use href="#i-x"/></svg></button>';

    $("strong", boite).textContent = titre;
    $("p", boite).textContent = corps;

    details.forEach(function (ligne) {
        const item = document.createElement("li");
        item.textContent = ligne;
        $("ul", boite).append(item);
    });

    const fermer = $(".alert__close", boite);
    fermer.setAttribute("aria-label", t("alert.close"));
    fermer.addEventListener("click", function () {
        boite.remove();
    });

    el.alerts.prepend(boite);
}


// ----------------------------------------------------------------------
// Affichage
// ----------------------------------------------------------------------

// Libellés qui dépendent du type de scrutin et de la langue
function afficherTextes() {

    const pondere = estPondere();

    document.querySelectorAll("[data-i18n-aria]").forEach(function (element) {
        element.setAttribute("aria-label", t(element.dataset.i18nAria));
    });

    el.manualLabel.textContent = t(pondere ? "manual.labelWeighted" : "manual.label");
    el.manualInput.placeholder = t(pondere ? "manual.placeholderWeighted" : "manual.placeholder");
    el.manualHint.textContent = t(pondere ? "manual.hintWeighted" : "manual.hint", { w: poidsParDefaut() });
    el.dropFormat.textContent = t(pondere ? "drop.formatWeighted" : "drop.format");

    el.weightedNote.hidden = !pondere;
    el.weightedText.textContent = t("weighted.text", { w: poidsParDefaut() });
    el.thWeight.hidden = !pondere;
}

// Rappel du scrutin choisi à l'étape précédente
function afficherScrutin() {

    el.noBallot.hidden = scrutin !== null;
    el.ballotSummary.hidden = scrutin === null;

    if (scrutin === null) {
        return;
    }

    $(".bs-title", el.ballotSummary).textContent = scrutin.title;
    $(".bs-type", el.ballotSummary).textContent = t("type." + scrutin.type);
    $(".bs-meta", el.ballotSummary).textContent = t("ballot.choices", { n: scrutin.choices.length });
}

function afficherCompteur() {

    const n = jetons.length;

    el.counterNum.textContent = n;
    el.counterText.textContent = t(n < 2 && langue() === "fr" || n === 1 ? "count.one" : "count.many");

    el.counterWeight.hidden = !(estPondere() && n > 0);
    el.counterWeight.textContent = t("count.weight", { w: poidsTotal() });

    el.clearBtn.disabled = n === 0;
}

// Une ligne du tableau : numéro, jeton masqué, poids (si pondéré), bouton supprimer
function creerLigne(jeton, index) {

    const ligne = document.createElement("tr");

    ligne.dataset.index = index;

    ligne.innerHTML =
        '<td class="col-n">' + (index + 1) + "</td>" +
        '<td class="col-token"><code class="token"></code></td>' +
        (estPondere()
            ? '<td class="col-weight"><div class="control"><input type="number" class="weight-input" min="1" step="1" inputmode="numeric"></div></td>'
            : "") +
        '<td class="col-del"><button type="button" class="icon-btn delete"><svg class="icon"><use href="#i-trash"/></svg></button></td>';

    $(".token", ligne).textContent = maskToken(jeton.token);

    const champPoids = $(".weight-input", ligne);

    if (champPoids) {
        champPoids.value = Number.isFinite(jeton.weight) ? jeton.weight : "";
        champPoids.setAttribute("aria-label", t("table.weightOf", { n: index + 1 }));
        $(".control", ligne).classList.toggle("is-invalid", !poidsValide(jeton.weight));
    }

    $(".delete", ligne).setAttribute("aria-label", t("table.delete", { n: index + 1 }));

    return ligne;
}

function afficherTableau() {

    const vide = jetons.length === 0;

    el.tableWrap.hidden = vide;
    el.emptyState.hidden = !vide;

    el.rows.replaceChildren(...jetons.map(creerLigne));
}

// Bouton « Suivant » et message d'état
function afficherBoutons() {

    let raison = null;

    if (scrutin === null) {
        raison = "status.noBallot";
    } else if (jetons.length === 0) {
        raison = "status.empty";
    } else if (poidsInvalides().length > 0) {
        raison = "status.badWeights";
    }

    const pret = raison === null;

    el.nextBtn.disabled = !pret || creationEnCours;
    el.statusValid.hidden = !pret;
    el.statusHint.hidden = pret;

    if (pret) {
        const n = jetons.length;
        $("span", el.statusValid).textContent =
            t("status.ready") + " · " + n + " " + t(n === 1 || (n < 2 && langue() === "fr") ? "count.one" : "count.many");
    } else {
        el.statusHint.textContent = t(raison);
    }
}

// Message « liste enregistrée chiffrée »
function afficherCoffre() {

    const etat = jetons.length > 0 ? etatCoffre : "idle";

    el.vault.hidden = etat === "idle";
    el.vault.dataset.state = etat;

    if (etat === "idle") {
        return;
    }

    $("use", el.vault).setAttribute("href", etat === "saving" ? "#i-loader" : etat === "error" ? "#i-alert" : "#i-lock");
    $("svg", el.vault).classList.toggle("spinner", etat === "saving");
    $("span", el.vault).textContent = t("vault." + etat);
}

function afficherReseau() {

    const enLigne = navigator.onLine;

    el.net.dataset.state = enLigne ? "online" : "offline";
    el.netLabel.textContent = t(enLigne ? "net.online" : "net.offline");
}

function afficherTout() {

    afficherTextes();
    afficherScrutin();
    afficherCompteur();
    afficherTableau();
    afficherBoutons();
    afficherCoffre();
    afficherReseau();
}

// Après un ajout ou une suppression : ce qui dépend de la liste
function afficherListe() {

    afficherCompteur();
    afficherTableau();
    afficherBoutons();
}


// ----------------------------------------------------------------------
// Enregistrement chiffré de la liste (pour survivre à un rafraîchissement)
// ----------------------------------------------------------------------

let fileSauvegarde = Promise.resolve();   // les enregistrements se font l'un après l'autre
let dernierNumero = 0;
let minuteur = 0;

function sauvegarder() {

    clearTimeout(minuteur);

    // Tant qu'un poids est invalide, on garde la dernière version enregistrée
    if (poidsInvalides().length > 0) {
        return fileSauvegarde;
    }

    const copie = jetons.map(j => ({ token: j.token, weight: j.weight }));
    const numero = ++dernierNumero;

    etatCoffre = "saving";
    afficherCoffre();

    fileSauvegarde = fileSauvegarde
        .then(() => saveRegistry(copie))
        .catch(() => false)
        .then(function (ok) {

            // Une sauvegarde plus récente a été lancée : on ne mélange pas les états
            if (numero !== dernierNumero) {
                return;
            }

            etatCoffre = ok ? "saved" : "error";
            afficherCoffre();
        });

    return fileSauvegarde;
}

function sauvegarderPlusTard() {

    clearTimeout(minuteur);
    minuteur = setTimeout(sauvegarder, DELAI_SAUVEGARDE);
}


// ----------------------------------------------------------------------
// Ajout de jetons (fichier ou saisie manuelle)
// ----------------------------------------------------------------------

// Lit le texte, ajoute les jetons valides et signale les problèmes.
// Renvoie { ajoutes, invalides } : les lignes invalides peuvent être corrigées par l'organisateur.
function ajouterTexte(texte) {

    supprimerAlertes("file", "dup", "ignored", "overflow");

    const lu = parseLines(texte, { weighted: estPondere(), defaultWeight: poidsParDefaut() });

    // Lignes ignorées (jeton ou poids incorrect)
    if (lu.invalid.length > 0) {

        const details = lu.invalid.slice(0, 5).map(function (ligne) {
            return t("alert.ignored." + ligne.reason, { line: ligne.line });
        });

        if (lu.invalid.length > 5) {
            details.push(t("alert.dup.more", { k: lu.invalid.length - 5 }));
        }

        afficherAlerte("ignored", "warning", pluriel(lu.invalid.length, "alert.ignored"), "", details);
    }

    // Aucune ligne valide
    if (lu.entries.length === 0) {

        supprimerAlertes("ignored");

        afficherAlerte(
            "file", "error", t("alert.noValid"),
            t(estPondere() ? "file.NO_VALID_W" : "file.NO_VALID"),
            lu.invalid.slice(0, 3).map(ligne => t("alert.ignored." + ligne.reason, { line: ligne.line }))
        );

        return { ajoutes: 0, invalides: lu.invalid };
    }

    const fusion = mergeEntries(jetons.map(j => j.token), lu.entries);

    jetons.push(...fusion.accepted);

    // Jetons déjà présents
    if (fusion.duplicates.length > 0) {

        const details = fusion.duplicates.slice(0, 5).map(maskToken);

        if (fusion.duplicates.length > 5) {
            details.push(t("alert.dup.more", { k: fusion.duplicates.length - 5 }));
        }

        afficherAlerte("dup", "warning", pluriel(fusion.duplicates.length, "alert.dup"), t("alert.dup.text"), details);
    }

    // Trop d'électeurs
    if (fusion.overflow > 0) {
        afficherAlerte(
            "overflow", "warning", t("alert.overflow.title"),
            t("alert.overflow.text", { max: LIMITS.MAX_VOTERS, n: fusion.overflow })
        );
    }

    if (fusion.accepted.length > 0) {
        notifier(pluriel(fusion.accepted.length, "toast.added"), "success");
        afficherListe();
        sauvegarder();
    }

    return { ajoutes: fusion.accepted.length, invalides: lu.invalid };
}

async function importerFichier(fichier) {

    el.dropzone.classList.remove("is-error");
    supprimerAlertes("file");

    const verification = await checkFile(fichier);

    if (!verification.ok) {

        el.dropzone.classList.add("is-error");

        afficherAlerte("file", "error", t("alert.fileInvalid"), fichier.name + " : " + t("file." + verification.reason));

        return;
    }

    const resultat = ajouterTexte(verification.text);

    if (resultat.ajoutes === 0 && jetons.length === 0) {
        el.dropzone.classList.add("is-error");
    }
}


// Bouton « Importer » et choix du fichier
el.importBtn.addEventListener("click", function (evenement) {
    evenement.stopPropagation();
    el.fileInput.click();
});

el.dropzone.addEventListener("click", function (evenement) {
    if (!evenement.target.closest("button, input")) {
        el.fileInput.click();
    }
});

el.fileInput.addEventListener("change", function () {

    const fichier = el.fileInput.files[0];

    el.fileInput.value = "";      // permet de réimporter le même fichier

    if (fichier) {
        importerFichier(fichier);
    }
});

// Glisser-déposer
["dragenter", "dragover"].forEach(function (nom) {
    el.dropzone.addEventListener(nom, function (evenement) {
        evenement.preventDefault();
        el.dropzone.classList.add("is-dragover");
    });
});

["dragleave", "dragend"].forEach(function (nom) {
    el.dropzone.addEventListener(nom, function (evenement) {
        if (!el.dropzone.contains(evenement.relatedTarget)) {
            el.dropzone.classList.remove("is-dragover");
        }
    });
});

el.dropzone.addEventListener("drop", function (evenement) {

    evenement.preventDefault();
    el.dropzone.classList.remove("is-dragover");

    const fichiers = Array.from(evenement.dataTransfer ? evenement.dataTransfer.files : []);

    if (fichiers.length === 0) {
        return;
    }

    if (fichiers.length > 1) {
        notifier(t("toast.multi", { name: fichiers[0].name }), "info");
    }

    importerFichier(fichiers[0]);
});

// Un fichier lâché à côté de la zone ne doit pas ouvrir la page du navigateur
window.addEventListener("dragover", evenement => evenement.preventDefault());
window.addEventListener("drop", evenement => evenement.preventDefault());


// Saisie manuelle
function majBoutonAjouter() {
    el.addBtn.disabled = el.manualInput.value.trim() === "";
}

function ajouterSaisie() {

    if (el.addBtn.disabled) {
        return;
    }

    const resultat = ajouterTexte(el.manualInput.value);

    // Les lignes invalides restent dans la zone pour être corrigées
    el.manualInput.value = resultat.invalides.map(ligne => ligne.raw).join("\n");

    majBoutonAjouter();
    el.manualInput.focus();
}

el.manualInput.addEventListener("input", majBoutonAjouter);

el.manualInput.addEventListener("keydown", function (evenement) {
    if (evenement.key === "Enter" && (evenement.ctrlKey || evenement.metaKey)) {
        evenement.preventDefault();
        ajouterSaisie();
    }
});

el.addBtn.addEventListener("click", ajouterSaisie);


// ----------------------------------------------------------------------
// Tableau : supprimer une ligne, modifier un poids
// ----------------------------------------------------------------------

el.rows.addEventListener("click", function (evenement) {

    const bouton = evenement.target.closest(".delete");

    if (!bouton) {
        return;
    }

    const index = Number(bouton.closest("tr").dataset.index);

    jetons.splice(index, 1);

    afficherListe();
    sauvegarder();

    // Le focus reste dans le tableau, sinon on revient à la saisie
    const suivant = $('tr[data-index="' + Math.min(index, jetons.length - 1) + '"] .delete', el.rows);

    (suivant || el.manualInput).focus();
});

el.rows.addEventListener("input", function (evenement) {

    if (!evenement.target.matches(".weight-input")) {
        return;
    }

    const ligne = evenement.target.closest("tr");
    const jeton = jetons[Number(ligne.dataset.index)];

    if (!jeton) {
        return;
    }

    jeton.weight = evenement.target.value === "" ? NaN : Number(evenement.target.value);

    $(".control", ligne).classList.toggle("is-invalid", !poidsValide(jeton.weight));

    afficherCompteur();
    afficherBoutons();

    if (poidsInvalides().length === 0) {
        sauvegarderPlusTard();
    }
});


// ----------------------------------------------------------------------
// Vider la liste (fenêtre de confirmation)
// ----------------------------------------------------------------------

function toutVider() {

    jetons = [];

    el.alerts.replaceChildren();
    el.dropzone.classList.remove("is-error");

    sauvegarder();
    afficherTout();

    notifier(t("toast.cleared"), "info");
    el.manualInput.focus();
}

el.clearBtn.addEventListener("click", function () {

    el.clearText.textContent = t("dlg.text", { n: jetons.length });
    el.clearDialog.returnValue = "";

    if (el.clearDialog.showModal) {
        el.clearDialog.showModal();
    } else if (confirm(t("dlg.title"))) {
        toutVider();
    }
});

el.clearDialog.addEventListener("close", function () {

    if (el.clearDialog.returnValue === "clear") {
        toutVider();
    }
});


// ----------------------------------------------------------------------
// Bouton « Suivant » : créer la session
// ----------------------------------------------------------------------

function definirChargement(actif) {

    creationEnCours = actif;

    roueChargement.hidden = !actif;
    el.nextArrow.hidden = actif;
    el.nextBtn.classList.toggle("is-loading", actif);
    el.nextBtn.setAttribute("aria-busy", String(actif));
    el.nextLabel.textContent = t(actif ? "actions.loading" : "actions.next");

    afficherBoutons();

    if (actif) {
        el.nextBtn.disabled = true;
    }
}

// Texte d'erreur compréhensible pour l'organisateur
function messageErreur(erreur) {

    if (erreur && erreur.code === "STORAGE_FULL") {
        return t("creer.stockage");
    }

    // Les erreurs de Election.js (BAD_ELECTION) sont déjà des phrases claires
    return erreur && erreur.message ? erreur.message : String(erreur);
}

async function creerSession() {

    if (el.nextBtn.disabled || creationEnCours) {
        return;
    }

    definirChargement(true);
    supprimerAlertes("creer");

    try {

        const resultat = await createSession(scrutin, jetons);

        // Le brouillon et la liste ont servi : on les efface (après la fin d'un éventuel enregistrement)
        clearTimeout(minuteur);
        dernierNumero++;
        await fileSauvegarde;
        clearRegistry();
        localStorage.removeItem(CLE_BROUILLON);

        notifier(t("creer.ok", { id: resultat.session.sessionId }), "success");

        setTimeout(function () {
            location.href = PAGE_SUIVANTE;
        }, 800);

    } catch (erreur) {

        console.error("Création de la session :", erreur);

        definirChargement(false);

        afficherAlerte("creer", "error", t("creer.erreurTitre"), messageErreur(erreur));
    }
}

el.nextBtn.addEventListener("click", creerSession);


// ----------------------------------------------------------------------
// Démarrage
// ----------------------------------------------------------------------

async function demarrer() {

    el.backBtn.href = PAGE_RETOUR;

    majBoutonAjouter();
    afficherTout();

    // Reprise après un rafraîchissement : on relit la liste chiffrée
    const reprise = await loadRegistry();

    if (reprise.status === "ok") {

        jetons = reprise.entries;
        etatCoffre = "saved";

    } else if (reprise.status === "locked" || reprise.status === "corrupt") {

        afficherAlerte("vault", "info", t("alert.locked.title"), t("alert.locked.text"));
    }

    afficherTout();
}

// theme_lang.js change l'attribut lang de <html> : on retraduit les textes
new MutationObserver(function () {
    afficherTout();
    el.nextLabel.textContent = t(creationEnCours ? "actions.loading" : "actions.next");
}).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });

window.addEventListener("online", afficherReseau);
window.addEventListener("offline", afficherReseau);

demarrer();
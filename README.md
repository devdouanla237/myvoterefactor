# P2P-VoteEngine : refactoring orienté objet

Document de conception pour le refactoring de la partie JavaScript.
**Statut : proposition à valider. Aucun fichier du projet n'a été modifié.**

Contraintes : ne jamais modifier les fichiers HTML et CSS, conserver les identifiants, classes, `data-*` et événements utilisés par le JavaScript, ne pas introduire de framework, préserver toutes les fonctionnalités.

## Sommaire

1. Diagnostic de l'existant
2. Architecture cible
3. Diagrammes de classes (avec cardinalités et verbes)
4. À quoi sert chaque diagramme de classes
5. Rôle de chaque nouvelle classe
6. Focus : `BallotForm`
7. Diagrammes de séquence des workflows
8. Plan de refactoring progressif
9. Décisions à valider

---

## 1. Diagnostic de l'existant

Les deux dépôts sont mélangés dans les fichiers analysés :

- **MyVoteRefactor** : `src/pages/{organizer,voter}/`, `src/js/{shared,ledger,election,organizer,crypto}/`, `vite.config.js`, arborescence cible du readme.
- **MyVote** : `NetworkManager/`, `admin/`, `user/`, `utils/I8n.js`, `salle-attente.js`, `waiting-room.js`, pages de test.

Fichiers non fournis : `lancement.html`, `voter.html`, `PATCH_router_ELECTION.md`, `DIAGRAMME_CLASSES_CONCEPTION.md`.

### Déjà orienté objet (à conserver presque tel quel)

`NetworkManager`, `MessageRouter`, `PeerMesh`, `PeerReconnector`, `LedgerSync`, `Block`, `Ledger`, `BlockValidator`, `Election`, `ElectionInfoSync`, `SessionStore`, `SessionOpener`, `SessionsView`.

### Procédural (à transformer)

- Formulaire de création : `createForm.js`, `choices.js`, `validation.js`, `draft.js`, `state.js` (état global partagé), `ui.js`, `config.js`, `translate.js`.
- Page registre : `registre.js` (environ 300 lignes au niveau module), `registreParse.js`, `registreVault.js`.
- `theme_lang.js`, `join.js`, `joinSession.js`, `join-session.js`, `receiptScreen.js`.
- `salle-attente.js` (IIFE avec adaptateur simulé) et `waiting-room.js` (réseau réel) : deux versions de la même page.
- `host.js` et `join.js` (réseau), qui s'appuient sur un `network` global.

### Duplications

`host.js` (2 copies, dont une avec un mauvais chemin d'import), `I8n.js` (2 versions), `registre.html` (3 emplacements), `join.css` (3 versions), `createForm copy.js`, `admin copy.css`, `create-election.js` (ancien modèle).

### Problèmes qui compliqueront le refactoring

1. **Le HTML ne charge pas le JS de page** dans MyVoteRefactor (`join-session.html`, `create-scrutin.html`, `mes-sessions.html`, `registre.html` : seulement `theme_lang.js`, ou un script commenté). Les contrôleurs de page doivent donc être chargés autrement (voir section 5).
2. **Éléments DOM attendus mais absents** : `#sessionErr`, `#tokenErr` (commentés), `#net`, `#netLabel`, `#resultSection`, `#jsonOutput`, `#copyJson`, `#downloadJson`. Les classes devront tolérer leur absence (`?.`).
3. **Imports incohérents** : `ElectionInfoSync` importe `../NetworkManager/router.js` alors que le readme prévoit `network/` ; `translate.js` et `registre_i18n.js` pointent vers `utils/I8n` alors que l'autre dépôt a `shared/I8n` ; `variables.css` (version MyVote) s'importe lui-même.
4. **`ElectionInfoSync.start()` lève une erreur** : `ELECTION_REQUEST` et `ELECTION_INFO` n'existent pas dans `router.js`. `UNKNOWN_TOKEN` n'est pas dans la liste `REJECT` du routeur.
5. **Deux modèles du vote pondéré** : poids par choix (ancien `create-election.js`) contre poids par électeur (`Election`, `draft.js`). Le second est conservé.
6. **Normalisation du jeton non unifiée** : `joinSession.js` met en majuscules, `join.js` fait seulement `trim`. Or `tokenHash` doit être identique côté organisateur et électeur.
7. **Les pages de test importent** `network`, `hostSession`, `joinSession`, `startMesh`, `startReconnect`, `startSync`, `createMockLedger` : ces exports doivent rester disponibles.
8. **`receiptHash.js` est une IIFE attachée à `window`**, pas un module ES.
9. **Fonctions annoncées mais absentes du code fourni** : IndexedDB (`LedgerRepository`), clôture, dépouillement, résultats (`results.js` est vide), page de lancement, page de vote. Ce sont des fonctionnalités à créer, pas à refactorer.

---

## 2. Architecture cible

Elle suit le readme de MyVoteRefactor. Le dossier réseau reste `NetworkManager/` (le code existant l'importe déjà).

```
src/js/
├── shared/          SafeStorage, ThemeManager, Translator, Toaster, NetworkIndicator, I8n, main (point d'entrée)
├── NetworkManager/  NetworkManager, MessageRouter, SessionConnector, PeerMesh, PeerReconnector, LedgerSync, SessionNode
├── ledger/          Block, BlockValidator, Ledger
├── election/        Election, ElectionInfoSync
├── crypto/          keys.js, ballot.js, receiptHash.js  (modules de fonctions)
├── organizer/       BallotForm, ChoiceList, BallotValidator, BallotDraft, TokenHasher,
│                    TokenParser, VoterRegistry, RegistryVault, RegistryPage,
│                    SessionStore, SessionsPage, SessionOpener
└── voter/           JoinPage, WaitingRoomPage, ReceiptScreen
```

**Le dossier `crypto/` reste en fonctions** : `keys.js`, `ballot.js` et `receiptHash.js` n'ont aucun état. Une classe ne contenant que des méthodes statiques serait de la décoration. `TokenHasher` mérite une classe car il porte un état (le sel de session).

---

## 3. Diagrammes de classes

Lecture d'une relation : `A "1" *-- "0..*" B : contient` signifie « un A contient de 0 à plusieurs B ». Les classes `<<existe>>` sont déjà écrites ; les autres sont à créer.

| Notation | Signification |
|---|---|
| `1` | exactement un |
| `0..1` | zéro ou un |
| `0..*` | zéro à plusieurs |
| `*--` composition | le composant disparaît avec son propriétaire |
| `o--` agrégation | l'objet existe indépendamment |
| `-->` association | lien durable |
| `..>` dépendance | usage ponctuel |

### 3.1 Cœur P2P, registre et scrutin

```mermaid
classDiagram
direction LR
class SessionNode {
  -role
  +host(sessionId)
  +join(sessionId)
  +leave()
}
class SessionConnector {
  +host(sessionId)
  +join(sessionId)
}
class NetworkManager {
  <<existe>>
  -peer
  -connections
  +init(id)
  +connectTo(id)
  +send(id, msg)
  +destroy()
}
class MessageRouter {
  <<existe>>
  -handlers
  +registerHandler(type, fn)
  +broadcast(msg)
  +sendTo(id, msg)
}
class PeerMesh {
  <<existe>>
  +start()
  +getPeers()
}
class PeerReconnector {
  <<existe>>
  +start()
}
class LedgerSync {
  <<existe>>
  +requestSync(peerId)
}
class ElectionInfoSync {
  <<existe>>
  +publish(peerId)
  +request(peerId)
}
class Ledger {
  <<existe>>
  -blocks
  +appendBlock(block)
  +hasToken(hash)
  +verifyChain()
}
class BlockValidator {
  <<existe>>
  +validate(block, ledger)
}
class Block {
  <<existe>>
  +index
  +tokenHash
  +computeHash()
}
class Election {
  <<existe>>
  +choices
  +publicKey
  +isOpen()
  +isAuthorized(hash)
}

SessionNode "1" *-- "1" NetworkManager : possède
SessionNode "1" *-- "1" MessageRouter : possède
SessionNode "1" *-- "1" PeerMesh : organise le maillage avec
SessionNode "1" *-- "0..1" PeerReconnector : reconnecte grâce à
SessionNode "1" *-- "1" LedgerSync : synchronise grâce à
SessionNode "1" *-- "1" ElectionInfoSync : diffuse le scrutin avec
SessionNode "1" *-- "1" Ledger : conserve
SessionNode "1" o-- "0..1" Election : connaît
SessionNode "1" ..> "1" SessionConnector : utilise
SessionConnector "1" ..> "1" NetworkManager : initialise
MessageRouter "1" --> "1" NetworkManager : écoute
PeerMesh "1" ..> "1" MessageRouter : envoie via
PeerReconnector "1" ..> "1" PeerMesh : surveille
LedgerSync "1" ..> "1" MessageRouter : échange via
LedgerSync "1" ..> "1" Ledger : alimente
ElectionInfoSync "1" ..> "1" MessageRouter : échange via
ElectionInfoSync "1" --> "0..1" Election : transmet
Ledger "1" *-- "0..*" Block : contient
Ledger "1" o-- "1" BlockValidator : consulte
BlockValidator "1" ..> "0..*" Block : valide
```

### 3.2 Espace organisateur

```mermaid
classDiagram
direction LR
class BallotForm {
  -state
  +init()
  +refresh()
  +submit()
}
class ChoiceList {
  -choices
  +add()
  +remove(id)
  +reorder()
}
class BallotValidator {
  +validate(values, choices)
}
class BallotDraft {
  +build(values)
  +save()
  +restore()
}
class RegistryPage {
  +init()
  +importFile(file)
  +addManual(text)
}
class VoterRegistry {
  -entries
  +add(entries)
  +remove(id)
  +totalWeight()
}
class TokenParser {
  +parse(text)
  +merge(existing, incoming)
}
class RegistryVault {
  +save(entries)
  +load()
  +clear()
}
class TokenHasher {
  -salt
  +hash(token)
  +buildVoters(entries)
}
class SessionStore {
  <<existe>>
  +create(data)
  +list()
  +setStatus(id, status)
}
class SessionsPage {
  <<existe>>
  +render()
}
class SessionOpener {
  <<existe>>
  +open(sessionId)
}
class SessionNode
class Election {
  <<existe>>
}

BallotForm "1" *-- "1" ChoiceList : gère
BallotForm "1" ..> "1" BallotValidator : vérifie avec
BallotForm "1" --> "1" BallotDraft : enregistre dans
BallotDraft "1" ..> "0..1" Election : alimente
RegistryPage "1" *-- "1" VoterRegistry : affiche
RegistryPage "1" ..> "1" TokenParser : lit les jetons avec
RegistryPage "1" --> "1" RegistryVault : sauvegarde via
VoterRegistry "1" ..> "1" TokenHasher : fournit les jetons à
TokenHasher "1" ..> "0..1" Election : fournit les électeurs à
SessionsPage "1" --> "1" SessionStore : liste les sessions de
SessionOpener "1" --> "1" SessionStore : lit et met à jour
SessionOpener "1" ..> "1" SessionNode : démarre
```

### 3.3 Espace électeur et services partagés

```mermaid
classDiagram
direction LR
class JoinPage {
  +init()
  +submit()
}
class WaitingRoomPage {
  +init()
  +retry()
  +leave()
}
class ReceiptScreen {
  +show(receipt)
  +copy()
  +download()
}
class SessionNode
class ThemeManager {
  +apply(theme)
}
class Translator {
  +apply(lang)
  +t(key, vars)
}
class SafeStorage {
  +get(key)
  +set(key, value)
}
class Toaster {
  +show(msg, kind)
}
class NetworkIndicator {
  +update(state, peers)
}

JoinPage "1" ..> "1" SessionNode : rejoint la session via
WaitingRoomPage "1" ..> "1" SessionNode : suit l'état de
WaitingRoomPage "1" --> "1" NetworkIndicator : met à jour
JoinPage "1" ..> "1" Toaster : notifie avec
ThemeManager "1" --> "1" SafeStorage : mémorise le thème dans
Translator "1" --> "1" SafeStorage : mémorise la langue dans
```

---

## 4. À quoi sert chaque diagramme de classes

Un seul diagramme serait illisible (plus de 30 classes). Le découpage suit la séparation du dépôt : réseau et données partagées, organisateur, électeur.

### Diagramme 3.1 : cœur P2P, registre et scrutin

**Question :** comment les navigateurs communiquent-ils, et comment les données du vote sont-elles stockées et partagées ? C'est la partie commune aux deux rôles, sans interface graphique.

| Classes | Rôle |
|---|---|
| `SessionNode` | Point d'entrée unique : assemble toutes les autres classes. |
| `NetworkManager`, `MessageRouter` | Couche basse : connexions PeerJS, puis réception, validation et envoi des messages. |
| `PeerMesh`, `PeerReconnector` | Topologie : chaque nœud est relié à tous les autres, avec reconnexion en cas de coupure. |
| `LedgerSync`, `ElectionInfoSync` | Un nœud qui arrive récupère le registre des votes et les informations du scrutin. |
| `Ledger`, `Block`, `BlockValidator` | La chaîne de blocs (un bloc par vote) et les règles qui refusent un bloc invalide ou un double vote. |
| `Election` | Paramètres du scrutin : choix, date de fin, clé publique, électeurs autorisés. |

À retenir : `SessionNode` contrôle le cycle de vie de ses composants (composition). Le `Ledger` contient ses `Block` mais consulte seulement le `BlockValidator`. Toutes les synchronisations passent par le `MessageRouter` : aucune classe ne parle directement à PeerJS.

### Diagramme 3.2 : espace organisateur

**Question :** comment l'organisateur prépare-t-il un scrutin, de la création au lancement ? Il suit le stepper « Scrutin, Registre, Lancement » et la page « Mes sessions ».

| Classes | Étape |
|---|---|
| `BallotForm`, `ChoiceList`, `BallotValidator`, `BallotDraft` | Étape 1 : saisie, validation et brouillon du scrutin. |
| `RegistryPage`, `VoterRegistry`, `TokenParser`, `RegistryVault` | Étape 2 : import de jetons `.txt` / `.csv`, doublons, stockage chiffré local. |
| `TokenHasher` | Passage à l'étape 3 : transforme les jetons en `tokenHash` pour qu'ils ne circulent jamais en clair. |
| `SessionStore`, `SessionsPage`, `SessionOpener` | Liste des scrutins et ouverture d'une session. |

À retenir : le diagramme montre le flux de données (formulaire + registre + `TokenHasher` donnent l'`Election`). `BallotValidator` est séparé du DOM, donc testable. Le seul lien vers le réseau est `SessionOpener` vers `SessionNode`.

### Diagramme 3.3 : espace électeur et services partagés

**Question :** que fait l'électeur, et quels services transversaux utilisent toutes les pages ?

| Classes | Rôle |
|---|---|
| `JoinPage` | Saisie du Session ID et du jeton, lancement de la connexion. |
| `WaitingRoomPage` | Les trois étapes : hôte, maillage, synchronisation. |
| `ReceiptScreen` | Affichage, copie et téléchargement du reçu. |
| `ThemeManager`, `Translator`, `SafeStorage`, `Toaster`, `NetworkIndicator` | Services partagés : thème, langue, stockage sécurisé, notifications, pastille réseau. |

À retenir : l'électeur utilise le même `SessionNode` que l'organisateur (rôle différent), donc aucun code réseau dupliqué. `SafeStorage` supprime le `try/catch` sur `localStorage` aujourd'hui recopié dans trois fichiers.

### Articulation

```
   Diagramme 3.2                        Diagramme 3.3
   (organisateur)                       (électeur + services)
        │ SessionOpener                      │ JoinPage, WaitingRoomPage
        │ démarre                            │ rejoignent
        ▼                                    ▼
   ┌────────────────────────────────────────────────┐
   │            SessionNode (diagramme 3.1)         │
   │   réseau + registre + scrutin, commun aux deux │
   └────────────────────────────────────────────────┘
```

Message à défendre à l'oral : **une couche métier partagée, deux interfaces indépendantes au-dessus**.

---

## 5. Rôle de chaque nouvelle classe

| Classe | Rôle |
|---|---|
| `SessionNode` | Façade : assemble réseau, maillage, reconnexion, synchro du registre et du scrutin. Remplace les singletons `currentMesh` et `currentSync`, pour l'organisateur et l'électeur. |
| `SessionConnector` | Fusionne `host.js` et `join.js` : crée ou rejoint une session, avec codes d'erreur typés. |
| `SafeStorage` | Accès `localStorage` avec `try/catch` (remplace `store`, `safeGet`, `safeSet` dupliqués). |
| `ThemeManager`, `Translator` | Thème clair/sombre ; langue FR/EN avec la convention `nomDePage.clé`. |
| `Toaster`, `NetworkIndicator` | Notifications et pastille réseau, aujourd'hui recopiées dans 3 fichiers. |
| `BallotForm`, `ChoiceList` | Contrôleur du formulaire de création ; liste des choix (ajout, suppression, ordre, photo). |
| `BallotValidator`, `BallotDraft` | Règles de validation (sans DOM) ; construction, sauvegarde et reprise du brouillon. |
| `TokenParser`, `VoterRegistry`, `RegistryVault`, `RegistryPage` | Lecture et fusion des jetons ; liste des électeurs et poids ; chiffrement local ; contrôleur de page. |
| `TokenHasher` | Génère le sel, calcule `tokenHash`, construit la liste publique d'électeurs. |
| `JoinPage`, `WaitingRoomPage`, `ReceiptScreen` | Contrôleurs des pages électeur. `WaitingRoomPage` fusionne `salle-attente.js` et `waiting-room.js`. |

**Chargement des pages sans toucher au HTML.** `theme_lang.js` est déjà chargé par chaque page. Il instanciera `ThemeManager` et `Translator`, puis fera un `import()` dynamique du contrôleur selon `getPageName()`.

---

## 6. Focus : `BallotForm`

**Rôle :** contrôleur de la page « Création du scrutin » (`create-scrutin.html`, étape 1). Il remplace `createForm.js` et une partie de `state.js`, `ui.js`, `config.js`.

| Responsabilité | Détail |
|---|---|
| Lire le DOM | titre, description, type, nombre max de choix, poids par défaut, date et heure de fin |
| Réagir au type | afficher `#maxField` (multiple) ou `#weightField` (pondéré), changer l'aide |
| Afficher les erreurs | après sortie du champ (logique « touché »), avec `is-invalid` |
| Piloter Suivant | désactivé tant que le formulaire est invalide, état de chargement |
| Gérer Annuler | confirmation via `#leaveDialog` si des données sont saisies |
| Soumettre | valider, construire le brouillon, enregistrer, notifier, rediriger |

Il **orchestre** : les règles sont dans `BallotValidator`, le format du brouillon dans `BallotDraft`, la liste des choix dans `ChoiceList`.

| Classe référencée | Lien | Pourquoi |
|---|---|---|
| `ChoiceList` | Composition | Il la crée et lui passe un callback `onChange`. |
| `BallotValidator` | Dépendance | Reçoit `{valeurs, choix}`, renvoie `{ title, date, time, max, weight, choices }`. |
| `BallotDraft` | Association | `build()`, `save()`, et `restore()` au retour de l'étape 2. |
| `Toaster`, `Translator` | Dépendance | Messages et textes des erreurs. |

Aucune référence au réseau : l'espace organisateur reste découplé du P2P jusqu'au lancement.

```js
export class BallotForm {
  #choices; #validator; #draft; #toaster; #translator;
  #touched = new Set();
  #loading = false;

  constructor({ validator, draft, toaster, translator }) {
    this.#validator = validator;
    this.#draft = draft;
    this.#toaster = toaster;
    this.#translator = translator;
    this.#choices = new ChoiceList({ onChange: () => this.refresh() });
  }

  init()      { /* restaurer le brouillon, brancher les événements, refresh() */ }
  refresh()   { /* valider, afficher les erreurs "touchées", activer/désactiver Suivant */ }
  async submit(event) { /* valider, build(), save(), toast, redirection */ }
}
```

Les identifiants DOM (`#ballotForm`, `#title`, `#maxField`, `#nextBtn`, `#err-title`…) restent ceux du HTML actuel. Les éléments absents de `create-scrutin.html` (`#net`, `#resultSection`, `#jsonOutput`, `#copyJson`) seront tolérés par `?.` ; l'affichage du JSON résultat sera ignoré sur cette page (à confirmer).

---

## 7. Diagrammes de séquence des workflows

Les noms de messages viennent de `CONTRACTS_messages.md`. Les workflows 4 et 5 ne sont pas dans le code actuel (**à développer**).

### 7.1 L'organisateur crée le scrutin et charge le registre

```mermaid
sequenceDiagram
autonumber
actor Org as Organisateur
participant BF as BallotForm
participant BV as BallotValidator
participant BD as BallotDraft
participant RP as RegistryPage
participant TP as TokenParser
participant VR as VoterRegistry
participant RV as RegistryVault

Org->>BF: saisit titre, type, choix, date de fin
BF->>BV: validate(valeurs, choix)
BV-->>BF: erreurs éventuelles
alt formulaire invalide
    BF-->>Org: affiche les erreurs
else formulaire valide
    Org->>BF: clique sur Suivant
    BF->>BD: build() puis save()
    BD-->>BF: brouillon enregistré
    BF-->>Org: redirige vers la page registre
end

Org->>RP: dépose un fichier .txt ou .csv
RP->>TP: parse(texte)
TP-->>RP: jetons valides + lignes invalides
RP->>TP: merge(existants, nouveaux)
TP-->>RP: acceptés + doublons
RP->>VR: add(acceptés)
RP->>RV: save(entrées)
Note over RV: chiffrement RSA-OAEP par blocs de 170 octets
RV-->>RP: true
RP-->>Org: liste mise à jour + alertes
```

### 7.2 L'organisateur lance la session

```mermaid
sequenceDiagram
autonumber
actor Org as Organisateur
participant SO as SessionOpener
participant SS as SessionStore
participant TH as TokenHasher
participant K as keys.js
participant EL as Election
participant SN as SessionNode
participant SC as SessionConnector
participant NM as NetworkManager
participant PS as Serveur PeerJS

Org->>SO: open(sessionId)
SO->>SS: get(sessionId)
SS-->>SO: session (statut brouillon)
SO->>TH: generateSalt() puis buildVoters(jetons)
Note over TH: tokenHash = SHA-256(sel + ":" + jeton)
TH-->>SO: voters [tokenHash, poids]
SO->>K: generateKeyPair()
K-->>SO: clé publique + clé privée
SO->>EL: fromDraft(brouillon, sessionId, clé publique, sel, voters)
EL-->>SO: Election (immuable)
Note over SO: la clé privée reste locale, jamais dans Election
SO->>SN: host(sessionId, election)
SN->>SC: host(sessionId)
SC->>NM: init(sessionId)
NM->>PS: ouvre le peer avec l'id = sessionId
alt id disponible
    PS-->>NM: open
    NM-->>SC: sessionId
    SC-->>SN: hôte prêt
    SN->>SN: startMesh(), startSync(), ElectionInfoSync.start()
    SN-->>SO: session démarrée
    SO->>SS: setStatus(sessionId, "ouverte")
    SO-->>Org: session ouverte
else id déjà pris ou timeout 10 s
    PS-->>NM: erreur
    NM-->>SC: erreur
    SC-->>SO: SESSION_ID_TAKEN / TIMEOUT / NETWORK_ERROR
    SO-->>Org: message d'erreur + bouton Réessayer
end
```

### 7.3 L'électeur rejoint la session

```mermaid
sequenceDiagram
autonumber
actor E as Électeur
participant JP as JoinPage
participant WR as WaitingRoomPage
participant SN as SessionNode
participant SC as SessionConnector
participant H as Hôte (SessionNode)
participant PM as PeerMesh
participant EI as ElectionInfoSync
participant LS as LedgerSync
participant TH as TokenHasher

E->>JP: saisit Session ID et jeton
JP->>JP: valide le format (8 caractères A-Z, 0-9)
JP->>WR: redirige vers la salle d'attente

rect rgb(235, 240, 255)
Note over WR,H: Étape 1 : connexion à l'hôte
WR->>SN: join(sessionId)
SN->>SC: join(sessionId)
SC->>H: connexion PeerJS vers l'id sessionId
alt hôte joignable
    H-->>SC: connexion ouverte
    SC-->>SN: hostId
else introuvable ou timeout 10 s
    SC-->>WR: SESSION_NOT_FOUND / TIMEOUT
    WR-->>E: erreur + Réessayer
end
end

rect rgb(235, 250, 245)
Note over WR,H: Étape 2 : maillage avec les pairs
SN->>PM: startMesh(hostId)
PM->>H: JOIN (sessionId, role = voter)
H-->>PM: PEER_LIST (pairs déjà présents)
loop pour chaque pair de la liste
    PM->>PM: connectTo(pair), 2 tentatives de 10 s
end
PM-->>WR: mesh-ready (pairs connectés, échecs)
end

rect rgb(255, 245, 235)
Note over WR,H: Étape 3 : scrutin puis registre
SN->>EI: request(hostId)
EI->>H: ELECTION_REQUEST
H-->>EI: ELECTION_INFO par lots de 200 électeurs
EI-->>SN: Election reconstruite (Election.fromParts)
SN->>LS: requestSync(hostId)
LS->>H: LEDGER_REQUEST (fromIndex = longueur locale)
H-->>LS: LEDGER_SYNC par lots de 20 blocs (isLast sur le dernier)
LS->>LS: Ledger.appendBlock() pour chaque bloc
LS-->>WR: synced
end

WR->>TH: hashToken(jeton, election.salt)
TH-->>WR: tokenHash
WR->>WR: election.isAuthorized(tokenHash) ?
alt jeton autorisé et pas encore dans le registre
    WR-->>E: Prêt à voter
else jeton inconnu
    WR-->>E: INVALID_TOKEN
else ledger.hasToken(tokenHash)
    WR-->>E: DUPLICATE_TOKEN (déjà voté)
end
```

Points clés : le jeton ne circule jamais sur le réseau (seul `tokenHash` est comparé, localement). Le scrutin est demandé **avant** le registre car `BlockValidator` utilise `election.isAuthorized`. `ELECTION_REQUEST` et `ELECTION_INFO` sont à ajouter à `router.js`.

### 7.4 Un électeur vote (à développer)

```mermaid
sequenceDiagram
autonumber
actor E as Électeur
participant VP as VotePage
participant EL as Election
participant B as ballot.js
participant RH as receiptHash.js
participant L as Ledger
participant BV as BlockValidator
participant R as MessageRouter
participant P as Pairs
participant RS as ReceiptScreen

E->>VP: choisit son ou ses candidats
VP->>EL: checkSelection(sélection)
EL-->>VP: null (valide) ou motif d'erreur
VP->>B: encryptBallot(clé publique, sélection)
Note over B: nonce de 16 octets + RSA-OAEP, résultat en base64
B-->>VP: encryptedBallot
VP->>L: getLength() et getLastHash()
L-->>VP: index et prevHash
VP->>RH: receiptHash(contenu du bloc)
RH-->>VP: receiptHash (24 caractères)
VP->>L: appendBlock(bloc)
L->>BV: validate(bloc, ledger)
BV-->>L: ok
L-->>VP: bloc ajouté
VP->>R: broadcast(BALLOT_BLOCK)
R->>P: BALLOT_BLOCK
loop chaque pair
    P->>P: validate puis appendBlock puis rediffuse une seule fois
end
alt un pair détecte un double vote
    P-->>R: REJECT (DUPLICATE_TOKEN)
end
VP->>RS: show(receiptHash)
RS-->>E: reçu affiché, copiable, téléchargeable
```

### 7.5 Clôture et dépouillement (à développer)

```mermaid
sequenceDiagram
autonumber
actor Org as Organisateur
participant EC as ElectionCloser
participant L as Ledger
participant R as MessageRouter
participant N as Tous les nœuds
participant CL as ClosureListener
participant B as ballot.js
participant TE as TallyEngine
participant RD as ResultDashboard

Org->>EC: clôture manuelle (ou date de fin atteinte)
EC->>L: close(finalLength)
EC->>R: broadcast(CLOSE_ELECTION, closedAt, finalLength)
R->>N: CLOSE_ELECTION
N->>N: Ledger.close(finalLength), refuse tout nouveau bloc
opt un nœud a moins de blocs que finalLength
    N->>N: LEDGER_REQUEST puis LEDGER_SYNC jusqu'à finalLength
end
EC->>R: broadcast(KEY_REVEAL, clé privée)
R->>N: KEY_REVEAL
N->>CL: onKeyReveal(clé privée)
CL->>L: isComplete() ?
loop pour chaque bloc
    CL->>B: decryptBallot(clé privée, encryptedBallot)
    B-->>CL: sélection en clair
end
CL->>TE: tally(sélections, poids des électeurs)
TE-->>RD: totaux, pourcentages, abstentions
RD-->>N: graphiques affichés
N->>R: broadcast(RESULT_HASH)
Note over N: tous les nœuds comparent leur résultat
```

### 7.6 Reconnexion après une coupure

```mermaid
sequenceDiagram
autonumber
participant PM as PeerMesh
participant PR as PeerReconnector
participant NM as NetworkManager
participant LS as LedgerSync
participant V as Pair voisin

loop toutes les 5 s
    PM->>V: PING
end
Note over PM,V: plus aucun message du voisin pendant 15 s
PM->>PM: peer-left
PM-->>PR: peer-left
loop 3 tentatives (attente 2 s, puis 5 s, puis 10 s)
    PR->>NM: connectTo(peerId)
    NM->>V: ouverture de connexion
    alt connexion rétablie
        V-->>PR: connexion ouverte
        PR-->>LS: reconnected
        LS->>V: LEDGER_REQUEST (fromIndex = longueur locale)
        V-->>LS: LEDGER_SYNC (blocs manquants)
    else échec
        NM-->>PR: erreur ou délai dépassé
    end
end
PR-->>PM: reconnect-failed après 3 échecs
```

### Quels diagrammes présenter à l'oral

| Priorité | Diagramme | Pourquoi |
|---|---|---|
| 1 | 7.3 Rejoindre | P2P, synchronisation et sécurité du jeton |
| 2 | 7.4 Voter | Chiffrement, chaîne de blocs, diffusion |
| 3 | 7.2 Lancer la session | Montre comment `SessionNode` assemble tout |
| 4 | 7.1, 7.5, 7.6 | Compléments ou questions |

---

## 8. Plan de refactoring progressif

Chaque étape se termine par un contrôle : imports, chemins, événements DOM, PeerJS, absence de régression.

| Étape | Contenu | Test |
|---|---|---|
| **0. Préparation** | Arrêter la liste des doublons et anciennes versions à écarter, fixer les chemins (dossier réseau, `I8n`). Aucun changement de comportement. | Le projet démarre comme avant. |
| **1. Shared** | `SafeStorage`, `ThemeManager`, `Translator`, `Toaster`, `NetworkIndicator`, point d'entrée et chargement dynamique des contrôleurs. | Thème, langue et pastille réseau sur chaque page. |
| **2. Réseau** | `SessionConnector` et `SessionNode`. Les exports historiques (`network`, `hostSession`, `joinSession`, `startMesh`, `startSync`…) restent disponibles sous forme de fines enveloppes pour `src/test/*.html`. | `demo_network1.html` avec 3 onglets (hôte, 2 électeurs : JOIN, PEER_LIST, sync). |
| **3. Ledger et scrutin** | Changements minimes sur l'existant : ajout de `ELECTION_REQUEST` / `ELECTION_INFO` au routeur, alignement des raisons `REJECT`, `TokenHasher`, `receiptHash` en module ES (en gardant `window.receiptHash` pour `signature.js`). | Échange scrutin + registre entre deux nœuds. |
| **4. Organisateur** | `BallotForm`, puis `RegistryPage`, puis `SessionsPage` et `SessionOpener`. | Création d'un scrutin, import `.txt/.csv`, rechargement de la page. |
| **5. Électeur** | `JoinPage`, `WaitingRoomPage`, `ReceiptScreen`. | Parcours complet de connexion. |
| **6. Nettoyage** | Suppression des doublons validés, vérification de `vite build`. | Build sans erreur. |

Environ 30 classes, dont 11 existent déjà. Si c'est trop pour la soutenance : fusionner `BallotValidator` dans `BallotDraft`, `VoterRegistry` dans `RegistryPage`, et `Toaster` avec `NetworkIndicator` dans une classe `UiFeedback`.

---

## 9. Décisions à valider avant de commencer

1. **Dossier réseau** : garder `NetworkManager/` (recommandé) ou renommer en `network/` ?
2. **Chargement des pages** : `import()` dynamique depuis `theme_lang.js` (recommandé, HTML intact) ?
3. **Doublons** : peut-on écarter les doublons et anciennes versions listés en section 1 ?
4. **Périmètre** : se limiter au code existant ; clôture, dépouillement, `LedgerRepository` et page de vote seront écrits après le refactoring ?
5. **Vote pondéré** : confirmer le poids **par électeur** (modèle de `Election`) ?
6. **Normalisation du jeton** : `trim` seulement, ou `trim` plus majuscules ? Une seule règle sera appliquée des deux côtés.
7. **JSON résultat** de la page de création (`#resultSection`, absent du HTML refactoré) : abandonné ?

Après validation, le travail démarre par l'étape 0.

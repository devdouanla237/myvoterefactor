# P2P-VoteEngine : arborescence du projet


p2p-voteengine/
├── index.html                      page d'accueil : organisateur ou électeur
├── README.md
├── docs/
│   ├── CONTRACTS_messages.md
│   ├── DIAGRAMME_CLASSES_CONCEPTION.md
│   └── Brief_Figma.pdf
│
├── pages/
│   ├── organizer/
│   │   ├── admin.html              création du scrutin
│   │   ├── registre.html           import des jetons
│   │   ├── mes-sessions.html
│   │   └── lancement.html          ouverture, clôture, export
│   ├── voter/
│   │   ├── join.html
│   │   ├── salle-attente.html
│   │   ├── selection.html          ?
│   │   └── vote.html
│   └── results/
│       └── resultats.html          nouveau : graphiques et PV
│
├── css/
│   ├── variables.css               thèmes clair et sombre
│   ├── base.css                    nouveau : reset, mise en page commune
│   └── components.css              nouveau : boutons, modales, toasts
│
├── lib/
│   └── peerjs.min.js               copie locale de PeerJS (optionnel)
│
└── js/
    ├── config.js
    ├── shared/
    │   ├── theme_lang.js
    │   ├── translate.js
    │   ├── ui.js
    │   ├── state.js                ?
    │   ├── validation.js           ?
    │   ├── EventEmitter.js         nouveau
    │   ├── SafeStorage.js          nouveau
    │   └── ConfirmModal.js         nouveau
    │
    ├── network/                    tout ce qui touche PeerJS
    │   ├── network.js
    │   ├── host.js
    │   ├── join.js
    │   ├── router.js
    │   ├── mesh.js
    │   ├── reconnect.js
    │   ├── sync.js
    │   └── BlockGossip.js          nouveau (6)
    │
    ├── crypto/
    │   ├── keys.js
    │   ├── ballot.js
    │   ├── receiptHash.js
    │   └── signature.js            ?
    │
    ├── ledger/                     partagé par les deux rôles
    │   ├── Block.js                nouveau (1)
    │   ├── Ledger.js               nouveau (2)
    │   ├── BlockValidator.js       nouveau (2)
    │   └── LedgerRepository.js     nouveau : IndexedDB
    │
    ├── election/                   partagé par les deux rôles
    │   ├── Election.js             nouveau (3)
    │   └── ElectionInfoSync.js     nouveau (4)
    │
    ├── organizer/
    │   ├── create-election.js
    │   ├── createForm.js
    │   ├── choices.js
    │   ├── draft.js
    │   ├── registre.js
    │   ├── registreParse.js
    │   ├── registreVault.js
    │   ├── sessionStore.js
    │   ├── mes-sessions.js
    │   ├── openSession.js
    │   ├── ElectionCloser.js       nouveau (8)
    │   ├── KeyVault.js             nouveau (8)
    │   └── AuditExporter.js        nouveau (11)
    │
    ├── voter/
    │   ├── join-session.js         et joinSession.js : à fusionner ?
    │   ├── waiting-room.js         et salle-attente.js : à fusionner ?
    │   ├── selection.js            ?
    │   ├── voter.js                ?  probablement VoterNode
    │   ├── receiptScreen.js
    │   ├── EligibilityService.js   nouveau (5)
    │   ├── VoteService.js          nouveau (5)
    │   └── VotePage.js             nouveau (7)
    │
    └── results/
        ├── ClosureListener.js      nouveau (8)
        ├── TallyEngine.js          nouveau (9)
        ├── ElectionResult.js       nouveau (9)
        └── ResultDashboard.js      nouveau (10)
```

## Règle pour placer une classe

| La classe… | Dossier |
|---|---|
| est utilisée par l'organisateur et l'électeur | dossier neutre : `ledger/`, `election/`, `results/` |
| est propre à un rôle | `organizer/` ou `voter/` |
| parle à PeerJS ou diffuse des messages | `network/` |
| touche au HTML | à côté de son rôle (`VotePage` dans `voter/`) |

## Ordre d'implémentation conseillé

| # | Classe | Rôle |
|---|---|---|
| 1 | `Block` | Format du bloc et calcul de son hash |
| 2 | `Ledger` + `BlockValidator` | Remplacent `createMockLedger` de `sync.js` ; chaîne `prevHash` et refus du double vote |
| 3 | `Election` | Titre, choix, clé publique, sel, jetons autorisés |
| 4 | `ElectionInfoSync` | Transmet les infos du scrutin à l'électeur ; ajouter le message `ELECTION_INFO` à `CONTRACTS_messages.md` |
| 5 | `EligibilityService` + `VoteService` | Vérifier le jeton, chiffrer, construire le bloc |
| 6 | `BlockGossip` | Diffuse et valide les blocs, renvoie `REJECT` en cas de double vote |
| 7 | `VotePage` | Écran de vote, utilise `ReceiptScreen` |
| 8 | `ElectionCloser` + `ClosureListener` + `KeyVault` | Clôture et révélation de la clé privée |
| 9 | `TallyEngine` + `ElectionResult` | Totaux, pourcentages, abstentions |
| 10 | `ResultDashboard` | Graphiques en secteurs et en barres |
| 11 | `AuditExporter` | Export JSON et HTML imprimable |

## Points à régler

1. **Doublons.** `host.js`, `join.js`, `mesh.js`, `network.js`, `router.js` et `theme_lang.js` existent en plusieurs versions. Garder la plus récente (04/12) et supprimer les autres.
2. **Fichiers proches.** Comparer `join-session.js` / `joinSession.js` et `waiting-room.js` / `salle-attente.js`, puis n'en garder qu'un de chaque.
3. **Chemins relatifs.** Une page dans `pages/voter/` charge ses scripts avec `../../js/...` et son CSS avec `../../css/...`.
4. **Migration progressive.** Déplacer un dossier à la fois et tester dans le navigateur : les `import` entre fichiers se cassent si deux fichiers liés ne sont plus dans le même dossier.
5. **Version simplifiée.** On peut garder les pages HTML à la racine et ne réorganiser que `js/`, ce qui évite de changer les chemins des pages.
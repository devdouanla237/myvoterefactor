## Module Network

### 1. Présentation

Le module `Network.js` constitue le point central de gestion des connexions réseau et des sessions dans l'application P2P-VoteEngine.

Il sert d'intermédiaire entre la classe `NetworkManager`, chargée de gérer les communications P2P avec PeerJS, et la classe `SessionConnector`, responsable de la création et de la participation aux sessions de vote.

Son objectif est de centraliser les instances et de simplifier leur utilisation dans les différentes parties de l'application.

### 2. Fonctionnement

Le module repose sur deux classes principales :

- **NetworkManager :** gère l'initialisation de PeerJS, les connexions entre participants, l'envoi et la réception des messages ainsi que les événements réseau.
- **SessionConnector :** gère les opérations liées aux sessions, notamment leur création et leur intégration.

Une instance unique de `NetworkManager` est créée et transmise à `SessionConnector`. Cette approche permet aux deux classes de partager le même gestionnaire réseau sans créer plusieurs instances indépendantes.

### 3. Variables et instances

| Élément | Description |
|---|---|
| `network` | Instance partagée de `NetworkManager`, utilisée pour les communications réseau. |
| `connector` | Instance de `SessionConnector`, qui utilise `network` pour gérer les sessions. |
| `isHost` | Variable indiquant si le participant actuel possède le rôle d'organisateur. |

### 4. Fonctions exportées

#### `hostSession(sessionId)`

Permet de créer une nouvelle session de vote.

**Paramètre :**
- `sessionId` : identifiant attribué à la session.

**Fonctionnement :**
1. Transmet l'identifiant à `SessionConnector`.
2. Attend la création de la session.
3. Récupère le statut du participant (`isHost`).
4. Retourne l'identifiant obtenu.

**Valeur retournée :** une Promise contenant l'identifiant de la session créée.
Le MessageRouter est un composant chargé de centraliser la gestion des messages échangés entre les participants du réseau P2P. Il assure leur création, leur validation, leur distribution et leur transmission aux gestionnaires appropriés, tout en empêchant le traitement multiple d'un même message.
### 5. Avantages de cette organisation

- Centralisation de la gestion du réseau et des sessions.
- Réutilisation d'une seule instance de `NetworkManager`.
- Séparation des responsabilités entre les classes.
- Réduction des dépendances directes entre les pages de l'application.
- Simplification de l'utilisation des fonctionnalités réseau dans les autres modules.

### 6. Exemple d'utilisation

```javascript
import { network, hostSession, isHost } from "./Network.js";

// Écouter les événements réseau
network.on("open", peerId => {
    console.log("Identifiant PeerJS :", peerId);
});

// Créer une session
const sessionId = await hostSession("VOTE2026");

console.log("Session créée :", sessionId);
```

**Remarque :** `isHost` est une variable exportée en lecture seule depuis les autres modules. Elle est actualisée par `Network.js` après la création d'une session.

### Module LedgerSync — Synchronisation du registre

Le module `sync.js` est chargé d'assurer la synchronisation du registre des votes (Ledger) entre les participants d'une session P2P.

Lorsqu'un nouveau participant rejoint une session ou lorsqu'un participant possède un registre incomplet, ce module lui permet de récupérer les blocs manquants auprès d'un autre participant disposant d'un registre plus complet.

Ses principales responsabilités sont :

- Demander les blocs manquants à un participant.
- Transmettre les blocs du registre par lots de 20 maximum.
- Réceptionner et ajouter les blocs au registre local dans le bon ordre.
- Détecter les erreurs et les délais d'attente dépassés.
- Déclencher automatiquement une synchronisation lorsqu'un nouveau participant rejoint le maillage.
- Signaler la progression et le résultat de la synchronisation.

Le module s'appuie sur `router.js` pour les échanges de messages et sur `mesh.js` pour identifier les participants disponibles. Il utilise l'interface du registre fournie par le module M3.

**Objectif :** permettre aux participants de disposer d'un historique de vote cohérent et à jour, même lorsqu'ils rejoignent la session après le début des opérations.
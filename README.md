# MCManager

**Gestionnaire de serveurs Minecraft** — rapide, tout-en-un, avec interface web.
Réécriture complète en Rust (backend Axum) de l'ancienne version Python/Tkinter.

> Auteur : **yolezz** · Licence : **MIT** · Version : **1.0.7**

---

## ✨ Fonctionnalités

- **Multi-serveurs** : Vanilla, Paper, Purpur, Spigot, Fabric, Forge, NeoForge — toutes versions disponibles récupérées en direct depuis les APIs officielles (Mojang, PaperMC, Purpur, Fabric, Forge, NeoForge), pas de liste figée.
- **Création en un clic** : choisissez un type de serveur + une version, MCManager télécharge le bon jar (ou lance l'installeur Forge/NeoForge), crée `eula.txt`, `server.properties`, etc. Pensé pour un débutant complet.
- **Console web en temps réel** (WebSocket) avec envoi de commandes.
- **Marketplace intégré (Modrinth)** : recherche de mods/plugins filtrée automatiquement par loader + version, installation en un clic, détection des mises à jour disponibles.
- **Préréglages "par défaut"** : anti-cheat (GrimAC), EssentialsX, LuckPerms, ViaVersion, WorldEdit/FastAsyncWorldEdit, Chunky, Lithium — un clic pour poser les bases d'un serveur.
- **WorldEdit / FastAsyncWorldEdit** : dépôt de fichiers `.schem` / `.schematic` directement depuis l'interface web.
- **Gestion des mods/plugins installés** : activer / désactiver / supprimer.
- **Éditeur de fichiers** intégré (server.properties, configs de plugins/mods…) avec navigateur de fichiers sécurisé (anti path-traversal).
- **Sauvegardes** : création/restauration/suppression en `.zip`, sauvegarde automatique programmable par serveur.
- **Statistiques par serveur** : CPU, RAM, joueurs en ligne (via ping du protocole Minecraft, sans plugin) — et un historique persistant (démarrages, temps de fonctionnement total, crashs) dans l'onglet Statistiques.
- **Console multi-ligne avec couleurs** : zone de saisie redimensionnable pour exécuter plusieurs commandes d'affilée, rendu des codes couleur ANSI/Minecraft, police et taille personnalisables.
- **Liste blanche** et **propriétés serveur** : onglets dédiés, pas besoin d'éditer les fichiers à la main.
- **Import/export de fichiers** en `.zip` (un dossier ou tout le serveur) depuis l'onglet Fichiers.
- **Notifications ntfy** (crash, sauvegarde, redémarrage programmé, arrêt automatique, connexion/déconnexion joueur) — pas de bot à configurer, juste un topic [ntfy.sh](https://ntfy.sh).
- **Assistant IA** intégré (Anthropic, OpenAI, Gemini, Ollama local, OmniRoute) avec chatbox de suggestions contextuelles.
- **playit.gg intégré** : téléchargement de l'agent, démarrage/arrêt, mini-tutoriel intégré pour exposer un serveur sur Internet sans configurer son routeur — ou utilisez directement une installation locale de `playit` déjà présente sur la machine.
- **Auto-mise à jour** : vérifie les tags GitHub au démarrage, propose et applique la mise à jour du binaire lui-même (comportement adapté selon `.deb`/Nix/portable — voir ci-dessous).
- **Redémarrage automatique en cas de crash**, redémarrage programmé, et arrêt automatique si le serveur reste vide — tous configurables et modifiables à tout moment, même après la création du serveur.
- **Serveur dynamique** (économie d'énergie) : une fois arrêté par inactivité, MCManager peut mettre le port en veille (Java, et Bedrock/Geyser en expérimental) et ne redémarrer le serveur qu'à la prochaine tentative de connexion réelle.
- **Diagnostic de crash automatique** : isole le mod/plugin fautif (ou une combinaison problématique) en testant les configurations une par une.
- **Import de serveurs existants** : pointez MCManager vers un dossier de serveur déjà présent sur la machine.
- **Deux binaires** : `mcmanager` (application de bureau, interface web locale sans connexion) et **`mcmanager-server`** (mode serveur : même interface web, connexion multi-utilisateurs, accessible à distance, déployable via Docker ou service systemd — voir [docs/SERVER.md](docs/SERVER.md)).
- **Serveurs distants intégrés** : jumelez une autre machine MCManager (VPS, serveur maison, Raspberry Pi) et **ses serveurs apparaissent dans votre tableau de bord comme les vôtres**, avec une étiquette « distant » — console en direct, fichiers, mods/plugins, schematics, sauvegardes, démarrage/arrêt, création directe là-bas. Chiffrement RSA + AES-256-GCM, requêtes signées et non rejouables, plusieurs machines et sessions simultanées.
- **Interface personnalisable** : 6 thèmes, couleur d'accent libre, densité, polices, fond animé en points (ou planisphère) qui réagit à la souris, carte du monde animée pour les domaines et machines distantes — tout est embarqué, rien n'est chargé depuis Internet.
- **Boutique Modrinth + CurseForge (1.2.0)** : deux sources, clé d'API CurseForge gratuite à enregistrer une fois ; **Forge / NeoForge** lancés via `run.sh` / `run.bat`
- **Éditeur de MOTD, icône du serveur, explorateur complet (1.2.0)** : couleurs / dégradés / caractères spéciaux, import de l'icône, déplacer / renommer / copier / supprimer, fichiers plus gros, images ; configuration d'interface enregistrée sur le serveur
- **Bot Discord** : une catégorie par serveur Minecraft (statut, **console en direct** avec envoi de commandes par rôle, **chat Minecraft ⇄ Discord**), détection automatique des rôles, commandes `/mc`, français/anglais — [docs/DISCORD.md](docs/DISCORD.md) · [English](docs/DISCORD.en.md).
- **Droits par serveur et audit** (mode serveur) : chaque compte a un niveau par serveur (lecture seule → commandes → démarrer/arrêter → gestion complète), refus par défaut, journal de qui a fait quoi — [docs/SERVER.md](docs/SERVER.md).
- **Assistant avec outils** : réponses en direct, état du serveur, console, mods, web et — après votre accord — modifications du serveur, pour les cinq fournisseurs (Anthropic, OpenAI, Gemini, Ollama, OmniRoute) — [docs/ASSISTANT.md](docs/ASSISTANT.md).
- **Domaines personnalisés** : DNS (SRV), nginx et Caddy générés pour vos serveurs et l'interface web — [docs/DOMAINS.md](docs/DOMAINS.md).
- **Service permanent et Docker** : `systemctl enable --now mcmanager-server` (utilisateur dédié, redémarrage automatique) ou `docker compose up -d`. Le contrôle à distance ne s'éteint plus à la fermeture d'un terminal.
- **Ouverture automatique du navigateur** au lancement (désactivable via `MCMANAGER_NO_BROWSER=1`, utilisé automatiquement par les services systemd/Nix).
- **Plateformes** : Linux x86_64 **et ARM64** (Raspberry Pi 4/5 : `.deb`, `.rpm`, archive portable, Docker multi-arch), **macOS** Intel (`.dmg`, macOS 11+, Apple Silicon via Rosetta 2 ; voir [docs/MACOS.md](docs/MACOS.md)) et Windows x86_64 **et ARM64** (installateur `.exe` / zip portable). Les binaires Linux sont compilés sur Ubuntu 22.04 (glibc 2.35 : Debian 12, Raspberry Pi OS Bookworm, RHEL 9 et plus récents). Le workflow GitHub compile tout, `./build.sh` fait de même en local.
- **Double authentification (TOTP)**, **alertes** sur le tableau de bord (disque, sauvegardes, EULA, bot Discord) et **menu mobile** pour le téléphone.
- **Bot Discord** : statut et activité modifiables à chaud, lien d'invitation, commande `/mc rejoindre` (voir [docs/DISCORD.md](docs/DISCORD.md)). Depuis la 1.1.3, **Discord est une entrée du menu** (groupe « Serveur actif »).
- **Minecraft Bedrock (1.1.3)** : serveur officiel (x86_64), Preview, **PocketMine-MP** et **Nukkit** (ARM compris) ; packs, add-ons et mondes `.mcworld`, liste d'autorisation, sauvegarde à chaud, ping UDP ([docs/BEDROCK.md](docs/BEDROCK.md)).
- **Serveurs toujours allumés (1.1.3)** : ils repartent seuls avec MCManager, y compris après une mise à jour ; `mcmanager-server --install-service` crée le service de démarrage (systemd utilisateur, launchd, tâche planifiée).
- **Plusieurs machines (1.1.3)** : transferts reprenables et vérifiés (SHA-256), copie / déplacement d'un serveur, miroir automatique des sauvegardes, mise à jour d'une machine distante, **modèles de serveur** ([docs/TRANSFERS.md](docs/TRANSFERS.md)).
- **HTTPS natif et migration automatique (1.1.3)** : certificat PEM ou auto-signé sans reverse proxy ; anciennes données migrées avec copie de sécurité ([docs/MIGRATION.md](docs/MIGRATION.md)).
- **Java détecté automatiquement** : bouton « Détecter » dans les réglages (JAVA_HOME, Homebrew, `/usr/lib/jvm`, `Program Files`...), avec la version requise par votre version de Minecraft.

### Mise à jour automatique selon le type d'installation
| Installation | Comportement |
|---|---|
| Portable (zip/tar.gz) | Mise à jour en un clic depuis l'UI |
| `.deb` | Désactivée volontairement (ne casse pas dpkg/apt) — l'appli indique comment mettre à jour via un nouveau `.deb` |


---

## 🚀 Démarrage rapide

```bash
# Lancer directement le binaire compilé
./mcmanager
# Interface web disponible sur http://127.0.0.1:7777
```

Variables d'environnement utiles :

| Variable              | Défaut          | Description                                   |
|-----------------------|-----------------|------------------------------------------------|
| `MCMANAGER_HOST`      | `127.0.0.1`     | Adresse d'écoute du serveur web                |
| `MCMANAGER_PORT`      | `7777`          | Port de l'interface web                        |
| `MCMANAGER_DATA_DIR`  | dossier système | Où sont stockés serveurs, backups, config      |
| `MCMANAGER_WEB_DIR`   | auto-détecté    | Dossier contenant `index.html`/`app.js`/`style.css` |

## 🖥 Installation

### Une ligne (Linux x86_64 et ARM64, macOS)
```bash
curl -fsSL https://mcmanager.pages.dev/install.sh | bash
```
Le script détecte le système et le processeur : `.deb` (Debian/Ubuntu), `.rpm` (Fedora, RHEL, openSUSE) ou archive portable. Windows : `iex (irm mcmanager.pages.dev/install.ps1)`.

### Linux (Debian/Ubuntu, Raspberry Pi OS)
```bash
sudo dpkg -i mcmanager_<version>_amd64.deb      # ou ..._arm64.deb sur Raspberry Pi / VPS ARM
mcmanager
```
Ou via le script universel livré dans les releases : `./install-linux.sh`.

### Docker (serveur)
```bash
docker compose up -d      # interface web sur http://<machine>:7777 ; mot de passe admin dans `docker logs mcmanager`
```
Voir [docs/SERVER.md](docs/SERVER.md) (volumes, ports Minecraft, comptes, HTTPS).

### Fedora / RHEL / Rocky / AlmaLinux / openSUSE (.rpm)
```bash
sudo dnf install ./mcmanager-*.x86_64.rpm      # ou ...aarch64.rpm sur ARM (Raspberry Pi, VPS ARM)
sudo systemctl enable --now mcmanager-server   # mode serveur (facultatif)
sudo firewall-cmd --permanent --add-port=7777/tcp && sudo firewall-cmd --reload   # accès depuis une autre machine
```

### Mode serveur (VPS, Raspberry Pi)
```bash
sudo dpkg -i mcmanager_*.deb
sudo systemctl enable --now mcmanager-server
```

### macOS (Intel, ou Apple Silicon via Rosetta 2 ; macOS 11+)
Ouvrez `mcmanager-<version>-macos-x86_64.dmg`, glissez **MCManager** dans *Applications*.
L'application n'est pas notarisée : au premier lancement, clic droit → **Ouvrir**. Détails (Java, launchd, limites) : [docs/MACOS.md](docs/MACOS.md).

### Windows
Lancez `mcmanager-<version>-windows-x86_64-setup.exe` (ou `-arm64-setup.exe` sur Windows ARM), ou décompressez le zip
portable correspondant et lancez `mcmanager.exe`.

---

## 🏗 Compiler soi-même

```bash
cargo build --release
./build.sh          # génère tous les paquets dans ./dist
./build.sh linux     # uniquement Linux (.deb + .rpm + tar.gz)
./build.sh macos     # sur un Mac : MCManager.app + .dmg + tar.gz (architecture du Mac, y compris arm64 natif)
./build.sh windows   # cross-compilation Windows (nécessite mingw-w64)
./build.sh installer # scripts d'installation / Inno Setup
```

Voir [docs/BUILD.md](docs/BUILD.md) pour le détail des prérequis par plateforme.

---

## 📚 Documentation

- [docs/BUILD.md](docs/BUILD.md) — compiler et empaqueter pour chaque plateforme
- [docs/API.md](docs/API.md) — toutes les routes de l'API REST/WebSocket
- [docs/CLI.md](docs/CLI.md) — gérer MCManager en ligne de commande (serveurs distants)
- [docs/SERVER.md](docs/SERVER.md) — `mcmanager-server` : mode serveur, Docker, multi-utilisateurs, serveurs distants
- [docs/MACOS.md](docs/MACOS.md) — installer et utiliser MCManager sur macOS
- [docs/ASSISTANT.md](docs/ASSISTANT.md) — assistant : outils, modes, sécurité
- [docs/SECURITY.md](docs/SECURITY.md) — comptes, double authentification (TOTP), HTTPS, transferts, mise à jour, imports
- [docs/DISCORD.md](docs/DISCORD.md) · [docs/DOMAINS.md](docs/DOMAINS.md) — bot Discord, domaines et reverse proxy
- [docs/PLAYIT.md](docs/PLAYIT.md) — tutoriel détaillé playit.gg (Java et Bedrock)
- [docs/BEDROCK.md](docs/BEDROCK.md) — serveurs Minecraft Bedrock
- [docs/TRANSFERS.md](docs/TRANSFERS.md) — transferts entre machines, miroir de sauvegardes, modèles
- [docs/MIGRATION.md](docs/MIGRATION.md) — migration des données d'une version antérieure
- L'onglet **Docs & tutos** de l'application contient aussi un guide intégré.

## 🧩 Architecture (pour contribuer)

```
src/
  lib.rs         racine de la bibliotheque partagee (tous les modules ci-dessous)
  main.rs        binaire "mcmanager" : point d'entrée web, routing HTTP, tâches de fond
  bin/server.rs binaire "mcmanager-server" : daemon web + shell CLI (voir docs/SERVER.md)
  api.rs         toutes les routes REST
  ws.rs          WebSocket console + logs playit.gg
  state.rs       état applicatif partagé + persistance JSON + verrou d'instance
  models.rs      structures de données
  downloader.rs  téléchargement/installation des jars serveur
  modrinth.rs    client API Modrinth (marketplace)
  process.rs     cycle de vie des process serveur Java
  backup.rs      sauvegardes zip
  files.rs       navigateur/éditeur de fichiers, gestion mods/plugins
  playit.rs      intégration playit.gg
  bedrock.rs     serveurs Bedrock : journal, ping RakNet (UDP), réglages, allowlist, sauvegarde à chaud
  bedrock_dl.rs  téléchargement et installation des serveurs Bedrock (Mojang, PocketMine, PHP, Nukkit)
  bedrock_packs.rs  packs, add-ons (.mcpack, .mcaddon) et mondes (.mcworld)
  resume.rs      reprise des serveurs après arrêt ou mise à jour (manifeste, arrêt propre, redémarrage)
  transfer.rs    transferts reprenables entre machines, miroir de sauvegardes
  templates.rs   modèles de serveur
  tls.rs         HTTPS natif (certificat PEM ou auto-signé, redirection HTTP)
  service.rs     --install-service : systemd utilisateur, launchd, tâche planifiée
  migrate.rs     migration des données (schema.json, copie de sécurité, serveurs rejetés)
  presets.rs     préréglages "un clic" (dont le trousseau performance)
  debug.rs       diagnostic automatique de crash (test des addons un par un)
  stats.rs       CPU/RAM + ping Minecraft (joueurs en ligne)
  updater.rs     auto-mise à jour via GitHub releases (archive portable : exécutables + web/)
  java.rs        détection des installations Java (Linux, macOS, Windows)
  ai.rs          configuration chiffrée de l'assistant, liste des modèles, recherche web
  ai_agent.rs    boucle d'agent (streaming, 8 tours, confirmations) pour les 5 fournisseurs
  ai_stream.rs   décodage des flux SSE/NDJSON et format des messages par fournisseur
  ai_tools.rs    outils de l'assistant (lecture/écriture), approbations, audit
  ai_fetch.rs    web_fetch durci contre le SSRF
  perm.rs        niveaux de droits par serveur (mode serveur)
  totp.rs        mots de passe à usage unique (TOTP, RFC 6238) pour la double authentification
  alerts.rs      alertes du tableau de bord (règles pures + instantané)
  audit.rs       journal d'audit
  discord.rs, discord_bridge.rs   bot Discord (salons, console, pont de chat)
  network.rs     domaines, DNS, nginx, Caddy
  remote.rs      protocole machine à machine (jumelage, tunnel chiffré)
  ntfy.rs, sleeper.rs, secrets.rs, history.rs, cli.rs   notifications, mise en veille, chiffrement des secrets, historique, CLI
  hub.rs         serveurs d'autres machines fusionnés dans le tableau de bord (relais, console distante)
  auth.rs        connexion multi-utilisateurs (mode serveur)
  web.rs         assemblage HTTP partagé par les deux binaires
web/             interface web statique (HTML/CSS/JS, aucune étape de build)
packaging/       fichiers .deb/.rpm (dont les services systemd) ; scripts/make-macos-app.sh (MCManager.app, .dmg) ; Windows (Inno Setup, généré par build.sh)
```

`mcmanager` (bureau) et `mcmanager-server` (mode serveur, voir
[docs/SERVER.md](docs/SERVER.md)) sont deux binaires distincts qui
partagent tout leur code via la bibliothèque `src/lib.rs` — aucune logique
métier n'est dupliquée entre les deux.

Le code est volontairement modulaire pour être facilement étendu : chaque
fonctionnalité (marketplace, presets, playit...) vit dans son propre module et
peut être enrichie sans toucher au reste. Idées pour la suite : RCON natif,
tableaux de bord multi-machines, plugin système pour étendre l'API, etc. Les contributions sont bienvenues.

## 📄 Licence

MIT — voir [LICENSE](LICENSE).

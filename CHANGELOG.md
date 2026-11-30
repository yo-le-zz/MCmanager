# Changelog

Toutes les versions notables de MCManager sont documentées ici.
Format inspiré de [Keep a Changelog](https://keepachangelog.com/fr/1.0.0/).

## [1.2.1] - 2026-11-30 (clé CurseForge révocable, image Docker bien plus rapide)
- **CurseForge** : la Boutique permet maintenant de **changer** ou de **révoquer** la clé API enregistrée (administrateur). Une clé fournie par `CURSEFORGE_API_KEY` se retire côté serveur.
- **Image Docker** : chaque architecture est compilée nativement (fini l'émulation QEMU d'arm64, ~45 min), en parallèle, avec cache des couches et des dépendances Rust ; un job assemble le manifeste multi-architecture.
- **Publication** : la release GitHub n'attend plus l'image Docker (elle est publiée dès que Linux, Windows et macOS sont prêts). Lancement manuel : case « Construire et publier aussi l'image Docker » optionnelle.

## [1.2.0] - 2026-11-30 (Boutique CurseForge, NeoForge run.sh/run.bat, icône, MOTD, explorateur, config partagée)
### Nouveautés
- **Boutique Modrinth + CurseForge** : choix de la source dans la Boutique (recherche, versions, installation). CurseForge demande une clé d'API gratuite (console.curseforge.com), enregistrée chiffrée côté serveur ou via `CURSEFORGE_API_KEY`.
- **Forge / NeoForge** : lancement par `run.sh` / `run.bat` (plus `server.jar`), arguments JVM écrits dans `user_jvm_args.txt` (bloc géré par MCManager), `pause` retiré de `run.bat`. L'import détecte le script de lancement.
- **Icône du serveur** : importer (redimensionnée en 64×64 PNG), récupérer depuis un autre serveur (ping), supprimer ; affichée dans la liste des serveurs, dont les cartes et boutons ont été refaits.
- **Playit** : sortie réelle en texte brut (`--stdout`, sans couleurs ANSI), lien de réclamation et adresses publiques détectés et copiables.
- **Configuration partagée** : apparence, console et langue sont enregistrées sur le serveur MCManager (`ui-config.json`) et suivent l'utilisateur d'un PC à l'autre.
- **Explorateur de fichiers** : chemin affiché et copiable, fil d'Ariane, créer un dossier, renommer, déplacer, copier, supprimer (aussi en lot), télécharger ; fonctionne sur les serveurs distants.
- **Fichiers plus gros** : taille maximale de l'éditeur configurable (Réglages, 1–256 Mo) ; au-delà, lecture de la fin du fichier (journaux).
- **Images** : miniatures et aperçu des images dans l'explorateur.
- **Éditeur de MOTD** : aperçu fidèle à la liste de Minecraft, couleurs, formats (gras, italique, souligné, barré, obfusqué), couleurs libres `&#rrggbb`, caractères spéciaux, générateur de dégradés, centrage, exemples ; écriture échappée (`\u00A7`) dans `server.properties` (`server-name` pour Bedrock).
### Corrections
- Boutique : nom de fichier téléchargé assaini (traversée de chemin), filtre de chargeur vide pour Vanilla.
- Playit : l'agent mort n'est plus affiché comme actif.
- Fichiers : tri insensible à la casse, noms invalides refusés, aperçu brut servi avec `nosniff` et CSP.

## [1.1.3] - 2026-11-21 (Bedrock, reprise des serveurs, transferts entre machines, modèles, HTTPS, migration)
### Minecraft Bedrock Edition
- **Quatre serveurs Bedrock** : officiel Mojang (binaire natif, x86_64 Linux/Windows), officiel **Preview**, **PocketMine-MP** (PHP, tourne sur ARM) et **Nukkit** (Java, tourne sur ARM). Choix de l'édition dans l'assistant de création ; port UDP 19132 par défaut.
- **Packs & mondes** : `.mcpack`, `.mcaddon`, packs imbriqués, activation par monde avec leurs dépendances, import / export / activation de mondes `.mcworld`.
- **Liste d'autorisation** et **permissions** (`allowlist.json`, `permissions.json`), appliquées à chaud quand le serveur tourne ; **propriétés** avec catalogue validé (35 réglages).
- **Sauvegarde à chaud** (`save hold` / `save query` / `save resume`) : le monde n'est jamais copié en cours d'écriture. Joueurs connectés détectés dans la console ; ping **RakNet (UDP)** pour l'état et la latence.
- Changement de version avec sauvegarde de sécurité ; menu adapté (pas de Marketplace ni de Schematics) ; Discord : `/mc join` donne adresse et port Bedrock ; nginx : bloc `stream … udp`.
- Presets **Geyser / Floodgate** pour faire rejoindre des joueurs Bedrock sur un serveur Java.
### Serveurs toujours allumés
- **Reprise des serveurs** : la liste des serveurs lancés est conservée (`running-servers.json`) ; au démarrage de MCManager ils repartent seuls (réglage « relancer les serveurs », activé par défaut). Arrêt propre sur SIGTERM / Ctrl+C / mise à jour, et **redémarrage automatique après une mise à jour** (code 75 sous systemd / Docker).
- **Service de démarrage** : `mcmanager-server --install-service | --uninstall-service | --service-status` (systemd utilisateur, launchd, tâche planifiée Windows).
### Plusieurs machines
- **Transferts reprenables** (flux de 2 Mo, SHA-256, reprise après coupure) : copier / déplacer un serveur, le rapatrier, envoyer ou récupérer des sauvegardes, **miroir automatique** des sauvegardes, sauvegardes reçues. Carte « Transferts » du Contrôle à distance.
- **Mise à jour d'une machine distante** depuis l'interface.
- **Modèles de serveur** : enregistrer la configuration d'un serveur (réglages, `server.properties`, plugins / mods, éventuellement le monde) et en créer d'autres sans rien télécharger.
### Sécurité et données
- **HTTPS natif** (`MCMANAGER_TLS_CERT` / `MCMANAGER_TLS_KEY`, ou `MCMANAGER_TLS=self-signed`), redirection HTTP (`MCMANAGER_HTTP_REDIRECT_PORT`), cookie `Secure`.
- **Migration des anciennes données** : `schema.json`, copie dans `migration-backups/`, chargement serveur par serveur (un serveur illisible va dans `servers.rejected.json` sans bloquer les autres), idempotente.
- Sauvegardes écrites en `.part` puis renommées (plus de zip partiel dans la liste) ; extraction et export de zip en flux ; fichiers de plugins validés.
### Interface
- **Discord a sa place dans le menu** (groupe « Serveur actif », à côté de Console et Fichiers) et n'est plus dans les Réglages.
- Corrections trouvées par le test navigateur : le menu Bedrock ne masquait plus Marketplace / Schematics après un rafraîchissement de la liste ; l'assistant laissait une erreur muette quand la liste des versions était injoignable (message dans la liste, plus de promesse rejetée) ; libellé « BEDROCK · BEDROCK » en double sur la carte ; tailles « 0.0 Mo » pour les petits fichiers ; toast « Erreur 404 » parasite dans le Contrôle à distance de l'application de bureau.
### Fiabilité et tests
- 197 tests Rust, 8 tests d'interface, test **navigateur** étendu (assistant Java / Bedrock, Packs & mondes, liste d'autorisation, propriétés, modèles, transferts avec une machine jumelée), test **deux processus réels** (`scripts/two-process-test.py`) qui a trouvé et fait corriger les sauvegardes partielles listées, test Docker (`scripts/docker-test.sh`) et jobs CI correspondants.
- Captures du site générées depuis le vrai programme (`scripts/make-site-shots.py`).
### Non exécuté (construit et testé autant que possible sans la vraie cible)
- Workflows GitHub (`release.yml`, `ci.yml`), test Docker, compilations macOS / Windows / ARM, téléchargements réels Bedrock (Mojang, Bedrock-OSS, PocketMine, binaires PHP, Nukkit), mise à jour distante réelle, installation réelle du service de démarrage, `mcmanager-server` sous Windows.

## [1.1.2] - 2026-11-14 (stabilisation : Discord, double authentification, alertes, mobile, tests navigateur)
### Discord
- **Statut du bot modifiable** dans le menu **Discord** (dans Réglages jusqu'à la 1.1.2) : présence (en ligne, absent, ne pas déranger, invisible) et activité (joue à, regarde, écoute, participe à, statut personnalisé), texte avec `{online}` et `{servers}`. Appliqué **à chaud** (opcode 3 de la passerelle, sans reconnexion), rafraîchi chaque minute, repris à la reconnexion.
- **Rejoindre** : lien « Inviter le bot » calculé localement dès que le token est enregistré (sans appel réseau) ; nouvelle commande **`/mc join`** (`/mc rejoindre`) qui donne l'adresse à coller dans Minecraft (adresse publique configurable, port, version, état).
- Le webhook (sans bot) reste une option de la même section. Docs FR/EN mises à jour.
### Sécurité
- **Double authentification (TOTP, RFC 6238)** : activation dans Utilisateurs, connexion en deux temps, anti-rejeu, 8 codes de secours à usage unique, secret chiffré sur disque, désactivation par mot de passe + code, réinitialisation par un administrateur, tout inscrit à l'audit. Vecteurs de test officiels de la RFC.
- **Mise à jour automatique plus sûre** : empreinte SHA-256 vérifiée (`SHA256SUMS`) avant toute modification, téléchargement plafonné à 200 Mo.
- **Imports de zip plafonnés** (200 000 fichiers, 64 Go réellement écrits) contre les archives piégées.
- `docs/SECURITY.md` (nouveau).
### Interface
- **Menu mobile** : barre du haut + tiroir latéral (téléphone), tableaux défilants, formulaires sur une colonne.
- **Alertes** sur le tableau de bord : disque presque plein, sauvegardes absentes ou trop anciennes, EULA non acceptée, bot Discord en erreur, administrateur sans double authentification (`GET /api/alerts`).
### Fiabilité
- **Tests dans un vrai navigateur** (`scripts/browser-test.py`, Firefox headless, aussi en CI) : aucune erreur JavaScript dans toutes les vues, thème personnalisé réellement appliqué, import hostile neutralisé, fond animé mesuré (~1-2 ms de dessin par image), détection Java, Discord, menu mobile, double authentification de bout en bout.
- Assistant : un commentaire `: ping` toutes les 15 s de silence garde le flux ouvert à travers les reverse proxys pendant l'attente d'une confirmation.
### Pas fait (volontairement)
- Sauvegardes vers une autre machine, déplacement d'un serveur, modèles de serveur, HTTPS natif, mode serveur Windows : chantiers trop gros pour une version de stabilisation.

## [1.1.1] - 2026-11-11 (macOS, compatibilité, optimisations, mise à jour corrigée)
### macOS
- Release **Mac Intel (x86_64)** : `MCManager.app` dans un `.dmg` + archive portable, macOS 11 minimum, compilée par le workflow GitHub. Pas de build Apple Silicon (runners trop souvent indisponibles) : Rosetta 2, ou `./build.sh macos` sur place.
  Signature « ad hoc » (pas de notarisation : voir `docs/MACOS.md`). `./build.sh macos` et `scripts/make-macos-app.sh`.
- Le lanceur de l'application complète le `PATH` (Homebrew) pour que Java soit trouvé même depuis le Finder, et rouvre simplement le navigateur si MCManager tourne déjà.
- Recherche du dossier `web/` élargie (`Contents/Resources`, `../share/mcmanager`, Homebrew). Service permanent : refus explicite hors Linux, modèle `launchd` documenté.
### Compatibilité
- **Binaires Linux compilés sur Ubuntu 22.04 (glibc 2.35)** au lieu de « latest » : ils démarrent de nouveau sur Debian 12, Raspberry Pi OS Bookworm, RHEL 9...
- `install.sh` : détecte l'**architecture** (il pouvait prendre le `.deb` arm64 sur une machine x86_64), gère les **.rpm** (dnf, zypper, yum) et **macOS** ; `install.ps1` choisit l'installateur **ARM64** sur Windows ARM.
- **Détection de Java** (JAVA_HOME, `/usr/lib/jvm`, Homebrew, `/Library/Java/JavaVirtualMachines`, SDKMAN, `Program Files`) avec la version requise par la version de Minecraft ; bouton « Détecter » dans les réglages (`GET /api/java/detect`).
- Releases : fichier `SHA256SUMS` ; nouveau workflow `ci.yml` (tests Linux et macOS, compilation Windows, Rust 1.75, tests de l'interface, scripts).
### Correctifs
- **Mise à jour automatique** : elle écrivait l'archive `.tar.gz`/`.zip` téléchargée à la place de l'exécutable et ne mettait jamais `web/` à jour. Elle extrait désormais l'archive, remplace `mcmanager`, `mcmanager-server` (s'il est installé) **et** `web/`, avec retour arrière si une étape échoue. Choix de l'archive par système **et** architecture (Windows ARM64 recevait l'archive x86_64). Refusée pour `MCManager.app` et Homebrew.
- Le résultat du test Java affichait du balisage SVG en clair.
### Optimisations
- **Sauvegardes, exports et import de zip en flux** : un monde de plusieurs Go n'est plus chargé en mémoire (fichiers de plus de 4 Gio pris en charge).
- Fichiers de l'interface servis **compressés** (gzip) : bien plus léger en accès distant.
### Documentation et site
- `docs/MACOS.md` (nouveau), README, `docs/BUILD.md`, `docs/SERVER.md`, `docs/API.md` alignés ; site : carte macOS, ARM, assistant, personnalisation, droits et audit, Discord et domaines.

## [1.1.0] - 2026-11-11 (fond animé fluide, couleurs libres, assistant en flux avec outils)
### Fond animé plus fluide
- Mesure : le calcul coûtait peu, c'est la **composition** de la page (`backdrop-filter` devant un canvas animé) qui faisait ramer.
  `backdrop-filter` retiré de la barre latérale et de l'écran de connexion ; cartes, tuiles et barre latérale **opaques**.
- `ui.js` : rendu par **rectangle sale** (seule la zone autour du curseur et des ondes est redessinée), **index spatial** (cases de 48 px),
  points regroupés en **6 niveaux de lueur** tracés en un seul chemin chacun, suivi du curseur quasi direct, résolution plafonnée
  (1,5 / 1,25 / 1), pause quand l'onglet est masqué, redimensionnement avec délai.
- Réglage **Qualité** (élevée / équilibrée / économe) et **dégradation automatique** vers « économe » si le dessin dépasse 9 ms pendant 40 images.
  Mesures disponibles dans la console du navigateur : `window.__mcmPerf`, `BackgroundFX.stats`.
### Couleurs libres
- Thème **Personnalisé** : 14 couleurs au choix, bouton « Dériver depuis fond + texte » (palette complète, claire ou sombre selon la luminance),
  « Copier un thème », accent en **hexadécimal**, export / import JSON **validé** (seules les couleurs `#rrggbb` sont gardées), **CSS libre**
  (sans ressource externe : `@import` et `url()` non `data:` sont retirés, échappements CSS compris).
### Assistant : flux et outils
- Réponses en **streaming** (SSE) pour les cinq fournisseurs, une seule boucle d'agent (8 tours au plus), bouton **Arrêter**.
- **Outils pour tous les fournisseurs** : état, console, mods, `server.properties` (secrets masqués), sauvegardes, recherche Modrinth, web ;
  et, après confirmation, installer / supprimer un mod, modifier une propriété, envoyer une commande, sauvegarder, démarrer / arrêter / redémarrer.
- **Mode des outils** : `off`, `read`, `ask` (défaut), `auto`. Cartes **Approuver / Refuser** (expiration 120 s = refus), actions inscrites au journal d'audit.
- **Correctif de sécurité (SSRF)** : `web_fetch` pouvait lire n'importe quelle URL, y compris `127.0.0.1` ou `169.254.169.254`. Il refuse désormais
  les adresses non publiques (DNS épinglé, redirections revérifiées), limite les ports, la taille et les types de contenu.
- Clé Gemini dans un en-tête (plus dans l'URL). Contenu des outils présenté au modèle comme donnée non fiable.
- Nouvelles routes : `POST /api/ai/chat/stream`, `POST /api/ai/approve` ; voir `docs/ASSISTANT.md`.

## [1.0.9] - 2026-10-30 (bot Discord, domaines, droits par serveur, audit, import/export, paquets .rpm)
### Nouvelle interface (refonte complète du design)
- **Design system** sobre (palette neutre, typographie Inter + JetBrains Mono embarquées, bordures fines, états de survol/focus soignés) à la place
  de la palette Catppuccin d'origine ; **vraies icônes** (Lucide, sprite SVG) à la place des emojis dans toute l'interface.
- **Navigation par catégories** : Vue d'ensemble · Serveur actif (avec le nom du serveur) · Réseau · Administration.
- **Fond animé** : matrice de points qui réagit à la souris (points repoussés et teintés d'accent, onde de choc au clic) ; variante **planisphère**
  en points. Au repos, aucun calcul ; respecte « réduire les animations » du système.
- **Carte du monde** (Domaines et Contrôle à distance) : machines placées par ville (liste) ou détection par IP sur clic, flux de données animés
  entre elles, zoom automatique sur la région avec points haute résolution, étiquettes sans chevauchement.
- **Personnalisation poussée** (Paramètres → Apparence, effet immédiat, conservée dans le navigateur) : 6 thèmes (automatique, graphite, minuit,
  forêt, clair, contraste élevé), couleur d'accent libre, arrondi des coins, densité, taille du texte, police, largeur du menu, style et intensité du fond.
- Aucune ressource externe : icônes, polices et cartes sont dans `web/assets` (voir THIRD_PARTY_NOTICES.md).
- Bug trouvé par les tests visuels : une variable locale masquait la fonction `isAdmin` sur la page Utilisateurs (le journal d'audit ne s'affichait pas).
### Bot Discord (nouveau, voir docs/DISCORD.md · docs/DISCORD.en.md)
- **Une catégorie par serveur Minecraft** créée par le bot, avec trois salons : **statut** (notifications de CE serveur),
  **console** (sortie en direct, et envoi de commandes depuis Discord par les rôles autorisés) et **chat** (pont
  Minecraft ⇄ Discord dans les deux sens). Les salons sont invisibles pour `@everyone` et réservés aux rôles choisis ;
  « Mettre à jour » réapplique les droits, un salon supprimé à la main est recréé. Fonctionne aussi pour les serveurs
  des instances distantes jumelées.
- **Détection automatique** : bouton « Détecter » (serveurs Discord où se trouve le bot, lien d'invitation avec les bonnes
  permissions, rôles en cases à cocher colorées, salons en menu) : plus d'identifiants à recopier.
- **Version anglaise** : bot (notifications, réponses, noms et descriptions des commandes) et réglages en français/anglais.
  Les commandes sont déclarées en anglais (`/mc list|status|players|start|stop|restart|command`) et affichées en
  français (`liste`, `statut`...) aux clients Discord en français ; les réponses suivent la langue de l'utilisateur.
- **Pont de chat** : les messages des joueurs apparaissent dans Discord ; ceux de Discord apparaissent en jeu (`tellraw`).
  Le texte est construit en JSON par `serde_json` (impossible de casser le JSON ou d'injecter une 2e commande),
  retours à la ligne et codes `§` retirés, aucune mention (`@everyone`...) ne peut partir du bot.
- **Console dans Discord** : lots toutes les 2 s, blocs de code, couleurs ANSI retirées, 3 messages maximum par lot
  (limites de débit). Les droits sont revérifiés par MCManager à chaque message (pas seulement ceux du salon Discord).
- Sans l'intention privilégiée « Message Content », les notifications et commandes slash continuent de marcher ; seuls la
  console et le chat dans Discord sont indisponibles, et l'interface l'explique.
- Notifications : démarrage, serveur prêt, arrêt, crash, sauvegarde, redémarrage programmé, arrêt automatique,
  connexion/déconnexion de joueur ; token et webhook chiffrés sur disque ; refus par défaut (aucun opérateur = aucun pilotage).
- Gestion des limites de débit Discord (429) avec une nouvelle tentative.
### Domaines et redirections (nouveau, voir docs/DOMAINS.md)
- Onglet **🔗 Domaines** : un domaine par serveur (et pour l'interface), génération des enregistrements DNS (A / SRV), de la
  config nginx (proxy TCP `stream`, reverse proxy web avec WebSocket + HTTPS certbot) et d'un Caddyfile. Rien n'est appliqué
  automatiquement. Domaine affiché sur les cartes de serveur. Valeurs validées (pas d'injection de directives).
### Droits par serveur (nouveau, voir docs/SERVER.md)
- Chaque compte a un niveau par serveur : `view` (lecture seule, y compris la console) < `console` (commandes) < `control`
  (démarrer/arrêter) < `manage` (fichiers, mods, sauvegardes, réglages), avec un niveau « tous les serveurs » et des exceptions par
  serveur. Les administrateurs seuls créent/suppriment des serveurs et gèrent réglages, Discord, domaines, machines jumelées, comptes.
- Appliqué **côté serveur** (403), à refus par défaut : une route non prévue est réservée aux administrateurs. La liste, le tableau de
  bord et les menus ne montrent que ce qui est autorisé ; la console devient lecture seule (la saisie est aussi refusée par le serveur).
- Changement de droits immédiat, sans reconnexion : onglet *Utilisateurs → 🔑 Accès* ou `mcmanager-server user access`.
- Un nouveau compte n'a accès à rien ; les comptes existants gardent leur accès complet à la mise à jour.
### Journal d'audit (nouveau)
- `audit.log` : modifications, accès refusés, connexions (réussies et échouées), changements de comptes et de droits, actions des machines
  jumelées et du bot Discord, avec utilisateur, adresse et code de réponse. Jamais de contenu de commande, de fichier, de mot de passe
  ni de paramètre d'URL. Rotation 5 Mo × 5. Consultable (recherche, filtre « refus ») dans l'onglet *Utilisateurs*.
### Paquets `.rpm` (Fedora, RHEL / Rocky / AlmaLinux, openSUSE)
- `./build.sh linux` et `linux-arm64` produisent maintenant un `.rpm` (x86_64 et aarch64) **en plus** du `.deb` : mêmes binaires,
  mêmes fichiers, même service systemd `mcmanager-server`, utilisateur dédié `mcmanager`, fichiers de configuration conservés
  à la mise à jour. Java en dépendance recommandée (`java-21-openjdk-headless`). Le workflow GitHub les publie aussi.
- Le `.deb` ne dépend plus de `libssl` (MCManager embarque rustls : la dépendance pouvait bloquer l'installation).
### Import / export de serveurs
- **Importer un serveur depuis une archive .zip** (nouveau, formulaire « Importer un serveur existant » : fonctionne aussi
  vers une instance distante) et bouton **📤 Exporter** sur chaque serveur (zip complet, réimportable).
- Interface : les 14 boîtes `confirm()` natives sont remplacées par une fenêtre intégrée. Quand le navigateur bloquait les
  dialogues (« empêcher cette page de créer d'autres boîtes de dialogue »), Arrêter / Forcer l'arrêt / Redémarrer et la
  commande `stop` de la console ne faisaient plus rien.

### Corrections
- **Publication GitHub** : le job `publish` échouait en tentant de télécharger l'artefact de trace `*.dockerbuild` ; il ne
  télécharge plus que les artefacts MCManager et la trace n'est plus créée.
- Une ligne de chat contenant un retour à la ligne collait les mots (`salut\nstop` → `salutstop`) avant relais en jeu.

## [1.0.8] - 2026-10-25 (serveurs distants intégrés, mode serveur, Docker, builds ARM, correctifs critiques)
### Serveurs distants comme des serveurs locaux
- **Tout serveur d'une instance jumelée apparaît dans le tableau de bord, la liste des serveurs et le
  sélecteur**, avec une étiquette « 🖧 distant · <nom> » (ou « hors ligne » si la machine ne répond plus). On peut
  les sélectionner, ouvrir la **console en direct**, **déposer des schematics**, **modifier les plugins/mods**,
  éditer les fichiers, utiliser le marketplace, les sauvegardes, les propriétés, démarrer/arrêter/redémarrer :
  l'action est exécutée sur la machine distante. Aucune fonction n'a été réécrite « en version distante » : un
  **tunnel HTTP chiffré** exécute la vraie API de l'instance distante (`src/hub.rs`, action `http` de `remote.rs`).
- **Création directe sur une machine distante** : « Héberger sur » dans l'assistant de création et d'import.
- Onglet *Contrôle à distance* refait : état de chaque liaison (en ligne, latence, dernière erreur, nombre de
  serveurs), génération du code de jumelage depuis l'interface de la machine distante, liste des machines
  autorisées (avec sessions actives) et révocation.
- Envoi d'un serveur local vers une instance : transfert **par blocs chiffrés** (plus de gros JSON unique).
- Refusé volontairement pour un serveur distant : « ouvrir dans l'explorateur ». Plafond de 512 Mo par transfert.
### Corrections critiques
- **`remote enable` mourait dès la fermeture du terminal** : quitter alors qu'il est actif demande confirmation
  et `remote install-permanent [port]` installe le service permanent (voir ci-dessous).
- **Plusieurs utilisateurs/appareils connectés en même temps cassaient la session des autres** : chaque appel
  remplaçait l'unique clé de session du client, donc deux requêtes simultanées (deux onglets, rafraîchissement +
  console...) s'invalidaient. Les sessions ont maintenant un identifiant propre, en nombre illimité (64 par client),
  mises en cache et rouvertes automatiquement si la machine distante les a oubliées (redémarrage, inactivité).
- **Rejeu de requêtes** : une requête capturée pouvait être rejouée pendant 60 s. Chaque requête porte maintenant
  un nonce à usage unique inclus dans la signature ; l'ouverture de session est elle aussi signée (un tiers
  connaissant l'empreinte d'un client ne peut plus ouvrir de sessions en son nom).
- **Import/téléversement de fichiers > 2 Mo refusé** (limite par défaut d'axum) : mods, schematics et archives
  jusqu'à 512 Mo passent maintenant, en local comme en distant.
- **Faux message « pid réutilisé »** : Linux tronque les noms de processus à 15 caractères, le verrou d'instance ne
  reconnaissait donc pas `mcmanager-server` déjà lancé.
- La liste des clients autorisés n'est plus relue/réécrite à chaque requête (relecture seulement si le fichier change,
  écriture de « dernière activité » au plus toutes les 30 s).
### Mode serveur (`mcmanager-headless` devient `mcmanager-server`)
- **Renommage** du binaire, du service systemd (`mcmanager-server.service`), de `docs/HEADLESS.md` → `docs/SERVER.md`.
  Le paquet désactive l'ancien service `mcmanager-headless` à l'installation. Le fichier d'autostart interne est
  `server_autostart.json` (l'ancien `headless_autostart.json` n'est plus lu : relancez `autostart add`).
- `mcmanager-server --daemon` sert maintenant **l'interface web complète**, identique à la locale, avec **connexion
  obligatoire** et **plusieurs utilisateurs simultanés** (onglet *Utilisateurs* : sessions actives, déconnexion,
  mot de passe, comptes), et le contrôle à distance sur le même port. `--no-web` pour s'en passer.
- Comptes : PBKDF2-SHA256, cookie `HttpOnly`/`SameSite=Strict`, blocage après 8 échecs, contrôle d'origine,
  jeton d'API (`api_token`) pour `mcmanager cli`. `mcmanager-server user list|add|passwd|remove` fonctionne même
  pendant que le service tourne. Premier démarrage : compte `admin` + mot de passe aléatoire affiché une fois,
  ou `MCMANAGER_ADMIN_USER` / `MCMANAGER_ADMIN_PASSWORD`.
- **Service systemd** durci : utilisateur dédié `mcmanager`, données dans `/var/lib/mcmanager`, configuration dans
  `/etc/mcmanager/server.env`, arrêt propre des serveurs Minecraft (90 s).
- **Docker** : `Dockerfile` (build multi-étapes, Java 21 + 17, `tini`, healthcheck `/healthz`), `docker-compose.yml`,
  image publiée sur ghcr.io par le workflow de release.
- Plus de CORS permissif sur l'interface (elle est same-origin) : une page web quelconque ne peut plus piloter une
  instance locale depuis le navigateur.
### Builds ARM et installateurs
- **Linux ARM64** (Raspberry Pi 4/5, serveurs et VPS ARM) : `./build.sh linux-arm64` produit `.deb` arm64 + archive portable
  (cross-compilation via zig, compatible glibc 2.29+ : Raspberry Pi OS Bookworm, Ubuntu 20.04+).
- **Windows ARM64** et **installateurs Inno Setup** : un installateur `.exe` par architecture (x86_64 et ARM64).
- `./build.sh all` compile tout ce qui est possible sur la machine (Linux x86_64 + ARM64, Windows x86_64 + ARM64,
  installateurs) et signale clairement ce qui manque ; le workflow GitHub compile chaque cible **nativement**
  (runners `ubuntu-24.04-arm` et `windows-11-arm` inclus) et publie une image Docker multi-architecture (amd64 + arm64).
- `Cargo.toml` : `autobins = false` (un ancien `src/bin/*.rs` oublié n'est plus compilé par erreur).

### Retiré
- **Support Nix** (flake, module NixOS, `packaging/nix`, tuto GLF OS, tâche CI et `build.sh nix`) : on se concentre sur Linux.
### Déjà présent dans cette version (publié plus tôt)
- Durée du code de jumelage configurable (`remote pairing-code [minutes]`, max 60), `last_used_at` par client.

## [1.0.7] - 2026-08-27 (onglet Controle a distance dans l'interface web, theme du site)
### Ajouts
- **Onglet "Contrôle à distance" dans l'interface web** (`mcmanager`, pas
  seulement `mcmanager-headless`) : corrige le fait que le contrôle à
  distance RSA n'avait, à sa sortie (v1.0.6), aucune interface navigable -
  seulement des commandes CLI. Le navigateur ne fait plus aucune
  cryptographie : il parle en HTTP normal à son propre backend, qui gère
  le chiffrement RSA+AES vers l'instance distante (réutilise le client
  déjà écrit et testé pour `mcmanager-headless`). Permet de jumeler une
  instance distante, lister/démarrer/arrêter/redémarrer ses serveurs, et
  **envoyer un serveur local vers l'instance distante** (copie le dossier
  complet, l'enregistre là-bas comme nouveau serveur).
- **Site web** : bascule clair/sombre (sombre par défaut, interrupteur en
  haut à droite, préférence mémorisée), palette de couleurs pilotée par
  variables CSS.

## [1.0.6] - 2026-08-24 (serveur dynamique, controle a distance RSA, site web)
### Ajouts
- **"Serveur dynamique"** (option par serveur, économie d'énergie) : une
  fois qu'un serveur s'est arrêté automatiquement par inactivité
  (`stop_when_empty_minutes`), un petit processus prend le relais sur son
  port au lieu de le laisser mort. Il répond aux pings de la liste de
  serveurs (le serveur reste visible avec un message "en veille") et, dès
  qu'un joueur essaie vraiment de rejoindre, démarre le vrai serveur et
  répond poliment "réessayez dans quelques secondes" plutôt que de tenter
  un relais TCP fragile. Couvre le protocole Java Edition (implémentation
  testée de bout en bout, y compris sur un vrai socket TCP) et, en
  best-effort/expérimental, Bedrock via Geyser (ping RakNet + détection de
  tentative de connexion réelle). Compromis assumé et expliqué dans
  l'interface : la première connexion après une mise en veille prend le
  temps de démarrage normal du serveur - des mods comme LazyDFU ou
  Starlight peuvent réduire ce délai.
- **Contrôle à distance pour `mcmanager-headless`**, chiffré et authentifié
  par RSA (option, désactivée par défaut) : expose une API de gestion sur
  le réseau (`0.0.0.0`) pour piloter des serveurs depuis une autre
  machine. Chiffrement hybride RSA-OAEP + AES-256-GCM (même principe que
  TLS/SSH/PGP - RSA échange une clé de session, qui chiffre ensuite les
  échanges), chaque requête signée par la clé privée du client pour
  authentifier qui la fait, jumelage par code à usage unique (10 minutes)
  affiché sur la machine hébergeant les serveurs - impossible de
  s'auto-jumeler juste en trouvant le port ouvert. Nouvelles commandes
  `remote enable/disable/pairing-code/clients/revoke` (côté exposé) et
  `remote pair/targets/list/status/start/stop/restart/logs/send` (côté
  pilote - peut être une autre install de `mcmanager-headless`). Le
  protocole est couvert par des tests unitaires et un test d'intégration
  qui fait tourner un vrai serveur HTTP et un vrai client l'un contre
  l'autre (jumelage, session, requête signée+chiffrée, rejet d'un client
  non jumelé).
- **Démarrage automatique de serveurs** (`autostart add/remove/list <id>`)
  et **mode daemon** (`--daemon`, attend indéfiniment au lieu de quitter
  immédiatement sans terminal attaché) pour `mcmanager-headless`.
- **Service systemd système `mcmanager-headless.service`** (paquet .deb) :
  démarre au boot (pas seulement à la connexion d'un utilisateur, contrairement
  au service web existant) et redémarre automatiquement en cas d'échec
  (`Restart=on-failure`).
- **Menu applications Linux** : le paquet `.deb` installe maintenant une
  entrée `.desktop` + icône (visible à la touche Super sous GNOME/KDE) ;
  le script d'installation portable (`install.sh`) fait de même.
- **Site web** (`website/`, à déployer sur mcmanager.pages.dev) : page de
  présentation, commandes d'installation Windows/Linux/NixOS fonctionnelles
  (résolvent toujours la dernière release GitHub), copié depuis une
  maquette Stitch adaptée avec des liens réels. Scripts d'installation
  (`install.sh`, `install.ps1`) dupliqués dans `/scripts` à la racine du
  dépôt.

## [1.0.5] - 2026-08-23 (correctifs Java critiques, IA agissante, markdown, suivi de plugins)
### Corrections critiques
- **Le chemin Java configuré n'était jamais utilisé pour un serveur déjà
  créé.** Il n'existait qu'un réglage Java **global**, appliqué uniquement
  aux serveurs créés *après* l'avoir changé - un serveur existant restait
  bloqué sur le Java par défaut du système. C'est ce qui causait des
  erreurs comme "Invalid maximum heap size" avec `-Xmx4096M` alors que la
  même commande fonctionnait très bien lancée à la main avec le bon Java.
  Ajout d'un champ **Java par serveur** dans Paramètres, avec un bouton
  **"🧪 Tester"** qui lance réellement `<ce java> -Xmx<valeur> -version`
  et affiche le resultat exact - pour detecter le probleme avant de
  démarrer le serveur, pas après un crash.
- **Les paramètres de serveur ne semblaient pas s'enregistrer.** Après un
  clic sur "Enregistrer", l'interface republiait les anciennes valeurs
  parce que le cache local des serveurs n'était mis à jour qu'au
  changement de page, jamais juste après la sauvegarde - alors que le
  serveur avait bien enregistré le changement côté backend. Corrigé : la
  réponse de sauvegarde met maintenant directement à jour ce cache.
### Ajouts
- **Markdown dans les réponses de l'assistant IA** : gras, listes, blocs
  de code, liens, titres sont maintenant rendus proprement au lieu de
  s'afficher en texte brut avec des astérisques. Rendu maison, aucune
  dépendance externe.
- **L'assistant IA peut agir, pas seulement suggérer** : nouvel outil
  "installer un mod/plugin" branché sur Anthropic et Ollama (boucle
  d'appel d'outils bornée à 4 étapes pour éviter qu'un modèle confus ne
  boucle indéfiniment), plus un outil pour lister ce qui est déjà
  installé avant de proposer un doublon.
- **Suivre un mod/plugin déjà installé** : nouveau bouton "👁 Suivre" sur
  chaque addon de l'onglet Mods/Plugins, qui l'identifie via Modrinth (par
  empreinte de fichier, comme la vérification de mises à jour) et l'ajoute
  à la liste "gérée" sans avoir à connaître son slug/ID Modrinth.
- **Traductions manquantes comblées** : les titres de toutes les pages
  (Tableau de bord, Serveurs, Console, Fichiers, Marketplace, Sauvegardes,
  Statistiques, Liste blanche, Propriétés serveur, Réseau, Assistant IA,
  Paramètres) et plusieurs boutons "Enregistrer"/"Supprimer" restants
  passent maintenant par `web/i18n.js` au lieu d'être figés en français.
  Couverture toujours partielle (voir ci-dessous) - reste principalement
  le contenu long des cartes de paramètres et certains labels de formulaire.

## [1.0.4] - 2026-08-23 (notifications, statistiques, liste blanche, propriétés serveur, console améliorée, import/export)
### Ajouts
- **Notifications ntfy** (au lieu d'un bot Discord — plus simple, pas de compte
  d'application à créer) : alertes crash, sauvegarde terminée, redémarrage
  programmé, arrêt automatique, connexion/déconnexion joueur. Un topic
  suffit (public [ntfy.sh](https://ntfy.sh) ou instance auto-hébergée), avec
  jeton d'authentification optionnel chiffré sur disque. Bascule par type
  d'événement et bouton "Envoyer un test" dans Paramètres.
- **Onglet Statistiques** : nombre de démarrages, temps de fonctionnement
  total, nombre de crashs détectés, et journal des sessions récentes (début,
  fin, durée, propre ou crash) par serveur.
- **Onglet Liste blanche** : ajouter/retirer des joueurs (via commande
  console si le serveur tourne, ou édition directe de `whitelist.json` à
  l'arrêt), activer/désactiver l'application de la liste blanche.
- **Onglet Propriétés serveur** : formulaire convivial pour les réglages
  courants de `server.properties` (difficulté, mode de jeu, PvP,
  max-players, distance de vue, mode en ligne...) avec les bons types de
  contrôle (case à cocher, liste déroulante, nombre) au lieu de texte brut.
  Un éditeur "fichier complet" reste disponible pour les clés non listées.
- **Console repensée** : zone de saisie multi-ligne et redimensionnable
  (une commande par ligne, bouton "▶ Exécuter" ou Ctrl+Entrée pour tout
  envoyer d'affilée) — fini le champ trop étroit pour une commande `give`
  avec NBT custom. **Couleurs dans le terminal** : les codes ANSI
  (Paper/Spigot) et les codes couleur Minecraft (`§`) sont maintenant
  rendus en couleur au lieu de s'afficher en brut. **Apparence
  personnalisable** (taille de police, police) dans Paramètres, appliquée
  à toutes les consoles.
- **Import/export de fichiers** dans l'onglet Fichiers : export d'un
  dossier (ou de tout le serveur) en `.zip` téléchargeable, import d'une
  archive `.zip` avec extraction protégée contre le "zip-slip"
  (chemins `../` malveillants dans l'archive rejetés un par un).
- **Rétention des sauvegardes** : réglage optionnel par serveur ("garder
  les N dernières"), appliqué automatiquement après chaque nouvelle
  sauvegarde (manuelle ou automatique).
- **Animations d'interface** : transitions sur la navigation, les cartes,
  les boutons (retour visuel au clic) et les notifications toast, léger
  fondu à l'affichage de chaque page.
- **Fournisseur OmniRoute** pour l'assistant IA
  ([omniroute.online](https://omniroute.online/),
  [github.com/diegosouzapw/OmniRoute](https://github.com/diegosouzapw/OmniRoute)) :
  passerelle auto-hébergée compatible OpenAI donnant accès à 300+
  fournisseurs derrière une seule clé, détection des modèles disponibles,
  modèle par défaut `auto`.
### Changements
- **`.lock` d'instance plus intelligent** : au lieu de refuser
  systématiquement de démarrer si un fichier de verrou existe, MCManager
  vérifie maintenant (via `sysinfo`) si le PID qu'il référence appartient
  toujours à un processus vivant, et si c'est bien MCManager. Un verrou
  laissé par un arrêt brutal (processus mort) ou par un PID réutilisé par
  un autre programme est désormais proposé à la suppression de façon
  interactive, avec repli sûr (refus) en contexte non-interactif
  (service systemd, stdin fermé) plutôt que de bloquer indéfiniment ou de
  supprimer un verrou potentiellement encore valide.
- Clé de chiffrement locale mutualisée (`secrets.rs`) entre l'assistant IA
  et les notifications ntfy, avec migration automatique de l'ancienne clé
  pour ne pas invalider les configurations IA déjà enregistrées.
### Corrections
- **L'installateur Windows (`mcmanager-*-setup.exe`) n'était jamais généré
  ni inclus dans les releases.** Le workflow de CI le compilait sur le job
  **Linux**, où Inno Setup n'est jamais disponible : l'étape échouait
  silencieusement. Déplacée sur le job Windows, avec installation d'Inno
  Setup via Chocolatey.
- **La mise à jour automatique ne détectait jamais rien.** Cause racine :
  le code (vérification de mise à jour, user-agent HTTP, liens `nix run`,
  README, documentation, scripts de build) pointait vers
  `github.com/yolezz/mcmanager`, un dépôt qui n'existe pas — le vrai dépôt
  est `yo-le-zz/MCmanager`. Chaque vérification échouait silencieusement
  (404), donc aucune mise à jour n'était jamais détectée, quel que soit le
  tag publié. Corrigé partout.
- **La création de release GitHub échouait avec une erreur 403** (le
  `GITHUB_TOKEN` par défaut n'a que les droits de lecture tant que
  `permissions: contents: write` n'est pas déclaré explicitement) —
  ajouté au workflow.
- Mise à jour des actions GitHub (`checkout`, `upload-artifact`,
  `download-artifact`, `action-gh-release`) vers leurs dernières versions
  majeures (Node 24 natif), pour faire disparaître l'avertissement de
  dépréciation Node 20 dans les logs.

## [1.0.3] - 2026-08-22 (fournisseur OmniRoute, corrections release/mise a jour)
### Ajouts
- **OmniRoute comme fournisseur pour l'assistant IA** ([omniroute.online](https://omniroute.online/),
  [github.com/diegosouzapw/OmniRoute](https://github.com/diegosouzapw/OmniRoute)) :
  passerelle auto-hébergée, compatible OpenAI, donnant accès à 300+
  fournisseurs (Claude, GPT, Gemini, Kimi, DeepSeek...) derrière une seule
  clé API. Champ d'URL dédié (par défaut `http://127.0.0.1:20128/v1`, le
  port local par défaut d'OmniRoute), détection des modèles disponibles via
  `GET /v1/models`, modèle par défaut `auto` (routage intelligent
  zero-config d'OmniRoute). Comme pour les autres fournisseurs, la clé est
  chiffrée sur disque (AES-256-GCM).
### Corrections
- **Le binaire Windows ne contenait ni le binaire CLI headless ni les
  dernières fonctionnalités (assistant IA, etc.).** Deux causes distinctes,
  toutes deux corrigées :
  - Le job Windows du workflow de release compilait avec `cargo build
    --release` (sans `--bins`) et ne copiait que `mcmanager.exe` dans
    l'archive, jamais `mcmanager-headless.exe`. L'installateur Inno Setup
    généré par `build.sh installer` avait le même trou. Les deux copient
    maintenant les deux binaires.
  - Le dépôt GitHub réel est `yo-le-zz/MCmanager`, mais le code (URL de
    mise à jour, user-agent HTTP, liens `nix run`, README, docs, scripts de
    build/installateur) pointait vers `yolezz/mcmanager` — un dépôt
    différent qui n'existe pas. Toute vérification de mise à jour échouait
    donc silencieusement (404 sur l'API GitHub), et le binaire semblait "ne
    jamais se mettre à jour" quel que soit le tag publié. Corrigé partout :
    `src/state.rs` (`update_repo`, user-agent), `src/updater.rs`,
    `README.md`, `docs/BUILD.md`, `docs/TUTO_INSTALLATION_GLFOS.md`,
    `flake.nix`, `packaging/nix/*.nix`, `build.sh`.
- **La création de release GitHub échouait avec une erreur 403** ("Resource
  not accessible by integration"). Le token `GITHUB_TOKEN` par défaut n'a
  que les droits de lecture sur le contenu du dépôt tant qu'on ne déclare
  pas explicitement `permissions: contents: write` dans le workflow —
  ajouté au niveau du workflow et du job `publish`.
- **Avertissement "Node.js 20 is being deprecated"** dans les logs du
  workflow : les actions `actions/checkout`, `actions/upload-artifact`,
  `actions/download-artifact` et `softprops/action-gh-release` étaient
  épinglées sur des versions majeures qui tournent encore sur Node 20.
  Mises à jour vers leurs dernières versions majeures (respectivement v6,
  v7, v8, v3), qui tournent nativement sur Node 24.
- Versions de paquet Nix (`flake.nix`, `packaging/nix/*.nix`) resynchronisées
  avec la version réelle de l'application (elles étaient restées bloquées
  sur d'anciennes valeurs sans rapport avec `Cargo.toml`).

## [1.0.2] - 2026-08-20 (i18n, UI/UX, mods/plugins avances, mode debug, CLI, assistant IA)
### Ajouts
- **Support multilingue (FR / EN / ES)** : nouvelle infrastructure `web/i18n.js`
  avec sélecteur de langue dans Paramètres, détection automatique de la
  langue du navigateur, et repli sur le français pour tout ce qui n'est pas
  encore traduit. Couvre le menu, les boutons communs, les paramètres, et
  la page Docs & tutoriels dans son intégralité.
- **Bouton "Ouvrir dans l'explorateur"** : sur chaque serveur (liste
  Serveurs) et dans la barre d'outils Fichiers, ouvre le dossier
  correspondant dans l'explorateur natif de l'OS (`explorer`/`open`/
  `xdg-open` selon la plateforme). Nouvelle route
  `POST /api/servers/:id/open-folder`.
- **Bouton "Config" par mod/plugin** : dans l'onglet Mods/Plugins, ouvre
  directement le dossier `mods/`/`plugins/` du serveur dans l'onglet
  Fichiers pour éditer sa configuration.
- **Paramètres serveur étendus** : délai de redémarrage après crash
  configurable (remplace le délai fixe de 5s), redémarrage programmé
  (toutes les N minutes), arrêt automatique si aucun joueur n'a rejoint
  depuis N minutes — modifiables à tout moment depuis Paramètres, même
  après la création du serveur, sans attendre un redémarrage manuel.
- **Bouton "Ajouter les mods/plugins de performance"** dans l'onglet
  Mods/Plugins : installe en un clic un trousseau curé (Chunky, Lithium,
  spark...) compatible avec le loader du serveur.
- **Mods/plugins "gérés"** : liste définie par l'utilisateur (par ID/slug
  Modrinth) que MCManager garde dans la bonne version pour ce serveur ;
  rien ne se télécharge automatiquement, un bouton "Synchroniser
  maintenant" déclenche la mise à jour quand l'utilisateur le décide.
  Ajoutable aussi directement depuis les résultats du Marketplace
  ("➕ Suivi auto").
- **Mode debug (diagnostic de crash)** : nouveau bouton dans la Console
  qui teste d'abord la configuration actuelle telle quelle (rien à
  toucher si elle démarre déjà), puis, si besoin, désactive tous les
  mods/plugins, vérifie que le serveur démarre nu, et les réactive un par
  un (en isolant chacun) pour trouver lequel provoque un crash à lui
  seul. Si aucun addon ne plante seul mais que l'ensemble complet ne
  démarre pas, une phase supplémentaire réactive les addons un par un de
  façon cumulative pour repérer une combinaison problématique entre
  plusieurs d'entre eux. Tout est remis dans l'état d'origine à la fin,
  et la progression s'affiche en direct dans la console.
- **Binaire CLI séparé `mcmanager-headless`** : gère les serveurs
  (création, démarrage/arrêt, mods/plugins, diagnostic...) entièrement en
  ligne de commande, sans jamais démarrer de serveur web/API HTTP — pensé
  pour un VPS/serveur Ubuntu sans navigateur. Partage le même code et le
  même format de données que `mcmanager` (web) via une nouvelle
  bibliothèque partagée (`src/lib.rs`). Un verrou d'instance
  (`mcmanager.lock`) empêche de lancer les deux binaires en même temps sur
  le même dossier de données. Voir `docs/HEADLESS.md`.
- **Assistant IA** (nouvel onglet "Assistant IA") : chatbox qui donne des
  suggestions sur quoi ajouter/modifier/réparer, avec le contexte du
  serveur sélectionné (loader, version, mods/plugins installés, état).
  Quatre fournisseurs au choix : Anthropic (Claude), OpenAI, Google Gemini,
  ou Ollama en local. Le fournisseur est détecté automatiquement à partir
  du format de la clé collée, et la liste des modèles disponibles est
  récupérée directement auprès du fournisseur. La clé API est chiffrée
  sur disque (AES-256-GCM) avec une clé de chiffrement générée localement
  et stockée séparément (`ai_key.bin`, accès restreint au propriétaire du
  compte) — une vraie protection contre une copie/sauvegarde accidentelle
  du seul fichier de config, mais pas l'équivalent d'un trousseau système
  puisque la clé de déchiffrement reste sur la même machine (indiqué
  clairement dans l'interface). Pour Ollama en local uniquement,
  l'assistant dispose d'outils de recherche web et de lecture de page
  pour compenser l'absence de connaissances à jour d'un modèle local :
  extraction des résultats DuckDuckGo par bloc (titre + extrait + URL),
  avec repli automatique sur l'API OpenSearch de Wikipedia (stable, sans
  clé) si DuckDuckGo échoue ou ne répond pas.
### Changements
- **Mise en page pleine hauteur** : la console (jeu et playit.gg) et
  l'explorateur/éditeur de fichiers occupent maintenant tout l'espace
  vertical disponible au lieu d'une hauteur fixe (460px/500px), sur tous
  les formats d'écran.
- **Suppression des préréglages recommandés** de l'onglet Mods/Plugins
  (prenaient de la place sans utilité avérée). L'API `/api/presets` reste
  disponible côté backend si besoin futur.
### Corrections
- **playit.gg n'affichait rien au démarrage tant que le binaire était déjà
  téléchargé** : la sortie de l'agent imprimée entre la fin de la requête
  `POST /playit/start` et l'ouverture du WebSocket de la console était
  perdue (aucune association possible avant coup). Un tampon de rediffusion
  (`playit_backlog`, même principe que la console des serveurs) a été
  ajouté : les dernières lignes sont maintenant rejouées à la connexion.

## [1.0.1] - 2026-08-19
### Corrections
- **Paper ne proposait plus de choix de version** : PaperMC a retiré son
  ancienne API (`api.papermc.io/v2`) le 1er juillet 2026 au profit de la
  nouvelle API "Fill" (`fill.papermc.io/v3`). MCManager utilise maintenant
  la nouvelle API - Paper fonctionne à nouveau, avec en plus la possibilité
  de choisir un build precis (pas seulement la derniere version stable).
- **La console n'affichait rien tant qu'on ne changeait pas d'onglet** :
  ouvrir la console avant d'avoir jamais démarré le serveur connectait le
  websocket au mauvais canal interne. Corrigé - la console fonctionne dès
  le premier chargement.
- **La suppression d'un serveur ne supprimait pas son dossier** : les
  erreurs de suppression étaient silencieusement ignorées. Elles sont
  maintenant remontées à l'utilisateur, et les sauvegardes associées sont
  supprimées avec le serveur.
- **Sauvegardes non compatibles Windows** : les chemins internes du zip
  utilisaient le séparateur natif de l'OS (`\` sous Windows) au lieu de `/`
  comme l'exige le format zip.
- **`nix run github:yo-le-zz/MCmanager` ne fonctionnait pas** : le flake.nix
  était dans `packaging/nix/` au lieu de la racine du dépôt. Déplacé à la
  racine - la commande standard fonctionne maintenant directement.
- Détection de timeout du ping serveur plus tolérante (un serveur qui vient
  de démarrer n'est plus signalé "hors ligne" par erreur).

### Ajouts
- Bouton pour vider la console.
- Import d'un serveur Minecraft déjà existant sur la machine.
- Choix d'un build/version de loader spécifique (Paper, Purpur, Fabric,
  Quilt, Forge) au lieu de toujours prendre la dernière version.
- Support de **Quilt** en plus de Fabric/Forge/NeoForge.
- Flags de performance JVM (Aikar) activables par serveur.
- Redémarrage automatique en cas de crash, avec distinction arrêt
  volontaire / crash.
- Confirmation avant d'envoyer une commande d'arrêt/redémarrage/reload,
  que ce soit via les boutons ou tapée directement dans la console.
- CLI headless (`mcmanager cli ...`) pour gérer une instance MCManager
  tournant sur un serveur distant sans navigateur.
- Utilisation d'une installation locale de `playit` déjà présente sur la
  machine, en plus du téléchargement automatique.
- Barre de progression pour la création de sauvegardes.
- Icône d'application dédiée, utilisée dans l'interface web, le favicon,
  et intégrée à l'exécutable Windows.
- Ouverture automatique du navigateur au lancement (désactivable).
- Plus d'options par serveur : arguments JVM additionnels, sauvegarde
  automatique, redémarrage automatique - éditables après création.

## [1.0.0] - 2026-08-18
### Réécriture complète en Rust
- Remplacement total de l'ancienne application Python/Tkinter par un backend
  Rust (Axum) + interface web, utilisable en local ou à distance.
- Support multi-loaders : Vanilla, Paper, Purpur, Spigot, Fabric, Forge, NeoForge.
- Récupération dynamique des versions disponibles (aucune version codée en dur).
- Marketplace intégré (API Modrinth) avec recherche, installation et détection
  de mises à jour par empreinte de fichier.
- Préréglages "un clic" (anti-cheat, essentiels, permissions, WorldEdit/FAWE...).
- Support des schematics WorldEdit / FastAsyncWorldEdit.
- Sauvegardes zip avec restauration et planification automatique.
- Statistiques par serveur (CPU, RAM, joueurs en ligne) sans plugin requis.
- Intégration playit.gg (téléchargement, démarrage, tutoriel intégré).
- Auto-mise à jour de l'application via les releases GitHub.
- Empaquetage : `.deb` (Linux), Nix flake + module NixOS (GLF OS...),
  build Windows portable + installateur Inno Setup.
- Licence changée pour MIT.

## [Historique pré-Rust]
- 4.0.0 et versions antérieures : application Python (customtkinter), voir
  l'historique Git pour le détail — non maintenue depuis la réécriture 1.0.0.


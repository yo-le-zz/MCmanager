use std::path::PathBuf;
use std::process::Stdio;

use anyhow::{Context, Result};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use uuid::Uuid;

use crate::state::{AppState, ServerRuntime};

pub async fn start_server(state: &AppState, id: Uuid) -> Result<()> {
    let entry = {
        let servers = state.servers.read().await;
        servers.get(&id).cloned().context("serveur introuvable")?
    };

    {
        let runtime = state.runtime.read().await;
        if let Some(rt) = runtime.get(&id) {
            if rt.running {
                anyhow::bail!("le serveur tourne deja");
            }
        }
    }

    let folder = PathBuf::from(&entry.folder);
    // L'EULA est un fichier propre à Java ; Bedrock n'en a pas.
    if entry.eula_accepted && !entry.loader.is_bedrock() {
        tokio::fs::write(folder.join("eula.txt"), "eula=true\n").await.ok();
    }

    let (mut cmd, hint) = build_command(&entry, &folder);
    cmd.current_dir(&folder);
    cmd.stdin(Stdio::piped());
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    cmd.kill_on_drop(false);

    let mut child = cmd.spawn().with_context(|| hint.clone())?;
    let stdin = child.stdin.take();
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let pid = child.id();

    {
        let mut runtime = state.runtime.write().await;
        let rt = runtime.entry(id).or_insert_with(ServerRuntime::default);
        rt.child = Some(child);
        rt.stdin = stdin;
        rt.running = true;
        rt.stopping = false;
        rt.started_at = Some(chrono::Utc::now());
        rt.pid = pid;
        rt.push_line("[MCManager] Demarrage du serveur...".to_string());
    }

    crate::history::record_boot_start(&state.data_dir, id).await;
    {
        let name = state.servers.read().await.get(&id).map(|e| e.name.clone()).unwrap_or_default();
        let st = state.clone();
        tokio::spawn(async move { crate::discord::notify(&st, crate::discord::Event::Started, Some(id), &name, "Le serveur est en cours de démarrage…", "The server is starting up…").await; });
    }

    if let Some(stdout) = stdout {
        spawn_reader(state.clone(), id, stdout);
    }
    if let Some(stderr) = stderr {
        spawn_reader(state.clone(), id, stderr);
    }

    spawn_watcher(state.clone(), id);
    spawn_idle_watcher(state.clone(), id);

    // Ce serveur doit repartir tout seul si MCManager s'arrête (mise à jour, redémarrage, coupure de courant).
    crate::resume::add(state, id).await;

    Ok(())
}

/// Commande de lancement selon le type de serveur : `java -jar` (Java, Nukkit), binaire natif (Bedrock officiel)
/// ou PHP (PocketMine-MP). Renvoie aussi le message d'aide à afficher si le lancement échoue.
pub fn build_command(entry: &crate::models::ServerEntry, folder: &std::path::Path) -> (Command, String) {
    use crate::models::Runtime;
    match entry.loader.runtime() {
        Runtime::Native => {
            let exe = folder.join(&entry.jar_name);
            #[cfg(unix)]
            {
                // Une archive extraite peut avoir perdu le bit exécutable (import, modèle, transfert).
                let _ = crate::bedrock_dl::make_executable(&exe);
            }
            let mut cmd = Command::new(&exe);
            // Linux : le serveur officiel charge ses bibliothèques depuis son propre dossier.
            cmd.env("LD_LIBRARY_PATH", folder);
            for arg in &entry.extra_args {
                cmd.arg(arg);
            }
            (cmd, format!("impossible de lancer {} (le serveur Bedrock officiel n'existe que pour x86_64 sous Linux et Windows)", entry.jar_name))
        }
        Runtime::Php => {
            let php = if entry.java_path.trim().is_empty() { "php" } else { entry.java_path.as_str() };
            let mut cmd = Command::new(php);
            cmd.arg(&entry.jar_name).arg("--no-wizard").arg("--disable-ansi");
            for arg in &entry.extra_args {
                cmd.arg(arg);
            }
            (cmd, "impossible de lancer PHP (PocketMine-MP exige PHP 8 avec l'extension pmmpthread : réinstallez le serveur pour télécharger le PHP officiel)".to_string())
        }
        Runtime::Java if crate::downloader::has_run_script(folder) && matches!(entry.loader, crate::models::Loader::Forge | crate::models::Loader::Neoforge) => {
            // Forge / NeoForge modernes : on lance le script généré par l'installeur (run.sh / run.bat), jamais server.jar.
            // Les réglages de MCManager (mémoire, drapeaux, arguments) passent par user_jvm_args.txt, que le script lit.
            let mut jvm_args = vec![format!("-Xms{}M", entry.xms_mb), format!("-Xmx{}M", entry.xmx_mb)];
            if entry.aikar_flags {
                jvm_args.extend(aikar_flags().into_iter().map(String::from));
            }
            jvm_args.extend(entry.extra_args.iter().cloned());
            let _ = crate::downloader::write_user_jvm_args(folder, &jvm_args);
            let mut cmd = if cfg!(windows) && folder.join("run.bat").is_file() {
                let _ = crate::downloader::strip_pause_from_run_bat(folder);
                let mut c = Command::new("cmd");
                c.arg("/C").arg("run.bat");
                c
            } else {
                let mut c = Command::new("sh");
                c.arg("run.sh");
                c
            };
            cmd.arg("nogui");
            // Le script appelle simplement « java » : on met le Java choisi dans MCManager en tête du PATH.
            apply_java_to_env(&mut cmd, &entry.java_path);
            (cmd, "impossible de lancer run.sh / run.bat (Java est-il installe ? verifiez le chemin Java dans les parametres)".to_string())
        }
        Runtime::Java => {
            let mut cmd = Command::new(&entry.java_path);
            cmd.arg(format!("-Xms{}M", entry.xms_mb)).arg(format!("-Xmx{}M", entry.xmx_mb));
            if entry.aikar_flags {
                for arg in aikar_flags() {
                    cmd.arg(arg);
                }
            }
            for arg in &entry.extra_args {
                cmd.arg(arg);
            }
            cmd.arg("-jar").arg(&entry.jar_name);
            // Nukkit n'a pas l'option « nogui » de Minecraft Java.
            if !entry.loader.is_bedrock() {
                cmd.arg("nogui");
            }
            (cmd, "impossible de demarrer Java (verifiez le chemin Java dans les parametres)".to_string())
        }
    }
}

/// Fait trouver au script de lancement le Java configuré : son dossier passe en tête du `PATH` et `JAVA_HOME`
/// est ajusté quand le chemin ressemble à `<jdk>/bin/java`. Un simple « java » (valeur par défaut) ne change rien.
fn apply_java_to_env(cmd: &mut Command, java_path: &str) {
    let p = std::path::Path::new(java_path);
    let Some(bin_dir) = p.parent().filter(|d| !d.as_os_str().is_empty()) else { return };
    let sep = if cfg!(windows) { ";" } else { ":" };
    let old = std::env::var("PATH").unwrap_or_default();
    cmd.env("PATH", format!("{}{sep}{old}", bin_dir.display()));
    if let Some(home) = bin_dir.parent() {
        if bin_dir.file_name().map(|n| n == "bin").unwrap_or(false) {
            cmd.env("JAVA_HOME", home);
        }
    }
}

/// Sensible default JVM flags for a smoother-running Paper/Purpur/Spigot
/// server (Aikar's flags, https://docs.papermc.io/paper/aikars-flags) -
/// mainly G1GC tuning that reduces GC-related lag spikes on larger servers.
fn aikar_flags() -> Vec<&'static str> {
    vec![
        "-XX:+UseG1GC",
        "-XX:+ParallelRefProcEnabled",
        "-XX:MaxGCPauseMillis=200",
        "-XX:+UnlockExperimentalVMOptions",
        "-XX:+DisableExplicitGC",
        "-XX:+AlwaysPreTouch",
        "-XX:G1NewSizePercent=30",
        "-XX:G1MaxNewSizePercent=40",
        "-XX:G1HeapRegionSize=8M",
        "-XX:G1ReservePercent=20",
        "-XX:G1HeapWastePercent=5",
        "-XX:G1MixedGCCountTarget=4",
        "-XX:InitiatingHeapOccupancyPercent=15",
        "-XX:G1MixedGCLiveThresholdPercent=90",
        "-XX:G1RSetUpdatingPauseTimePercent=5",
        "-XX:SurvivorRatio=32",
        "-XX:MaxTenuringThreshold=1",
    ]
}

fn spawn_reader<R: tokio::io::AsyncRead + Unpin + Send + 'static>(state: AppState, id: Uuid, reader: R) {
    tokio::spawn(async move {
        let mut lines = BufReader::new(reader).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            // Java : « Done (3.2s)! For help, type "help" » ; Bedrock officiel : « Server started. »
            if crate::bedrock::is_ready_line(&line) {
                let st = state.clone();
                tokio::spawn(async move {
                    let name = st.servers.read().await.get(&id).map(|e| e.name.clone()).unwrap_or_default();
                    crate::discord::notify(&st, crate::discord::Event::Ready, Some(id), &name, "Le serveur est prêt : les joueurs peuvent se connecter.", "The server is ready: players can connect.").await;
                });
            }
            let parsed = parse_join_leave(&line).or_else(|| crate::bedrock::parse_player_event(&line).map(|(n, j, _)| (n, j)));
            if let Some((player, joined)) = parsed {
                let state = state.clone();
                tokio::spawn(async move {
                    let name = state.servers.read().await.get(&id).map(|e| e.name.clone()).unwrap_or_default();
                    let verb = if joined { "a rejoint" } else { "a quitte" };
                    crate::discord::notify(
                        &state, if joined { crate::discord::Event::PlayerJoin } else { crate::discord::Event::PlayerLeave }, Some(id),
                        &name, &format!("**{player}** {verb} le serveur."),
                        &format!("**{player}** {} the server.", if joined { "joined" } else { "left" }),
                    ).await;
                    crate::ntfy::notify(
                        &state.http, &state.data_dir, crate::ntfy::Event::PlayerJoinLeave,
                        &format!("{name} : joueur {}", if joined { "connecte" } else { "deconnecte" }),
                        &format!("{player} {verb} {name}."),
                    ).await;
                });
            }
            let mut runtime = state.runtime.write().await;
            if let Some(rt) = runtime.get_mut(&id) {
                rt.push_line(line);
            }
        }
    });
}

/// Heuristic match on vanilla/Paper/Spigot/Purpur's standard log line
/// (`[HH:MM:SS] [Server thread/INFO]: PlayerName joined the game`) - good
/// enough for a notification, not meant to be a strict parser. Returns
/// `(player_name, true)` for a join, `(player_name, false)` for a leave.
fn parse_join_leave(line: &str) -> Option<(String, bool)> {
    let after_prefix = line.rsplit_once("]: ").map(|(_, rest)| rest).unwrap_or(line);
    if let Some(name) = after_prefix.strip_suffix(" joined the game") {
        if !name.is_empty() && !name.contains(' ') {
            return Some((name.to_string(), true));
        }
    }
    if let Some(name) = after_prefix.strip_suffix(" left the game") {
        if !name.is_empty() && !name.contains(' ') {
            return Some((name.to_string(), false));
        }
    }
    None
}

fn spawn_watcher(state: AppState, id: Uuid) {
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            let exited = {
                let mut runtime = state.runtime.write().await;
                let Some(rt) = runtime.get_mut(&id) else { break };
                let Some(child) = rt.child.as_mut() else { break };
                match child.try_wait() {
                    Ok(Some(status)) => {
                        rt.running = false;
                        rt.stdin = None;
                        rt.pid = None;
                        let intentional = rt.stopping;
                        rt.stopping = false;
                        rt.push_line(format!(
                            "[MCManager] Serveur arrete ({status}){}.",
                            if intentional { "" } else { " - arret inattendu" }
                        ));
                        Some(intentional)
                    }
                    Ok(None) => None,
                    Err(_) => break,
                }
            };

            let Some(intentional) = exited else { continue };
            crate::history::record_boot_end(&state.data_dir, id, !intentional).await;

            // Arrêt voulu : on ne le relancera pas au prochain démarrage de MCManager. Plantage sans redémarrage
            // automatique : idem (pas de relance surprise d'un serveur qui plantait). Sans effet pendant l'arrêt de MCManager.
            let keeps_running_intent = !intentional && state.servers.read().await.get(&id).map(|e| e.auto_restart).unwrap_or(false);
            if !keeps_running_intent {
                crate::resume::remove(&state, id).await;
            }

            if intentional {
                let name = state.servers.read().await.get(&id).map(|e| e.name.clone()).unwrap_or_default();
                crate::discord::notify(&state, crate::discord::Event::Stopped, Some(id), &name, "Le serveur a été arrêté.", "The server was stopped.").await;
                break;
            }

            let server_name = state.servers.read().await.get(&id).map(|e| e.name.clone()).unwrap_or_default();
            crate::discord::notify(&state, crate::discord::Event::Crash, Some(id), &server_name,
                "Le processus s'est terminé sans demande d'arrêt (crash, manque de mémoire, kill externe…). Utilisez le diagnostic de crash dans la Console.",
                "The process ended without a stop request (crash, out of memory, external kill…). Use the crash diagnosis in the Console.").await;
            crate::ntfy::notify(
                &state.http, &state.data_dir, crate::ntfy::Event::Crash,
                &format!("🔴 {server_name} s'est arrete de facon inattendue"),
                "Le processus s'est termine sans demande d'arret (crash, OOM, kill externe...). Utilisez le diagnostic de crash dans la Console pour identifier la cause.",
            ).await;

            // Unexpected exit (crash, OOM-killed, `kill -9` from outside...).
            // Auto-restart only if the user opted in for this server, after
            // a configurable delay (editable any time from Settings, even
            // after the server was created - not a fixed 5s anymore).
            let (auto_restart, delay_secs) = state.servers.read().await.get(&id)
                .map(|e| (e.auto_restart, e.auto_restart_delay_secs))
                .unwrap_or((false, 5));
            if auto_restart {
                {
                    let mut runtime = state.runtime.write().await;
                    if let Some(rt) = runtime.get_mut(&id) {
                        rt.push_line(format!("[MCManager] Redemarrage automatique dans {delay_secs}s (crash detecte)..."));
                    }
                }
                tokio::time::sleep(std::time::Duration::from_secs(delay_secs as u64)).await;
                if let Err(e) = start_server(&state, id).await {
                    let mut runtime = state.runtime.write().await;
                    if let Some(rt) = runtime.get_mut(&id) {
                        rt.push_line(format!("[MCManager] Echec du redemarrage automatique: {e}"));
                    }
                }
            }
            break;
        }
    });
}

/// Handles the two "hands-off maintenance" settings that run alongside a
/// live server: periodic scheduled restarts (memory-leak hygiene) and
/// auto-stop after a configurable stretch with zero players online. Both
/// are opt-in per server and editable from Settings at any time, including
/// after the server already exists.
///
/// Exits as soon as this start's session ends (server stopped, or a newer
/// start superseded it) - identified by comparing `started_at`, since a
/// fresh `start_server()` call always sets a new timestamp.
/// Best-effort detection of a Geyser install (any addon file whose name
/// contains "geyser", case-insensitive) - used to decide whether the sleep
/// listener should also bind the Bedrock/RakNet port. Not authoritative
/// (Geyser's actual configured port could differ from the 19132 default),
/// but a reasonable default for the common case.
fn has_geyser(entry: &crate::models::ServerEntry) -> bool {
    let dir = std::path::PathBuf::from(&entry.folder).join(entry.loader.addon_dir());
    let Ok(read) = std::fs::read_dir(&dir) else { return false };
    read.filter_map(|e| e.ok())
        .any(|e| e.file_name().to_string_lossy().to_lowercase().contains("geyser"))
}

fn spawn_idle_watcher(state: AppState, id: Uuid) {
    tokio::spawn(async move {
        let session_started_at = {
            let runtime = state.runtime.read().await;
            match runtime.get(&id).and_then(|rt| rt.started_at) {
                Some(t) => t,
                None => return,
            }
        };
        let mut empty_since: Option<chrono::DateTime<chrono::Utc>> = None;
        // Tracks which warning thresholds (in minutes-remaining) we've
        // already broadcast for this session, so the 30s poll loop doesn't
        // spam "5 minutes remaining" a dozen times in a row.
        let mut warned_marks: std::collections::HashSet<i64> = std::collections::HashSet::new();

        loop {
            tokio::time::sleep(std::time::Duration::from_secs(30)).await;

            let (still_this_session, entry) = {
                let runtime = state.runtime.read().await;
                let Some(rt) = runtime.get(&id) else { break };
                if !rt.running || rt.started_at != Some(session_started_at) {
                    (false, None)
                } else {
                    (true, state.servers.read().await.get(&id).cloned())
                }
            };
            if !still_this_session {
                break;
            }
            let Some(entry) = entry else { break };

            // Scheduled restart: give players a heads-up, then a graceful
            // `stop` (the crash-restart path in spawn_watcher picks it back
            // up automatically since this is a clean, non-"stopping" exit
            // only if auto_restart is also on - otherwise we restart it
            // ourselves directly here).
            if let Some(minutes) = entry.scheduled_restart_minutes {
                let elapsed = chrono::Utc::now().signed_duration_since(session_started_at);
                let remaining = minutes as i64 - elapsed.num_minutes();

                for mark in [5i64, 1] {
                    if remaining == mark && warned_marks.insert(mark) {
                        let _ = send_command(&state, id, &format!(
                            "say [MCManager] Redemarrage programme du serveur dans {mark} minute{}.",
                            if mark > 1 { "s" } else { "" }
                        )).await;
                    }
                }

                if elapsed.num_minutes() >= minutes as i64 {
                    {
                        let mut runtime = state.runtime.write().await;
                        if let Some(rt) = runtime.get_mut(&id) {
                            rt.push_line("[MCManager] Redemarrage programme du serveur...".to_string());
                        }
                    }
                    crate::discord::notify(&state, crate::discord::Event::ScheduledRestart, Some(id), &entry.name, "Redémarrage programmé en cours (maintenance régulière).", "Scheduled restart in progress (regular maintenance).").await;
                    crate::ntfy::notify(
                        &state.http, &state.data_dir, crate::ntfy::Event::ScheduledRestart,
                        &format!("🔄 {} : redemarrage programme", entry.name),
                        "Redemarrage programme en cours (maintenance reguliere configuree dans Parametres).",
                    ).await;
                    let _ = stop_server(&state, id, false).await;
                    // Wait for the clean shutdown to finish, then start a
                    // fresh session (bounded wait so a stuck shutdown can't
                    // hang this task forever).
                    for _ in 0..60 {
                        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                        let running = state.runtime.read().await.get(&id).map(|rt| rt.running).unwrap_or(false);
                        if !running {
                            break;
                        }
                    }
                    let _ = start_server(&state, id).await;
                    break; // the new start_server() call spawns its own idle watcher
                }
            }

            // Auto-stop when empty.
            if let Some(minutes) = entry.stop_when_empty_minutes {
                match crate::stats::ping_entry(&entry).await {
                    Ok((Some(0), _, _)) => {
                        let since = *empty_since.get_or_insert_with(chrono::Utc::now);
                        let idle_minutes = chrono::Utc::now().signed_duration_since(since).num_minutes();
                        if idle_minutes >= minutes as i64 {
                            {
                                let mut runtime = state.runtime.write().await;
                                if let Some(rt) = runtime.get_mut(&id) {
                                    rt.push_line(format!("[MCManager] Aucun joueur depuis {minutes} min - arret automatique."));
                                }
                            }
                            crate::discord::notify(&state, crate::discord::Event::AutoStop, Some(id), &entry.name, &format!("Aucun joueur depuis {minutes} minutes : serveur arrêté automatiquement."), &format!("No players for {minutes} minutes: server stopped automatically.")).await;
                            crate::ntfy::notify(
                                &state.http, &state.data_dir, crate::ntfy::Event::AutoStop,
                                &format!("⏸ {} : arret automatique", entry.name),
                                &format!("Aucun joueur connecte depuis {minutes} minutes - serveur arrete automatiquement."),
                            ).await;
                            let _ = stop_server(&state, id, false).await;

                            if entry.dynamic_server {
                                // Wait for the real port to actually free up
                                // before the sleeper tries to bind it.
                                for _ in 0..60 {
                                    tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                                    if !state.runtime.read().await.get(&id).map(|rt| rt.running).unwrap_or(false) {
                                        break;
                                    }
                                }
                                // Un serveur Bedrock (natif, PocketMine, Nukkit) n'écoute qu'en UDP sur son port ; un serveur Java
                                // écoute en TCP, plus en UDP sur 19132 s'il a Geyser.
                                let (java_port, bedrock_port) = if entry.loader.is_bedrock() {
                                    (None, Some(entry.port))
                                } else {
                                    (Some(entry.port), has_geyser(&entry).then_some(19132))
                                };
                                let motd = format!("§b💤 {} - en veille, rejoignez pour la reveiller", entry.name);
                                tokio::spawn(crate::sleeper::run(state.clone(), id, motd, java_port, bedrock_port));
                            }
                            break;
                        }
                    }
                    _ => {
                        // Players present, or we couldn't reach the status
                        // port (server still booting) - reset the timer
                        // either way, we only want *confirmed* emptiness.
                        empty_since = None;
                    }
                }
            }
        }
    });
}

pub async fn stop_server(state: &AppState, id: Uuid, force: bool) -> Result<()> {
    let mut runtime = state.runtime.write().await;
    let rt = runtime.get_mut(&id).context("serveur non demarre")?;
    if !rt.running {
        anyhow::bail!("le serveur n'est pas en cours d'execution");
    }
    rt.stopping = true;
    if force {
        if let Some(child) = rt.child.as_mut() {
            child.start_kill().ok();
        }
    } else {
        rt.send_command("stop").await?;
    }
    Ok(())
}

pub async fn send_command(state: &AppState, id: Uuid, cmd: &str) -> Result<()> {
    let mut runtime = state.runtime.write().await;
    let rt = runtime.get_mut(&id).context("serveur non demarre")?;
    // Keep the intentional/crash distinction correct even when "stop" is
    // typed directly into the console instead of using the Stop button.
    let lowered = cmd.trim().to_ascii_lowercase();
    if matches!(lowered.as_str(), "stop" | "end" | "shutdown") {
        rt.stopping = true;
    }
    rt.push_line(format!("> {cmd}"));
    rt.send_command(cmd).await
}

pub async fn clear_console(state: &AppState, id: Uuid) -> Result<()> {
    let mut runtime = state.runtime.write().await;
    let rt = runtime.entry(id).or_insert_with(ServerRuntime::default);
    rt.backlog.clear();
    Ok(())
}

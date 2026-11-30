use std::process::Stdio;

use anyhow::{Context, Result};
use serde_json::Value;
use tokio::io::AsyncBufReadExt;
use tokio::process::Command;

use crate::state::AppState;

const RELEASES_API: &str = "https://api.github.com/repos/playit-cloud/playit-agent/releases/latest";

fn asset_name_for_platform() -> &'static str {
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    { "playit-linux-amd64" }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    { "playit-linux-aarch64" }
    #[cfg(target_os = "windows")]
    { "playit-windows-x86_64.exe" }
    #[cfg(target_os = "macos")]
    { "playit-darwin-universal" }
    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    { "playit-linux-amd64" }
}

/// Downloads the latest playit-agent binary for the current platform and makes it executable.
pub async fn download_agent(state: &AppState) -> Result<String> {
    let releases: Value = state.http.get(RELEASES_API).send().await?.json().await?;
    let assets = releases["assets"].as_array().context("aucune release playit-agent trouvee")?;
    let wanted = asset_name_for_platform();
    let asset = assets.iter().find(|a| a["name"].as_str().unwrap_or_default().contains(wanted))
        .or_else(|| assets.first())
        .context("aucun binaire playit-agent compatible trouve")?;
    let url = asset["browser_download_url"].as_str().context("url de telechargement manquante")?;
    let name = asset["name"].as_str().unwrap_or("playit-agent");

    let bin_dir = state.data_dir.join("bin");
    tokio::fs::create_dir_all(&bin_dir).await?;
    let dest = bin_dir.join(name);
    let bytes = state.http.get(url).send().await?.error_for_status()?.bytes().await?;
    tokio::fs::write(&dest, &bytes).await?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = tokio::fs::metadata(&dest).await?.permissions();
        perms.set_mode(0o755);
        tokio::fs::set_permissions(&dest, perms).await?;
    }

    let path_str = dest.to_string_lossy().to_string();
    {
        let mut cfg = state.config.write().await;
        cfg.playit_path = Some(path_str.clone());
    }
    crate::state::save_config(state).await?;
    Ok(path_str)
}

pub async fn start_agent(state: &AppState) -> Result<()> {
    let path = {
        let cfg = state.config.read().await;
        cfg.playit_path.clone().context("playit-agent n'est pas installe (telechargez-le d'abord)")?
    };
    {
        let child_guard = state.playit_child.read().await;
        if child_guard.is_some() {
            anyhow::bail!("playit-agent tourne deja");
        }
    }

    // Fresh run: don't mix a previous session's output with this one.
    {
        let mut backlog = state.playit_backlog.write().await;
        backlog.clear();
    }

    // Depuis la 0.15 l'agent affiche par défaut une interface de terminal (couleurs, curseur, écran redessiné) :
    // illisible dans une console web. `--stdout` demande de vrais journaux, ligne par ligne. Une très ancienne
    // version qui ne connaît pas l'option est relancée sans (elle écrit déjà du texte simple).
    let mut child = spawn_agent(&path, true)?;
    if let Ok(Ok(status)) = tokio::time::timeout(std::time::Duration::from_millis(1500), child.wait()).await {
        if !status.success() {
            let mut err = String::new();
            if let Some(mut e) = child.stderr.take() {
                use tokio::io::AsyncReadExt;
                let _ = tokio::time::timeout(std::time::Duration::from_millis(300), e.read_to_string(&mut err)).await;
            }
            if looks_like_unknown_flag(&err) {
                child = spawn_agent(&path, false)?;
            } else {
                for l in err.lines() {
                    push_backlog(state, &clean_line(l)).await;
                }
                anyhow::bail!("playit-agent s'est arrete immediatement ({status}) : {}", err.trim());
            }
        }
    }
    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    {
        let mut guard = state.playit_child.write().await;
        *guard = Some(child);
    }

    if let Some(out) = stdout {
        spawn_line_reader(state.clone(), out);
    }
    if let Some(err) = stderr {
        spawn_line_reader(state.clone(), err);
    }

    Ok(())
}

fn spawn_agent(path: &str, plain_logs: bool) -> Result<tokio::process::Child> {
    let mut cmd = Command::new(path);
    if plain_logs {
        cmd.arg("--stdout");
    }
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    cmd.stdin(Stdio::null());
    // Pas de terminal : certains programmes désactivent ainsi leurs couleurs.
    cmd.env("NO_COLOR", "1").env("TERM", "dumb");
    cmd.kill_on_drop(true);
    cmd.spawn().context("impossible de lancer playit-agent")
}

fn looks_like_unknown_flag(stderr: &str) -> bool {
    let l = stderr.to_ascii_lowercase();
    l.contains("unexpected argument") || l.contains("unrecognized") || l.contains("unknown option") || l.contains("unknown argument")
}

fn spawn_line_reader<R: tokio::io::AsyncRead + Unpin + Send + 'static>(state: AppState, reader: R) {
    tokio::spawn(async move {
        let mut lines = tokio::io::BufReader::new(reader).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let line = clean_line(&line);
            if line.is_empty() {
                continue;
            }
            push_backlog(&state, &line).await;
            let _ = state.playit_tx.send(line);
        }
    });
}

/// Retire les séquences d'échappement ANSI (couleurs, déplacements du curseur, effacement d'écran), les retours
/// chariot et les caractères de contrôle : ce qui reste est du texte simple, tel qu'on le lirait dans un journal.
pub fn strip_ansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            match chars.peek() {
                // CSI : ESC [ paramètres... octet final (0x40..=0x7E)
                Some('[') => {
                    chars.next();
                    for n in chars.by_ref() {
                        if ('\u{40}'..='\u{7e}').contains(&n) { break; }
                    }
                }
                // OSC : ESC ] ... BEL ou ESC \
                Some(']') => {
                    chars.next();
                    while let Some(n) = chars.next() {
                        if n == '\u{7}' { break; }
                        if n == '\u{1b}' { chars.next(); break; }
                    }
                }
                // Autres séquences à deux caractères (ESC ( B, ESC 7...) : on retire le caractère suivant.
                Some(_) => { chars.next(); }
                None => {}
            }
        } else if c == '\t' || !c.is_control() {
            out.push(c);
        }
    }
    out
}

fn clean_line(line: &str) -> String {
    // Un « \r » au milieu d'une ligne = l'agent a réécrit la ligne : on garde la dernière version.
    let last = line.rsplit('\r').find(|p| !p.trim().is_empty()).unwrap_or("");
    strip_ansi(last).trim_end().to_string()
}

/// Ce que l'interface affiche proprement au-dessus du journal : lien de réclamation et adresses publiques.
#[derive(Debug, Default, PartialEq, Eq, serde::Serialize)]
pub struct PlayitInfo {
    pub claim_url: Option<String>,
    pub addresses: Vec<String>,
}

const PUBLIC_SUFFIXES: [&str; 6] = [".playit.gg", ".joinmc.link", ".ply.gg", ".gl.at.ply.gg", ".at.ply.gg", ".playit.plus"];

pub fn extract_info(lines: &[String]) -> PlayitInfo {
    let mut info = PlayitInfo::default();
    for line in lines {
        for raw in line.split_whitespace() {
            let tok = raw.trim_matches(|c: char| matches!(c, '"' | '\'' | ',' | ';' | '(' | ')' | '[' | ']' | '<' | '>'));
            if tok.starts_with("https://playit.gg/claim/") || tok.starts_with("https://playit.gg/mc/") {
                // La dernière URL de réclamation affichée est la bonne (un code expire et est renouvelé).
                info.claim_url = Some(tok.trim_end_matches(|c: char| matches!(c, '.' | ':')).to_string());
                continue;
            }
            let host = tok.trim_start_matches("https://").trim_start_matches("http://").trim_end_matches('.');
            let hostname = host.split(':').next().unwrap_or("");
            if hostname.contains('.') && PUBLIC_SUFFIXES.iter().any(|s| hostname.ends_with(s)) && !hostname.starts_with("playit.gg") && !hostname.starts_with("api.") {
                let host = host.to_string();
                if !info.addresses.contains(&host) {
                    info.addresses.push(host);
                }
            }
        }
    }
    info
}

/// Cap kept in sync with `state::CONSOLE_BACKLOG` used for per-server consoles.
const PLAYIT_BACKLOG_CAP: usize = 500;

async fn push_backlog(state: &AppState, line: &str) {
    let mut backlog = state.playit_backlog.write().await;
    backlog.push(line.to_string());
    if backlog.len() > PLAYIT_BACKLOG_CAP {
        let excess = backlog.len() - PLAYIT_BACKLOG_CAP;
        backlog.drain(0..excess);
    }
}

pub async fn stop_agent(state: &AppState) -> Result<()> {
    let mut guard = state.playit_child.write().await;
    if let Some(child) = guard.as_mut() {
        child.start_kill().ok();
    }
    *guard = None;
    Ok(())
}

pub async fn status(state: &AppState) -> (bool, Option<String>) {
    // Un agent qui s'est arrêté seul (crash, secret refusé) ne doit pas rester affiché « en cours d'exécution ».
    {
        let mut guard = state.playit_child.write().await;
        if let Some(child) = guard.as_mut() {
            if matches!(child.try_wait(), Ok(Some(_))) {
                *guard = None;
            }
        }
    }
    let running = state.playit_child.read().await.is_some();
    let path = state.config.read().await.playit_path.clone();
    (running, path)
}

/// Lien de réclamation et adresses publiques repérés dans le journal courant.
pub async fn info(state: &AppState) -> PlayitInfo {
    extract_info(&state.playit_backlog.read().await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ansi_sequences_are_removed() {
        assert_eq!(strip_ansi("\u{1b}[31mErreur\u{1b}[0m : rien"), "Erreur : rien");
        assert_eq!(strip_ansi("\u{1b}[2J\u{1b}[1;1Htexte"), "texte");
        assert_eq!(strip_ansi("\u{1b}]0;titre\u{7}ok"), "ok");
        assert_eq!(strip_ansi("a\u{0}b\u{7}c"), "abc");
        assert_eq!(clean_line("ancien\rnouveau\u{1b}[0m"), "nouveau");
    }

    #[test]
    fn claim_url_and_addresses_are_found() {
        let log = vec![
            "\u{1b}[0m".to_string(),
            "Visit https://playit.gg/claim/abc123def to setup the agent".to_string(),
            "tunnel ready: mon-serveur.gl.joinmc.link:25565 -> 127.0.0.1:25565".to_string(),
            "Visit https://playit.gg/claim/zzz999.".to_string(),
            "dial https://api.playit.gg/agent/routing".to_string(),
        ];
        let info = extract_info(&log);
        assert_eq!(info.claim_url.as_deref(), Some("https://playit.gg/claim/zzz999"), "la dernière URL de réclamation");
        assert_eq!(info.addresses, vec!["mon-serveur.gl.joinmc.link:25565".to_string()]);
    }

    #[test]
    fn unknown_flag_detection() {
        assert!(looks_like_unknown_flag("error: unexpected argument '--stdout' found"));
        assert!(!looks_like_unknown_flag("connection refused"));
    }
}

/// Looks for a playit-agent already installed on this machine (e.g. via the
/// official one-line install script, a distro package, or `cargo install
/// playit-cli`) instead of always downloading MCManager's own copy. Checks
/// `PATH` first, then a few common install locations.
pub async fn detect_local() -> Option<String> {
    let which_cmd = if cfg!(target_os = "windows") { "where" } else { "which" };
    let bin_name = if cfg!(target_os = "windows") { "playit.exe" } else { "playit" };
    if let Ok(out) = tokio::process::Command::new(which_cmd).arg(bin_name).output().await {
        if out.status.success() {
            if let Some(first) = String::from_utf8_lossy(&out.stdout).lines().next() {
                let p = first.trim();
                if !p.is_empty() {
                    return Some(p.to_string());
                }
            }
        }
    }

    let mut candidates = vec![
        std::path::PathBuf::from("/usr/local/bin/playit"),
        std::path::PathBuf::from("/usr/bin/playit"),
        std::path::PathBuf::from("/opt/homebrew/bin/playit"),
    ];
    if let Some(home) = dirs::home_dir() {
        candidates.push(home.join(".local/bin/playit"));
        candidates.push(home.join(".cargo/bin/playit"));
    }
    candidates.into_iter().find(|c| c.exists()).map(|c| c.to_string_lossy().to_string())
}

/// Detects a local playit-agent and, if found, adopts it as the configured
/// binary (instead of MCManager's own downloaded copy).
pub async fn use_local(state: &AppState) -> Result<Option<String>> {
    let Some(path) = detect_local().await else { return Ok(None) };
    {
        let mut cfg = state.config.write().await;
        cfg.playit_path = Some(path.clone());
    }
    crate::state::save_config(state).await?;
    Ok(Some(path))
}

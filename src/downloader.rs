use std::path::Path;

use anyhow::{anyhow, Context, Result};
use serde_json::Value;
use tokio::io::AsyncWriteExt;

use crate::models::Loader;

const MOJANG_MANIFEST: &str = "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json";
// PaperMC retired the old api.papermc.io/v2 downloads API on 2026-07-01 in
// favor of "Fill" v3. Paper, Folia, Velocity and Waterfall all moved to this
// new domain/schema - see https://docs.papermc.io/misc/downloads-service/
const PAPER_FILL_API: &str = "https://fill.papermc.io/v3";
const PURPUR_API: &str = "https://api.purpurmc.org/v2";
const FABRIC_META: &str = "https://meta.fabricmc.net/v2";
const QUILT_META: &str = "https://meta.quiltmc.org/v3";
const FORGE_MAVEN: &str = "https://maven.minecraftforge.net/net/minecraftforge/forge";
const FORGE_METADATA: &str = "https://files.minecraftforge.net/net/minecraftforge/forge/maven-metadata.json";
const NEOFORGE_MAVEN: &str = "https://maven.neoforged.net/releases/net/neoforged/neoforge";

/// Sorts version strings like "1.21.10" newest-first without relying on JSON
/// object key order (not guaranteed by serde_json unless preserve_order is
/// enabled, which we don't do to keep the dependency tree small).
fn sort_versions_desc(versions: &mut [String]) {
    fn key(v: &str) -> Vec<i64> {
        v.split(['.', '-'])
            .map(|p| p.chars().take_while(|c| c.is_ascii_digit()).collect::<String>())
            .map(|p| p.parse::<i64>().unwrap_or(0))
            .collect()
    }
    versions.sort_by(|a, b| key(b).cmp(&key(a)));
}

/// Returns the list of Minecraft versions available for a given loader, newest first.
pub async fn list_versions(client: &reqwest::Client, loader: Loader) -> Result<Vec<String>> {
    match loader {
        Loader::Bedrock | Loader::Bedrockpreview | Loader::Pocketmine | Loader::Nukkit => crate::bedrock_dl::list_versions(client, loader).await,
        Loader::Vanilla | Loader::Forge | Loader::Neoforge => {
            let manifest: Value = client.get(MOJANG_MANIFEST).send().await?.json().await?;
            let versions = manifest["versions"]
                .as_array()
                .cloned()
                .unwrap_or_default()
                .into_iter()
                .filter(|v| v["type"] == "release")
                .filter_map(|v| v["id"].as_str().map(String::from))
                .collect();
            Ok(versions)
        }
        Loader::Paper => {
            let data: Value = client.get(format!("{PAPER_FILL_API}/projects/paper")).send().await?.json().await?;
            let mut versions: Vec<String> = data["versions"].as_object()
                .map(|groups| groups.values().flat_map(|arr| {
                    arr.as_array().cloned().unwrap_or_default().into_iter().filter_map(|v| v.as_str().map(String::from))
                }).collect())
                .unwrap_or_default();
            sort_versions_desc(&mut versions);
            Ok(versions)
        }
        Loader::Purpur => {
            let data: Value = client.get(format!("{PURPUR_API}/purpur")).send().await?.json().await?;
            let mut versions: Vec<String> = data["versions"].as_array().cloned().unwrap_or_default()
                .into_iter().filter_map(|v| v.as_str().map(String::from)).collect();
            versions.reverse();
            Ok(versions)
        }
        Loader::Spigot => {
            // Spigot has no public version API (BuildTools compiles locally); reuse Mojang's list.
            let manifest: Value = client.get(MOJANG_MANIFEST).send().await?.json().await?;
            let versions = manifest["versions"].as_array().cloned().unwrap_or_default()
                .into_iter().filter(|v| v["type"] == "release")
                .filter_map(|v| v["id"].as_str().map(String::from)).collect();
            Ok(versions)
        }
        Loader::Fabric => {
            let data: Value = client.get(format!("{FABRIC_META}/versions/game")).send().await?.json().await?;
            let versions = data.as_array().cloned().unwrap_or_default()
                .into_iter().filter(|v| v["stable"].as_bool().unwrap_or(false))
                .filter_map(|v| v["version"].as_str().map(String::from)).collect();
            Ok(versions)
        }
        Loader::Quilt => {
            let data: Value = client.get(format!("{QUILT_META}/versions/game")).send().await?.json().await?;
            let versions = data.as_array().cloned().unwrap_or_default()
                .into_iter().filter(|v| v["stable"].as_bool().unwrap_or(false))
                .filter_map(|v| v["version"].as_str().map(String::from)).collect();
            Ok(versions)
        }
    }
}

/// A single installable build/loader-version for a Minecraft version, shown
/// in the "advanced" build picker in the UI (e.g. Paper build #48, channel
/// STABLE). `value` is what callers should pass back as `loader_version`.
#[derive(Debug, Clone, serde::Serialize)]
pub struct BuildOption {
    pub value: String,
    pub label: String,
}

/// Lists installable builds for a given loader + Minecraft version, newest
/// first, so the UI can offer a "choose a specific build" option instead of
/// always taking the latest.
pub async fn list_builds(client: &reqwest::Client, loader: Loader, mc_version: &str) -> Result<Vec<BuildOption>> {
    match loader {
        Loader::Paper => {
            let builds: Value = client.get(format!("{PAPER_FILL_API}/projects/paper/versions/{mc_version}/builds")).send().await?.json().await?;
            let mut out: Vec<BuildOption> = builds.as_array().cloned().unwrap_or_default().into_iter().filter_map(|b| {
                let id = b["id"].as_i64()?;
                let channel = b["channel"].as_str().unwrap_or("?").to_string();
                Some(BuildOption { value: id.to_string(), label: format!("Build {id} ({channel})") })
            }).collect();
            out.reverse();
            Ok(out)
        }
        Loader::Purpur => {
            let data: Value = client.get(format!("{PURPUR_API}/purpur/{mc_version}")).send().await?.json().await?;
            let mut out: Vec<BuildOption> = data["builds"]["all"].as_array().cloned().unwrap_or_default()
                .into_iter().filter_map(|b| b.as_str().map(|s| BuildOption { value: s.to_string(), label: format!("Build {s}") })).collect();
            out.reverse();
            Ok(out)
        }
        Loader::Fabric => {
            let loaders: Value = client.get(format!("{FABRIC_META}/versions/loader/{mc_version}")).send().await?.json().await?;
            Ok(loaders.as_array().cloned().unwrap_or_default().into_iter().filter_map(|v| {
                let ver = v["loader"]["version"].as_str()?.to_string();
                Some(BuildOption { value: ver.clone(), label: format!("Loader {ver}") })
            }).collect())
        }
        Loader::Quilt => {
            let loaders: Value = client.get(format!("{QUILT_META}/versions/loader/{mc_version}")).send().await?.json().await?;
            Ok(loaders.as_array().cloned().unwrap_or_default().into_iter().filter_map(|v| {
                let ver = v["loader"]["version"].as_str()?.to_string();
                Some(BuildOption { value: ver.clone(), label: format!("Loader {ver}") })
            }).collect())
        }
        Loader::Forge => {
            let data: Value = client.get(FORGE_METADATA).send().await?.json().await?;
            let versions = data[mc_version].as_array().cloned().unwrap_or_default();
            let mut out: Vec<BuildOption> = versions.into_iter().filter_map(|v| {
                let full = v.as_str()?;
                let short = full.trim_start_matches(&format!("{mc_version}-")).to_string();
                Some(BuildOption { value: short.clone(), label: short })
            }).collect();
            out.reverse();
            Ok(out)
        }
        Loader::Neoforge => {
            let xml = client.get(format!("{NEOFORGE_MAVEN}/maven-metadata.xml")).send().await?.text().await?;
            let mut out: Vec<BuildOption> = neoforge_versions_for(&xml, mc_version).into_iter()
                .map(|v| BuildOption { label: v.clone(), value: v }).collect();
            out.reverse();
            Ok(out)
        }
        _ => Ok(vec![]),
    }
}

pub struct DownloadResult {
    pub jar_name: String,
    pub loader_version: Option<String>,
    /// Exécutable de lancement à enregistrer (PHP téléchargé pour PocketMine-MP) ; `None` = garder celui fourni.
    pub runtime_path: Option<String>,
}

/// Downloads (and for Forge/NeoForge, runs the installer for) the requested server
/// into `folder`. Returns the resulting jar filename to launch.
pub async fn setup_server(
    client: &reqwest::Client,
    loader: Loader,
    mc_version: &str,
    loader_version: Option<&str>,
    folder: &Path,
    java_path: &str,
) -> Result<DownloadResult> {
    tokio::fs::create_dir_all(folder).await?;
    match loader {
        Loader::Bedrock | Loader::Bedrockpreview | Loader::Pocketmine | Loader::Nukkit => {
            // `java_path` sert de « runtime » : indication de PHP pour PocketMine-MP (ignoré par le serveur officiel).
            let i = crate::bedrock_dl::setup(client, loader, mc_version, folder, java_path).await?;
            Ok(DownloadResult { jar_name: i.jar_name, loader_version: i.loader_version, runtime_path: i.runtime_path })
        }
        Loader::Vanilla => download_vanilla(client, mc_version, folder).await,
        Loader::Paper => download_paper(client, mc_version, loader_version, folder).await,
        Loader::Purpur => download_purpur(client, mc_version, loader_version, folder).await,
        Loader::Spigot => Err(anyhow!(
            "Spigot ne fournit pas de jar precompile officiel (BuildTools requis). Utilisez Paper ou Purpur, compatibles avec les plugins Spigot."
        )),
        Loader::Fabric => download_fabric(client, mc_version, loader_version, folder).await,
        Loader::Quilt => download_quilt(client, mc_version, loader_version, folder).await,
        Loader::Forge => download_forge(client, mc_version, loader_version, folder, java_path).await,
        Loader::Neoforge => download_neoforge(client, mc_version, loader_version, folder, java_path).await,
    }
}

async fn save_stream(client: &reqwest::Client, url: &str, dest: &Path) -> Result<()> {
    let resp = client.get(url).send().await?.error_for_status()?;
    let bytes = resp.bytes().await?;
    let mut file = tokio::fs::File::create(dest).await?;
    file.write_all(&bytes).await?;
    Ok(())
}

async fn download_vanilla(client: &reqwest::Client, mc_version: &str, folder: &Path) -> Result<DownloadResult> {
    let manifest: Value = client.get(MOJANG_MANIFEST).send().await?.json().await?;
    let entry = manifest["versions"].as_array().unwrap_or(&vec![]).iter()
        .find(|v| v["id"] == mc_version)
        .cloned()
        .context("version Minecraft introuvable")?;
    let version_url = entry["url"].as_str().context("url de version manquante")?;
    let version_data: Value = client.get(version_url).send().await?.json().await?;
    let jar_url = version_data["downloads"]["server"]["url"].as_str()
        .context("cette version n'a pas de jar serveur (trop ancienne ?)")?;
    let dest = folder.join("server.jar");
    save_stream(client, jar_url, &dest).await?;
    Ok(DownloadResult { jar_name: "server.jar".into(), loader_version: None, runtime_path: None })
}

/// Picks a build from a Paper Fill v3 `/builds` response. `wanted` may be a
/// specific build id ("48"), a channel name ("STABLE"/"BETA"/"ALPHA"), or
/// None (defaults to the newest STABLE build, falling back to the newest
/// build of any channel if this version never got a stable one yet).
fn pick_paper_build<'a>(builds: &'a [Value], wanted: Option<&str>) -> Option<&'a Value> {
    if let Some(w) = wanted {
        if let Ok(id) = w.parse::<i64>() {
            if let Some(b) = builds.iter().find(|b| b["id"].as_i64() == Some(id)) {
                return Some(b);
            }
        }
        let upper = w.to_uppercase();
        if let Some(b) = builds.iter().find(|b| b["channel"].as_str().unwrap_or("") == upper) {
            return Some(b);
        }
    }
    builds.iter().find(|b| b["channel"].as_str().unwrap_or("") == "STABLE")
        .or_else(|| builds.last())
}

async fn download_paper(client: &reqwest::Client, mc_version: &str, loader_version: Option<&str>, folder: &Path) -> Result<DownloadResult> {
    let builds: Value = client.get(format!("{PAPER_FILL_API}/projects/paper/versions/{mc_version}/builds")).send().await?.json().await?;
    let builds_arr = builds.as_array().cloned().context("reponse Fill API inattendue (aucun build pour cette version)")?;
    let build = pick_paper_build(&builds_arr, loader_version).context("aucun build Paper disponible pour cette version")?;
    let build_id = build["id"].as_i64().context("build id manquant")?;
    let download = &build["downloads"]["server:default"];
    let jar_url = download["url"].as_str().context("url de telechargement manquante dans la reponse Fill API")?;
    let dest = folder.join("server.jar");
    save_stream(client, jar_url, &dest).await?;
    Ok(DownloadResult { jar_name: "server.jar".into(), loader_version: Some(build_id.to_string()), runtime_path: None })
}

async fn download_purpur(client: &reqwest::Client, mc_version: &str, loader_version: Option<&str>, folder: &Path) -> Result<DownloadResult> {
    let build = loader_version.unwrap_or("latest");
    let url = format!("{PURPUR_API}/purpur/{mc_version}/{build}/download");
    let dest = folder.join("server.jar");
    save_stream(client, &url, &dest).await?;
    Ok(DownloadResult { jar_name: "server.jar".into(), loader_version: Some(build.to_string()), runtime_path: None })
}

async fn download_fabric(client: &reqwest::Client, mc_version: &str, loader_version: Option<&str>, folder: &Path) -> Result<DownloadResult> {
    let loader_ver = match loader_version {
        Some(v) => v.to_string(),
        None => {
            let loaders: Value = client.get(format!("{FABRIC_META}/versions/loader/{mc_version}")).send().await?.json().await?;
            loaders.as_array().and_then(|a| a.first()).and_then(|v| v["loader"]["version"].as_str())
                .context("aucun loader Fabric pour cette version")?.to_string()
        }
    };
    let installers: Value = client.get(format!("{FABRIC_META}/versions/installer")).send().await?.json().await?;
    let installer_ver = installers.as_array().and_then(|a| a.first()).and_then(|v| v["version"].as_str())
        .context("aucune version d'installeur Fabric disponible")?.to_string();
    let url = format!("{FABRIC_META}/versions/loader/{mc_version}/{loader_ver}/{installer_ver}/server/jar");
    let dest = folder.join("server.jar");
    save_stream(client, &url, &dest).await?;
    Ok(DownloadResult { jar_name: "server.jar".into(), loader_version: Some(loader_ver), runtime_path: None })
}

async fn download_quilt(client: &reqwest::Client, mc_version: &str, loader_version: Option<&str>, folder: &Path) -> Result<DownloadResult> {
    let loader_ver = match loader_version {
        Some(v) => v.to_string(),
        None => {
            let loaders: Value = client.get(format!("{QUILT_META}/versions/loader/{mc_version}")).send().await?.json().await?;
            loaders.as_array().and_then(|a| a.first()).and_then(|v| v["loader"]["version"].as_str())
                .context("aucun loader Quilt pour cette version")?.to_string()
        }
    };
    let installers: Value = client.get(format!("{QUILT_META}/versions/installer")).send().await?.json().await?;
    let installer_ver = installers.as_array().and_then(|a| a.first()).and_then(|v| v["version"].as_str())
        .context("aucune version d'installeur Quilt disponible")?.to_string();
    let url = format!("{QUILT_META}/versions/loader/{mc_version}/{loader_ver}/{installer_ver}/server/jar");
    let dest = folder.join("server.jar");
    save_stream(client, &url, &dest).await?;
    Ok(DownloadResult { jar_name: "server.jar".into(), loader_version: Some(loader_ver), runtime_path: None })
}

async fn latest_forge_version(client: &reqwest::Client, mc_version: &str) -> Result<String> {
    let data: Value = client.get(FORGE_METADATA).send().await?.json().await?;
    let versions = data[mc_version].as_array().context("aucune version Forge pour cette version de Minecraft")?;
    let last = versions.last().and_then(|v| v.as_str()).context("liste de versions Forge vide")?;
    // maven-metadata.json values look like "1.20.1-47.2.0"; strip the mc prefix.
    Ok(last.trim_start_matches(&format!("{mc_version}-")).to_string())
}

async fn download_forge(client: &reqwest::Client, mc_version: &str, loader_version: Option<&str>, folder: &Path, java_path: &str) -> Result<DownloadResult> {
    let forge_ver = match loader_version {
        Some(v) => v.to_string(),
        None => latest_forge_version(client, mc_version).await?,
    };
    let full = format!("{mc_version}-{forge_ver}");
    let url = format!("{FORGE_MAVEN}/{full}/forge-{full}-installer.jar");
    let installer_path = folder.join("forge-installer.jar");
    save_stream(client, &url, &installer_path).await?;
    run_installer(java_path, &installer_path, folder).await?;
    let jar_name = launch_file_after_install(folder).await;
    Ok(DownloadResult { jar_name, loader_version: Some(forge_ver), runtime_path: None })
}

/// Versions NeoForge dont le numéro commence par `prefix` (ex. « 21.1 » pour Minecraft 1.21.1), de la plus
/// ancienne à la plus récente, telles qu'elles sont listées dans le `maven-metadata.xml`.
fn neoforge_versions_for(xml: &str, mc_version: &str) -> Vec<String> {
    // NeoForge enlève le « 1. » : Minecraft 1.21.1 -> 21.1.x ; Minecraft 1.21 -> 21.0.x.
    let short = mc_version.trim_start_matches("1.");
    let prefix = if short.matches('.').count() == 0 { format!("{short}.0.") } else { format!("{short}.") };
    xml.split("<version>").skip(1)
        .filter_map(|s| s.split("</version>").next())
        .filter(|v| v.starts_with(&prefix))
        .map(|v| v.to_string())
        .collect()
}

async fn download_neoforge(client: &reqwest::Client, mc_version: &str, loader_version: Option<&str>, folder: &Path, java_path: &str) -> Result<DownloadResult> {
    let neo_ver = match loader_version {
        Some(v) => v.to_string(),
        None => {
            let xml = client.get(format!("{NEOFORGE_MAVEN}/maven-metadata.xml")).send().await?.text().await?;
            let candidates = neoforge_versions_for(&xml, mc_version);
            // On préfère la dernière version stable ; une « -beta » seulement s'il n'y a rien d'autre.
            candidates.iter().rev().find(|v| !v.contains("beta") && !v.contains("alpha")).cloned()
                .or_else(|| candidates.last().cloned())
                .context("aucune version NeoForge pour cette version de Minecraft")?
        }
    };
    let url = format!("{NEOFORGE_MAVEN}/{neo_ver}/neoforge-{neo_ver}-installer.jar");
    let installer_path = folder.join("neoforge-installer.jar");
    save_stream(client, &url, &installer_path).await?;
    run_installer(java_path, &installer_path, folder).await?;
    let jar_name = launch_file_after_install(folder).await;
    Ok(DownloadResult { jar_name, loader_version: Some(neo_ver), runtime_path: None })
}

async fn run_installer(java_path: &str, installer_path: &Path, folder: &Path) -> Result<()> {
    let output = tokio::process::Command::new(java_path)
        .arg("-jar")
        .arg(installer_path)
        .arg("--installServer")
        .current_dir(folder)
        .output()
        .await
        .context("impossible de lancer l'installeur (Java est-il installe et dans le PATH ?)")?;
    if !output.status.success() {
        anyhow::bail!(
            "l'installeur a echoue: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
    Ok(())
}

/// Fichier de lancement d'un serveur Forge / NeoForge juste après l'installation.
///
/// Depuis Minecraft 1.17 l'installeur ne produit plus de `server.jar` : il écrit `run.sh` (Linux, macOS),
/// `run.bat` (Windows) et `user_jvm_args.txt`. C'est ce script qui est la bonne façon de lancer le serveur
/// (il ajoute les bons arguments JVM et le bon classpath) — MCManager l'utilise donc tel quel.
/// Les très vieux Forge (<= 1.16) n'ont pas de script : on retombe sur le `.jar` généré.
async fn launch_file_after_install(folder: &Path) -> String {
    if has_run_script(folder) {
        #[cfg(windows)]
        { let _ = strip_pause_from_run_bat(folder); }
        return default_run_script_name().to_string();
    }
    find_server_jar(folder).await.unwrap_or_else(|| "server.jar".to_string())
}

/// Nom du script de lancement pour le système courant (affiché ; au démarrage MCManager choisit selon l'OS).
pub fn default_run_script_name() -> &'static str {
    if cfg!(windows) { "run.bat" } else { "run.sh" }
}

/// Vrai si le dossier contient les scripts de lancement générés par l'installeur Forge / NeoForge.
pub fn has_run_script(folder: &Path) -> bool {
    folder.join("run.sh").is_file() || folder.join("run.bat").is_file()
}

/// `run.bat` se termine par `pause` : avec une entrée standard redirigée, le processus ne finirait jamais
/// et MCManager croirait le serveur encore démarré. On retire cette seule ligne (idempotent).
pub fn strip_pause_from_run_bat(folder: &Path) -> Result<()> {
    let path = folder.join("run.bat");
    if !path.is_file() {
        return Ok(());
    }
    let text = std::fs::read_to_string(&path)?;
    if !text.lines().any(|l| l.trim().eq_ignore_ascii_case("pause")) {
        return Ok(());
    }
    let crlf = text.contains("\r\n");
    let kept: Vec<&str> = text.lines().filter(|l| !l.trim().eq_ignore_ascii_case("pause")).collect();
    let mut out = kept.join(if crlf { "\r\n" } else { "\n" });
    out.push_str(if crlf { "\r\n" } else { "\n" });
    std::fs::write(&path, out)?;
    Ok(())
}

const JVM_ARGS_BEGIN: &str = "# >>> MCManager (géré automatiquement, ne pas modifier entre ces lignes) >>>";
const JVM_ARGS_END: &str = "# <<< MCManager <<<";

/// Réécrit le bloc géré par MCManager dans `user_jvm_args.txt` (mémoire, drapeaux, arguments supplémentaires).
/// `run.sh` / `run.bat` lisent ce fichier : c'est ainsi que les réglages de MCManager s'appliquent à Forge / NeoForge.
/// Tout ce que l'utilisateur a écrit en dehors du bloc est conservé.
pub fn write_user_jvm_args(folder: &Path, args: &[String]) -> Result<()> {
    let path = folder.join("user_jvm_args.txt");
    let existing = std::fs::read_to_string(&path).unwrap_or_default();
    let mut outside = String::new();
    let mut inside = false;
    for line in existing.lines() {
        if line.trim() == JVM_ARGS_BEGIN { inside = true; continue; }
        if line.trim() == JVM_ARGS_END { inside = false; continue; }
        if inside { continue; }
        // Anciennes valeurs mémoire laissées par l'utilisateur : elles entreraient en conflit avec les nôtres.
        let t = line.trim();
        if t.starts_with("-Xms") || t.starts_with("-Xmx") { continue; }
        outside.push_str(line);
        outside.push('\n');
    }
    let mut out = outside.trim_end().to_string();
    if !out.is_empty() { out.push_str("\n\n"); }
    out.push_str(JVM_ARGS_BEGIN);
    out.push('\n');
    for a in args { out.push_str(a); out.push('\n'); }
    out.push_str(JVM_ARGS_END);
    out.push('\n');
    std::fs::write(&path, out)?;
    Ok(())
}

/// Best-effort scan for a launchable jar (très vieux Forge : `forge-*.jar`).
async fn find_server_jar(folder: &Path) -> Option<String> {
    let mut entries = tokio::fs::read_dir(folder).await.ok()?;
    let mut best: Option<String> = None;
    while let Ok(Some(entry)) = entries.next_entry().await {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.ends_with(".jar") && !name.contains("installer") {
            best = Some(name);
        }
    }
    best
}

#[cfg(test)]
mod forge_tests {
    use super::*;

    fn tmp() -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("mcm-forge-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn neoforge_picks_matching_versions() {
        let xml = "<versions><version>20.4.5</version><version>21.0.12</version><version>21.1.1</version><version>21.1.219</version><version>21.1.220-beta</version><version>21.10.3</version></versions>";
        assert_eq!(neoforge_versions_for(xml, "1.21.1"), vec!["21.1.1", "21.1.219", "21.1.220-beta"]);
        assert_eq!(neoforge_versions_for(xml, "1.21"), vec!["21.0.12"]);
        assert_eq!(neoforge_versions_for(xml, "1.20.4"), vec!["20.4.5"]);
    }

    #[test]
    fn run_script_detection_and_pause_removal() {
        let d = tmp();
        assert!(!has_run_script(&d));
        std::fs::write(d.join("run.bat"), "@echo off\r\njava @user_jvm_args.txt %*\r\npause\r\n").unwrap();
        assert!(has_run_script(&d));
        strip_pause_from_run_bat(&d).unwrap();
        let t = std::fs::read_to_string(d.join("run.bat")).unwrap();
        assert!(!t.to_lowercase().contains("pause") && t.contains("java @user_jvm_args.txt"), "{t}");
        assert!(t.contains("\r\n"), "fins de ligne conservées");
        strip_pause_from_run_bat(&d).unwrap(); // idempotent
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn user_jvm_args_block_is_replaced_and_user_lines_kept() {
        let d = tmp();
        std::fs::write(d.join("user_jvm_args.txt"), "# Xmx and Xms set the maximum and minimum RAM usage\n# -Xmx4G\n-Xmx512M\n-Dmon.option=1\n").unwrap();
        write_user_jvm_args(&d, &["-Xms1024M".into(), "-Xmx2048M".into()]).unwrap();
        write_user_jvm_args(&d, &["-Xms2048M".into(), "-Xmx4096M".into()]).unwrap();
        let t = std::fs::read_to_string(d.join("user_jvm_args.txt")).unwrap();
        assert!(t.contains("-Dmon.option=1") && t.contains("# -Xmx4G"), "{t}");
        assert!(t.contains("-Xmx4096M") && !t.contains("-Xmx2048M") && !t.contains("-Xmx512M"), "{t}");
        assert_eq!(t.matches(JVM_ARGS_BEGIN).count(), 1, "un seul bloc géré");
        let _ = std::fs::remove_dir_all(&d);
    }
}

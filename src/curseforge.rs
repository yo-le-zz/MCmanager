//! CurseForge comme seconde source du Marketplace, à côté de Modrinth.
//!
//! L'API de CurseForge (https://docs.curseforge.com) **exige une clé** : MCManager ne peut pas en fournir une au nom de
//! tout le monde. Chacun crée la sienne gratuitement sur https://console.curseforge.com et la colle dans le Marketplace ;
//! elle est chiffrée sur disque (mêmes mécanismes que les autres secrets, voir `secrets.rs`) et jamais renvoyée à
//! l'interface. La variable d'environnement `CURSEFORGE_API_KEY` a priorité, pour Docker et les serveurs sans interface.
//!
//! Limite propre à CurseForge : certains auteurs interdisent le téléchargement hors de leur site (`downloadUrl` vide).
//! Ces fichiers ne sont pas installables automatiquement : MCManager le dit clairement et donne le lien de la page.

use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde_json::Value;

use crate::modrinth::{ProjectVersion, SearchHit, VersionFile};
use crate::secrets::{self, EncryptedBlob};

const API: &str = "https://api.curseforge.com/v1";
/// Identifiant de Minecraft dans CurseForge.
const GAME_ID: u32 = 432;
/// Catégories (« classId ») : mods et plugins Bukkit.
const CLASS_MODS: u32 = 6;
const CLASS_PLUGINS: u32 = 5;

fn key_path(data_dir: &Path) -> PathBuf {
    data_dir.join("curseforge.json")
}

/// Clé API configurée (variable d'environnement d'abord, sinon fichier chiffré).
pub async fn load_key(data_dir: &Path) -> Option<String> {
    if let Ok(k) = std::env::var("CURSEFORGE_API_KEY") {
        if !k.trim().is_empty() {
            return Some(k.trim().to_string());
        }
    }
    let text = tokio::fs::read_to_string(key_path(data_dir)).await.ok()?;
    let blob: EncryptedBlob = serde_json::from_str(&text).ok()?;
    let key = secrets::load_or_create_key(data_dir).await.ok()?;
    secrets::decrypt(&key, &blob).ok().filter(|k| !k.is_empty())
}

/// Enregistre (ou, avec `None` / vide, supprime) la clé API.
pub async fn save_key(data_dir: &Path, api_key: Option<&str>) -> Result<()> {
    let path = key_path(data_dir);
    match api_key.map(str::trim).filter(|k| !k.is_empty()) {
        None => {
            let _ = tokio::fs::remove_file(&path).await;
        }
        Some(k) => {
            if k.len() > 200 || k.contains(char::is_whitespace) {
                anyhow::bail!("cette cle API n'a pas l'air valide (aucun espace, 200 caracteres maximum)");
            }
            let key = secrets::load_or_create_key(data_dir).await?;
            let blob = secrets::encrypt(&key, k)?;
            tokio::fs::write(&path, serde_json::to_string(&blob)?).await?;
            secrets::restrict_to_owner(&path).await;
        }
    }
    Ok(())
}

/// Identifiant CurseForge du type de mod loader (`modLoaderType`).
pub fn loader_type(loader: &str) -> Option<u32> {
    match loader {
        "forge" => Some(1),
        "fabric" => Some(4),
        "quilt" => Some(5),
        "neoforge" => Some(6),
        _ => None,
    }
}

async fn get_json(client: &reqwest::Client, key: &str, path: &str, query: &[(&str, String)]) -> Result<Value> {
    let resp = client.get(format!("{API}{path}")).header("x-api-key", key).header("Accept", "application/json").query(query).send().await
        .context("CurseForge est injoignable")?;
    let status = resp.status();
    if status == reqwest::StatusCode::FORBIDDEN || status == reqwest::StatusCode::UNAUTHORIZED {
        anyhow::bail!("CurseForge refuse la cle API (403) : verifiez-la sur https://console.curseforge.com");
    }
    if !status.is_success() {
        anyhow::bail!("CurseForge a repondu {status}");
    }
    resp.json().await.context("reponse CurseForge illisible")
}

pub async fn search(client: &reqwest::Client, key: &str, query: &str, plugins: bool, loader: Option<&str>, game_version: Option<&str>, limit: u32) -> Result<Vec<SearchHit>> {
    let mut q: Vec<(&str, String)> = vec![
        ("gameId", GAME_ID.to_string()),
        ("classId", (if plugins { CLASS_PLUGINS } else { CLASS_MODS }).to_string()),
        ("pageSize", limit.to_string()),
        ("sortOrder", "desc".to_string()),
        // 1 = pertinence (avec un texte de recherche), 2 = popularité (sans texte).
        ("sortField", (if query.trim().is_empty() { 2 } else { 1 }).to_string()),
    ];
    if !query.trim().is_empty() {
        q.push(("searchFilter", query.trim().to_string()));
    }
    if let Some(v) = game_version.filter(|v| !v.is_empty()) {
        q.push(("gameVersion", v.to_string()));
    }
    if !plugins {
        if let Some(t) = loader.and_then(loader_type) {
            q.push(("modLoaderType", t.to_string()));
        }
    }
    let resp = get_json(client, key, "/mods/search", &q).await?;
    Ok(parse_search(&resp, plugins))
}

pub fn parse_search(resp: &Value, plugins: bool) -> Vec<SearchHit> {
    resp["data"].as_array().cloned().unwrap_or_default().into_iter().filter_map(|m| {
        let id = m["id"].as_u64()?;
        Some(SearchHit {
            project_id: id.to_string(),
            slug: m["slug"].as_str().unwrap_or_default().to_string(),
            title: m["name"].as_str().unwrap_or_default().to_string(),
            description: m["summary"].as_str().unwrap_or_default().to_string(),
            icon_url: m["logo"]["thumbnailUrl"].as_str().or_else(|| m["logo"]["url"].as_str()).filter(|u| !u.is_empty()).map(String::from),
            downloads: m["downloadCount"].as_f64().unwrap_or(0.0) as u64,
            project_type: (if plugins { "plugin" } else { "mod" }).to_string(),
            categories: m["categories"].as_array().cloned().unwrap_or_default().into_iter().filter_map(|c| c["name"].as_str().map(String::from)).collect(),
            source: "curseforge".to_string(),
            page_url: m["links"]["websiteUrl"].as_str().map(String::from),
        })
    }).collect()
}

/// Fichiers d'un projet, du plus récent au plus ancien. Les versions de jeu sont mêlées aux loaders dans
/// `gameVersions` (« 1.20.1 », « Forge »...) : on les sépare.
pub async fn project_files(client: &reqwest::Client, key: &str, mod_id: &str, plugins: bool, loader: Option<&str>, game_version: Option<&str>) -> Result<Vec<ProjectVersion>> {
    let id: u64 = mod_id.parse().context("identifiant CurseForge invalide")?;
    let mut q: Vec<(&str, String)> = vec![("pageSize", "50".to_string())];
    if let Some(v) = game_version.filter(|v| !v.is_empty()) {
        q.push(("gameVersion", v.to_string()));
    }
    if !plugins {
        if let Some(t) = loader.and_then(loader_type) {
            q.push(("modLoaderType", t.to_string()));
        }
    }
    let resp = get_json(client, key, &format!("/mods/{id}/files"), &q).await?;
    Ok(parse_files(&resp))
}

pub fn parse_files(resp: &Value) -> Vec<ProjectVersion> {
    let mut files: Vec<(u64, ProjectVersion)> = resp["data"].as_array().cloned().unwrap_or_default().into_iter().filter_map(|f| {
        let id = f["id"].as_u64()?;
        let tags: Vec<String> = f["gameVersions"].as_array().cloned().unwrap_or_default().into_iter().filter_map(|g| g.as_str().map(String::from)).collect();
        let is_version = |t: &String| t.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false);
        let release = f["releaseType"].as_u64().unwrap_or(3); // 1 release, 2 beta, 3 alpha
        Some((release, ProjectVersion {
            id: id.to_string(),
            version_number: f["displayName"].as_str().or_else(|| f["fileName"].as_str()).unwrap_or_default().to_string(),
            game_versions: tags.iter().filter(|t| is_version(t)).cloned().collect(),
            loaders: tags.iter().filter(|t| !is_version(t)).map(|t| t.to_lowercase()).collect(),
            date_published: f["fileDate"].as_str().unwrap_or_default().to_string(),
            files: vec![VersionFile {
                url: f["downloadUrl"].as_str().unwrap_or_default().to_string(),
                filename: f["fileName"].as_str().unwrap_or_default().to_string(),
                primary: true,
            }],
        }))
    }).collect();
    // Les versions stables d'abord, puis les plus récentes.
    files.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| b.1.date_published.cmp(&a.1.date_published)));
    files.into_iter().map(|(_, v)| v).collect()
}

/// Télécharge un fichier CurseForge dans `dest_dir` et renvoie son nom.
pub async fn download_file(client: &reqwest::Client, key: &str, mod_id: &str, version: &ProjectVersion, dest_dir: &Path) -> Result<String> {
    let file = version.files.first().context("cette version n'a aucun fichier")?;
    let filename = crate::modrinth::safe_filename(&file.filename)?;
    let mut url = file.url.clone();
    if url.is_empty() {
        // Certains fichiers n'ont pas de lien direct dans la liste mais en ont un via cette route.
        if let Ok(v) = get_json(client, key, &format!("/mods/{mod_id}/files/{}/download-url", version.id), &[]).await {
            url = v["data"].as_str().unwrap_or_default().to_string();
        }
    }
    if url.is_empty() {
        anyhow::bail!("l'auteur de ce mod interdit le telechargement en dehors de CurseForge : ouvrez la page du projet sur curseforge.com pour le telecharger a la main, puis envoyez-le dans l'onglet Mods / Plugins");
    }
    if !url.starts_with("https://") {
        anyhow::bail!("adresse de telechargement refusee (HTTPS uniquement)");
    }
    let bytes = client.get(&url).send().await?.error_for_status()?.bytes().await?;
    tokio::fs::create_dir_all(dest_dir).await?;
    tokio::fs::write(dest_dir.join(&filename), &bytes).await?;
    Ok(filename)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn search_results_are_converted() {
        let resp = json!({ "data": [
            { "id": 238222, "name": "Just Enough Items", "slug": "jei", "summary": "Voir les recettes", "downloadCount": 1.5e9,
              "logo": { "thumbnailUrl": "https://media.forgecdn.net/x.png" }, "categories": [{ "name": "Utilitaires" }],
              "links": { "websiteUrl": "https://www.curseforge.com/minecraft/mc-mods/jei" } },
            { "name": "sans identifiant" } ] });
        let hits = parse_search(&resp, false);
        assert_eq!(hits.len(), 1);
        assert_eq!((hits[0].project_id.as_str(), hits[0].source.as_str(), hits[0].project_type.as_str()), ("238222", "curseforge", "mod"));
        assert_eq!(hits[0].downloads, 1_500_000_000);
        assert_eq!(hits[0].categories, vec!["Utilitaires"]);
    }

    #[test]
    fn files_prefer_release_then_newest() {
        let resp = json!({ "data": [
            { "id": 1, "displayName": "beta recente", "fileName": "a-beta.jar", "fileDate": "2026-05-01T00:00:00Z", "releaseType": 2, "downloadUrl": "https://edge.forgecdn.net/a-beta.jar", "gameVersions": ["1.20.1", "Forge"] },
            { "id": 2, "displayName": "stable ancienne", "fileName": "a-1.0.jar", "fileDate": "2026-01-01T00:00:00Z", "releaseType": 1, "downloadUrl": null, "gameVersions": ["1.20.1", "Forge", "Java 17"] },
            { "id": 3, "displayName": "stable recente", "fileName": "a-1.1.jar", "fileDate": "2026-03-01T00:00:00Z", "releaseType": 1, "downloadUrl": "https://edge.forgecdn.net/a-1.1.jar", "gameVersions": ["1.20.1", "NeoForge"] } ] });
        let v = parse_files(&resp);
        assert_eq!(v.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), vec!["3", "2", "1"]);
        assert_eq!(v[0].game_versions, vec!["1.20.1"]);
        assert_eq!(v[0].loaders, vec!["neoforge"]);
        assert_eq!(v[1].files[0].url, "", "lien direct absent : traité au téléchargement");
    }

    #[test]
    fn loader_ids() {
        assert_eq!((loader_type("forge"), loader_type("fabric"), loader_type("quilt"), loader_type("neoforge"), loader_type("paper")), (Some(1), Some(4), Some(5), Some(6), None));
    }

    #[tokio::test]
    async fn key_is_encrypted_at_rest_and_removable() {
        let d = std::env::temp_dir().join(format!("mcm-cf-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&d).await.unwrap();
        if std::env::var("CURSEFORGE_API_KEY").is_ok() { return; } // la variable d'environnement a priorité : test non pertinent
        assert!(load_key(&d).await.is_none());
        save_key(&d, Some("  $2a$10$abcdefghijklmnop  ")).await.unwrap();
        assert_eq!(load_key(&d).await.as_deref(), Some("$2a$10$abcdefghijklmnop"));
        let on_disk = tokio::fs::read_to_string(key_path(&d)).await.unwrap();
        assert!(!on_disk.contains("abcdefghijklmnop"), "jamais en clair sur le disque");
        assert!(save_key(&d, Some("deux mots")).await.is_err());
        save_key(&d, None).await.unwrap();
        assert!(load_key(&d).await.is_none());
        let _ = tokio::fs::remove_dir_all(&d).await;
    }
}

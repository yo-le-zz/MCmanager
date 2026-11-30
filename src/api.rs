use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Multipart, Path as AxPath, Query, State};
use axum::http::header;
use axum::response::IntoResponse;
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::models::*;
use crate::state::{save_config, save_servers, AppState, BackupProgress};
use crate::{ai, ai_agent, alerts, bedrock, bedrock_dl, bedrock_packs, migrate, resume, templates, transfer, ai_tools, backup, debug, discord, discord_bridge, downloader, network, files, history, modrinth, ntfy, playit, presets, process, remote, stats, updater, ws};

pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/api/version", get(get_version))
        .route("/api/update/check", get(update_check))
        .route("/api/update/apply", post(update_apply))
        .route("/api/update/restart", post(restart_manager))
        .route("/api/settings", get(get_settings).put(put_settings))
        .route("/api/loaders/:loader/versions", get(loader_versions))
        .route("/api/loaders/:loader/builds", get(loader_builds))
        .route("/api/presets", get(list_presets))
        .route("/api/servers", get(list_servers).post(create_server))
        .route("/api/servers/import", post(import_server))
        .route("/api/servers/import-zip", post(import_server_zip))
        .route("/api/servers/:id", get(get_server).put(update_server).delete(delete_server))
        .route("/api/servers/:id/java/test", post(test_java))
        .route("/api/servers/:id/start", post(start_server))
        .route("/api/servers/:id/stop", post(stop_server))
        .route("/api/servers/:id/kill", post(kill_server))
        .route("/api/servers/:id/command", post(send_command))
        .route("/api/servers/:id/status", get(server_status))
        .route("/api/servers/:id/ws", get(ws::console_ws))
        .route("/api/servers/:id/console/clear", post(clear_console))
        .route("/api/servers/:id/files", get(list_files).delete(delete_file))
        .route("/api/servers/:id/files/content", get(read_file).put(write_file))
        .route("/api/servers/:id/files/raw", get(raw_file))
        .route("/api/servers/:id/files/mkdir", post(mkdir_file))
        .route("/api/servers/:id/files/move", post(move_file))
        .route("/api/servers/:id/files/rename", post(rename_file))
        .route("/api/servers/:id/files/copy", post(copy_file))
        .route("/api/servers/:id/icon", get(get_icon).post(set_icon).delete(delete_icon))
        .route("/api/servers/:id/icon/fetch", post(fetch_icon))
        .route("/api/ui-config", get(get_ui_config).put(put_ui_config))
        .route("/api/curseforge/config", get(get_curseforge_config).put(put_curseforge_config))
        .route("/api/marketplace/sources", get(marketplace_sources))
        .route("/api/servers/:id/files/upload", post(upload_file))
        .route("/api/servers/:id/files/export", get(export_files))
        .route("/api/servers/:id/files/import", post(import_files))
        .route("/api/servers/:id/open-folder", post(open_in_explorer))
        .route("/api/servers/:id/addons", get(list_addons))
        .route("/api/servers/:id/addons/:file/toggle", post(toggle_addon))
        .route("/api/servers/:id/addons/:file", delete(delete_addon))
        .route("/api/servers/:id/schematics", get(list_schematics).post(upload_schematic))
        .route("/api/servers/:id/schematics/:file", delete(delete_schematic))
        .route("/api/servers/:id/backups", get(list_backups).post(create_backup))
        .route("/api/servers/:id/backups/progress", get(backup_progress))
        .route("/api/servers/:id/backups/:name/restore", post(restore_backup))
        .route("/api/servers/:id/backups/:name", delete(delete_backup))
        .route("/api/servers/:id/presets/:key/install", post(install_preset))
        .route("/api/servers/:id/presets/category/:category/install", post(install_preset_category))
        .route("/api/servers/:id/managed-addons", post(add_managed_addon))
        .route("/api/servers/:id/addons/:file/track", post(track_existing_addon))
        .route("/api/servers/:id/managed-addons/:project_id", delete(remove_managed_addon))
        .route("/api/servers/:id/managed-addons/sync", post(sync_managed_addons))
        .route("/api/servers/:id/debug/crash-diagnostic", post(run_crash_diagnostic))
        .route("/api/servers/:id/history", get(get_server_history))
        .route("/api/ai/config", get(get_ai_config).post(save_ai_config))
        .route("/api/ai/models", get(list_ai_models))
        .route("/api/java/detect", get(detect_java))
        .route("/api/migration", get(migration_status))
        .route("/api/bedrock/properties-schema", get(bedrock_schema))
        .route("/api/servers/:id/bedrock/packs", get(bedrock_packs_list))
        .route("/api/servers/:id/bedrock/packs/upload", post(bedrock_packs_upload))
        .route("/api/servers/:id/bedrock/packs/:uuid/activate", post(bedrock_pack_activate))
        .route("/api/servers/:id/bedrock/packs/:uuid", delete(bedrock_pack_delete))
        .route("/api/servers/:id/bedrock/worlds", get(bedrock_worlds_list))
        .route("/api/servers/:id/bedrock/worlds/import", post(bedrock_world_import))
        .route("/api/servers/:id/bedrock/worlds/:name/activate", post(bedrock_world_activate))
        .route("/api/servers/:id/bedrock/worlds/:name", delete(bedrock_world_delete))
        .route("/api/servers/:id/bedrock/allowlist", get(bedrock_allowlist_get).post(bedrock_allowlist_add))
        .route("/api/servers/:id/bedrock/allowlist/:name", delete(bedrock_allowlist_remove))
        .route("/api/servers/:id/bedrock/permissions", post(bedrock_permission_set))
        .route("/api/servers/:id/bedrock/properties", put(bedrock_properties_save))
        .route("/api/servers/:id/bedrock/update", post(bedrock_update))
        .route("/api/templates", get(list_templates).post(create_template))
        .route("/api/templates/:id", delete(delete_template))
        .route("/api/templates/:id/create", post(create_from_template))
        .route("/api/transfers", get(list_transfers))
        .route("/api/transfers/start", post(start_transfer))
        .route("/api/transfers/:id/retry", post(retry_transfer))
        .route("/api/incoming-backups", get(list_incoming_backups))
        .route("/api/incoming-backups/:source/:name", delete(delete_incoming_backup))
        .route("/api/mirrors", get(get_mirrors))
        .route("/api/mirrors/:server_id", put(set_mirror))
        .route("/api/alerts", get(get_alerts))
        .route("/api/ai/chat", post(ai_chat))
        .route("/api/ai/chat/stream", post(ai_chat_stream))
        .route("/api/ai/approve", post(ai_approve))
        .route("/api/ntfy/config", get(get_ntfy_config).post(save_ntfy_config))
        .route("/api/ntfy/test", post(test_ntfy))
        .route("/api/remote/targets", get(remote_targets).post(remote_pair))
        .route("/api/remote/targets/:label", delete(remote_forget_target))
        .route("/api/remote/:label/call", post(remote_call))
        .route("/api/remote/:label/deploy/:server_id", post(remote_deploy))
        .route("/api/servers/:id/marketplace/updates", get(check_addon_updates))
        .route("/api/marketplace/search", get(marketplace_search))
        .route("/api/marketplace/project/:id/versions", get(marketplace_versions))
        .route("/api/servers/:id/marketplace/install", post(marketplace_install))
        .route("/api/playit/download", post(playit_download))
        .route("/api/playit/start", post(playit_start))
        .route("/api/playit/stop", post(playit_stop))
        .route("/api/playit/status", get(playit_status))
        .route("/api/playit/detect-local", post(playit_use_local))
        .route("/api/playit/ws", get(ws::playit_ws))
        .route("/api/remote/hub", get(remote_hub_status))
        .route("/api/audit", get(get_audit))
        .route("/api/network", get(get_network).put(save_network))
        .route("/api/network/detect-ip", post(detect_public_ip))
        .route("/api/network/geolocate", post(geolocate))
        .route("/api/discord/config", get(get_discord_config).post(save_discord_config))
        .route("/api/discord/status", get(get_discord_status))
        .route("/api/discord/presence", post(set_discord_presence))
        .route("/api/discord/test", post(test_discord))
        .route("/api/discord/detect", post(detect_discord))
        .route("/api/discord/guild/:id", get(detect_discord_guild))
        .route("/api/discord/servers/:id/setup", post(setup_discord_server).delete(teardown_discord_server))
        .with_state(state.clone())
        // axum's default is 2 MB, which silently rejected mods, schematics and
        // world archives; the same ceiling as the remote tunnel keeps both consistent.
        .layer(axum::extract::DefaultBodyLimit::max(crate::remote::TUNNEL_BODY_MAX))
        // Requests for servers that live on another paired instance are
        // relayed there (see hub.rs) before reaching any local handler.
        .layer(axum::middleware::from_fn_with_state(state, crate::hub::proxy_middleware))
}

// ───────────────────────── misc ─────────────────────────

async fn get_version() -> Json<serde_json::Value> {
    Json(json!({ "version": updater::CURRENT_VERSION }))
}

async fn update_check(State(state): State<AppState>) -> AppResult<Json<updater::UpdateInfo>> {
    let repo = state.config.read().await.update_repo.clone();
    let info = updater::check_for_update(&state.http, &repo).await?;
    Ok(Json(info))
}

async fn update_apply(State(state): State<AppState>) -> AppResult<Json<serde_json::Value>> {
    let repo = state.config.read().await.update_repo.clone();
    let info = updater::check_for_update(&state.http, &repo).await?;
    let url = info.download_url.ok_or_else(|| anyhow::anyhow!("aucun binaire disponible pour cette plateforme"))?;
    updater::apply_update(&state.http, &url).await?;
    // Redémarrage automatique : les serveurs Minecraft sont arrêtés proprement puis relancés par la nouvelle version.
    schedule_restart(&state);
    Ok(Json(json!({ "ok": true, "restarting": true, "message": "Mise a jour appliquee. MCManager redemarre ; les serveurs qui tournaient seront relances." })))
}

/// Redémarre MCManager dans un instant (le temps de répondre à la requête en cours).
fn schedule_restart(state: &AppState) {
    let st = state.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
        resume::restart_process(&st).await;
    });
}

/// Redémarrage manuel : arrêt propre des serveurs, relance de MCManager, reprise des serveurs.
async fn restart_manager(State(state): State<AppState>) -> Json<serde_json::Value> {
    schedule_restart(&state);
    Json(json!({ "ok": true, "restarting": true }))
}

async fn get_settings(State(state): State<AppState>) -> Json<AppConfig> {
    Json(state.config.read().await.clone())
}

async fn put_settings(State(state): State<AppState>, Json(cfg): Json<AppConfig>) -> AppResult<Json<AppConfig>> {
    {
        let mut c = state.config.write().await;
        *c = cfg;
    }
    save_config(&state).await?;
    Ok(Json(state.config.read().await.clone()))
}

async fn loader_versions(State(state): State<AppState>, AxPath(loader): AxPath<String>) -> AppResult<Json<Vec<String>>> {
    let loader = parse_loader(&loader)?;
    let versions = downloader::list_versions(&state.http, loader).await?;
    Ok(Json(versions))
}

#[derive(Deserialize)]
struct BuildsQuery {
    version: String,
}

async fn loader_builds(State(state): State<AppState>, AxPath(loader): AxPath<String>, Query(q): Query<BuildsQuery>) -> AppResult<Json<Vec<downloader::BuildOption>>> {
    let loader = parse_loader(&loader)?;
    let builds = downloader::list_builds(&state.http, loader, &q.version).await?;
    Ok(Json(builds))
}

async fn list_presets() -> Json<Vec<PresetItem>> {
    Json(presets::all())
}

fn parse_loader(s: &str) -> AppResult<Loader> {
    Ok(match s.to_lowercase().as_str() {
        "vanilla" => Loader::Vanilla,
        "paper" => Loader::Paper,
        "purpur" => Loader::Purpur,
        "spigot" => Loader::Spigot,
        "fabric" => Loader::Fabric,
        "quilt" => Loader::Quilt,
        "forge" => Loader::Forge,
        "neoforge" => Loader::Neoforge,
        "bedrock" => Loader::Bedrock,
        "bedrockpreview" => Loader::Bedrockpreview,
        "pocketmine" => Loader::Pocketmine,
        "nukkit" => Loader::Nukkit,
        other => return Err(AppError(anyhow::anyhow!("loader inconnu: {other}"))),
    })
}

// ───────────────────────── servers ─────────────────────────

async fn list_servers(State(state): State<AppState>, headers: axum::http::HeaderMap, user: Option<axum::Extension<crate::auth::User>>) -> Json<Vec<serde_json::Value>> {
    let mut list: Vec<serde_json::Value> = {
        let servers = state.servers.read().await;
        servers.values().filter_map(|s| serde_json::to_value(s).ok()).collect()
    };
    // Servers of paired instances appear alongside the local ones, tagged
    // with `remote`. Not when the request itself came through a tunnel:
    // instances never re-export each other's servers (no chains/loops).
    if !headers.contains_key(remote::TUNNEL_HEADER) {
        list.extend(crate::hub::remote_servers_json(&state).await);
    }
    // Un compte non administrateur ne voit que les serveurs auxquels il a accès (voir perm.rs).
    if let Some(axum::Extension(u)) = &user {
        list.retain(|s| s["id"].as_str().and_then(|x| Uuid::parse_str(x).ok()).map(|id| u.level_for(&id).is_some()).unwrap_or(false));
    }
    // Domaine personnalisé configuré dans l'onglet Réseau (affiché sur les cartes).
    let net = network::load(&state.data_dir).await;
    for s in list.iter_mut() {
        if let (Some(axum::Extension(u)), Some(id)) = (&user, s["id"].as_str().and_then(|x| Uuid::parse_str(x).ok())) {
            s["my_level"] = json!(u.level_for(&id));
        }
        if let Some(sd) = s["id"].as_str().and_then(|x| Uuid::parse_str(x).ok()).and_then(|id| net.servers.get(&id)) {
            s["domain"] = json!(sd.domain);
            s["public_port"] = json!(sd.public_port);
        }
    }
    list.sort_by(|a, b| a["name"].as_str().unwrap_or("").to_lowercase().cmp(&b["name"].as_str().unwrap_or("").to_lowercase()));
    Json(list)
}

async fn get_server(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<ServerEntry>> {
    let servers = state.servers.read().await;
    let entry = servers.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?;
    Ok(Json(entry))
}

async fn create_server(State(state): State<AppState>, Json(req): Json<CreateServerRequest>) -> AppResult<Json<ServerEntry>> {
    let id = Uuid::new_v4();
    let folder = state.data_dir.join("servers").join(id.to_string());
    let mut java_path = state.config.read().await.java_path.clone();

    let result = downloader::setup_server(
        &state.http,
        req.loader,
        &req.mc_version,
        req.loader_version.as_deref(),
        &folder,
        &java_path,
    ).await?;
    // « java_path » est le programme qui lance le serveur : PHP pour PocketMine-MP, rien pour le serveur officiel Bedrock.
    match req.loader.runtime() {
        crate::models::Runtime::Native => java_path = String::new(),
        crate::models::Runtime::Php => java_path = result.runtime_path.clone().unwrap_or_else(|| "php".to_string()),
        crate::models::Runtime::Java => {}
    }

    let entry = ServerEntry {
        id,
        name: req.name,
        loader: req.loader,
        mc_version: req.mc_version,
        loader_version: result.loader_version,
        folder: folder.to_string_lossy().to_string(),
        jar_name: result.jar_name,
        java_path,
        xms_mb: req.xms_mb,
        xmx_mb: req.xmx_mb,
        port: req.port,
        extra_args: req.extra_args,
        eula_accepted: req.eula_accepted,
        auto_backup_minutes: req.auto_backup_minutes,
        backup_retention: req.backup_retention,
        auto_restart: req.auto_restart,
        auto_restart_delay_secs: req.auto_restart_delay_secs,
        scheduled_restart_minutes: req.scheduled_restart_minutes,
        stop_when_empty_minutes: req.stop_when_empty_minutes,
        aikar_flags: req.aikar_flags,
        managed_addons: vec![],
        dynamic_server: false,
        created_at: chrono::Utc::now(),
    };

    let props_path = folder.join("server.properties");
    if entry.loader.is_bedrock() {
        // Bedrock : pas d'eula.txt ; on part du server.properties livré avec le serveur et on y met le nom et le port (UDP).
        let base = tokio::fs::read_to_string(&props_path).await.unwrap_or_default();
        tokio::fs::write(&props_path, bedrock::apply_defaults(&base, entry.loader, &entry.name, entry.port)).await.ok();
    } else {
        if entry.eula_accepted {
            tokio::fs::write(folder.join("eula.txt"), "eula=true\n").await.ok();
        }
        // Reasonable default server.properties so a beginner gets a working server immediately.
        if !props_path.exists() {
            tokio::fs::write(&props_path, format!("server-port={}\nmotd=Serveur cree avec MCManager\nonline-mode=true\n", entry.port)).await.ok();
        }
    }

    {
        let mut servers = state.servers.write().await;
        servers.insert(id, entry.clone());
    }
    save_servers(&state).await?;

    Ok(Json(entry))
}

/// Best-effort scan for a launchable server jar in an existing folder, used
/// by the "import an existing server" flow when the user doesn't specify one.
/// Comme `detect_jar`, mais pour Forge / NeoForge modernes le vrai point d'entrée est `run.sh` / `run.bat`
/// (écrit par l'installeur), pas un .jar.
async fn detect_java_launch(folder: &Path, loader: Loader) -> Option<String> {
    if matches!(loader, Loader::Forge | Loader::Neoforge) && downloader::has_run_script(folder) {
        let preferred = downloader::default_run_script_name();
        return Some(if folder.join(preferred).is_file() { preferred } else if folder.join("run.sh").is_file() { "run.sh" } else { "run.bat" }.to_string());
    }
    detect_jar(folder).await
}

async fn detect_jar(folder: &Path) -> Option<String> {
    let mut rd = tokio::fs::read_dir(folder).await.ok()?;
    let mut best: Option<String> = None;
    while let Ok(Some(e)) = rd.next_entry().await {
        let name = e.file_name().to_string_lossy().to_string();
        if name.ends_with(".jar") && !name.to_lowercase().contains("installer") {
            if name == "server.jar" {
                return Some(name);
            }
            best = Some(name);
        }
    }
    best
}

async fn read_port_from_properties(folder: &Path) -> Option<u16> {
    let content = tokio::fs::read_to_string(folder.join("server.properties")).await.ok()?;
    content.lines()
        .find_map(|l| l.strip_prefix("server-port="))
        .and_then(|v| v.trim().parse().ok())
}

/// Programme qui lance ce type de serveur : Java (réglage global), PHP, ou rien (binaire natif Bedrock).
async fn runtime_for(state: &AppState, loader: Loader) -> String {
    match loader.runtime() {
        crate::models::Runtime::Native => String::new(),
        crate::models::Runtime::Php => "php".to_string(),
        crate::models::Runtime::Java => state.config.read().await.java_path.clone(),
    }
}

async fn read_eula_accepted(folder: &Path) -> bool {
    match tokio::fs::read_to_string(folder.join("eula.txt")).await {
        Ok(content) => content.lines().any(|l| l.trim() == "eula=true"),
        Err(_) => false,
    }
}

async fn import_server(State(state): State<AppState>, Json(req): Json<ImportServerRequest>) -> AppResult<Json<ServerEntry>> {
    let folder = PathBuf::from(&req.folder_path);
    if !folder.is_dir() {
        return Err(AppError(anyhow::anyhow!("dossier introuvable : {}", req.folder_path)));
    }
    let jar_name = match req.jar_name {
        Some(j) => j,
        None if req.loader.is_bedrock() => bedrock_dl::detect_launch_file(&folder, req.loader).ok_or_else(|| {
            anyhow::anyhow!("aucun fichier de lancement Bedrock trouve dans ce dossier (bedrock_server, PocketMine-MP.phar ou nukkit.jar selon le type choisi)")
        })?,
        None => detect_java_launch(&folder, req.loader).await.ok_or_else(|| {
            anyhow::anyhow!("aucun .jar de serveur trouve dans ce dossier - precisez le nom du fichier manuellement")
        })?,
    };
    if !folder.join(&jar_name).exists() {
        return Err(AppError(anyhow::anyhow!("le fichier {jar_name} n'existe pas dans ce dossier")));
    }

    let java_path = runtime_for(&state, req.loader).await;
    let port = read_port_from_properties(&folder).await.unwrap_or(req.loader.default_port());
    let eula_accepted = read_eula_accepted(&folder).await;
    let id = Uuid::new_v4();

    let entry = ServerEntry {
        id,
        name: req.name,
        loader: req.loader,
        mc_version: req.mc_version,
        loader_version: None,
        folder: folder.to_string_lossy().to_string(),
        jar_name,
        java_path,
        xms_mb: 1024,
        xmx_mb: 2048,
        port,
        extra_args: vec![],
        eula_accepted,
        auto_backup_minutes: None,
        backup_retention: None,
        auto_restart: req.auto_restart,
        auto_restart_delay_secs: 5,
        scheduled_restart_minutes: None,
        stop_when_empty_minutes: None,
        aikar_flags: false,
        managed_addons: vec![],
        dynamic_server: false,
        created_at: chrono::Utc::now(),
    };

    {
        let mut servers = state.servers.write().await;
        servers.insert(id, entry.clone());
    }
    save_servers(&state).await?;
    Ok(Json(entry))
}

/// "Importer un serveur depuis une archive .zip" : crée un nouveau serveur géré
/// à partir d'un .zip (export MCManager - onglet Fichiers -, sauvegarde, ou
/// dossier de serveur zippé à la main). Contrairement à `import_server`, qui
/// référence un dossier déjà présent sur la machine, les fichiers sont copiés
/// dans le dossier de données de MCManager : il faut donc pouvoir l'envoyer
/// depuis un navigateur, y compris vers une instance distante.
/// Champs multipart : `file` (le .zip), `name`, `loader`, `mc_version`.
async fn import_server_zip(State(state): State<AppState>, mut multipart: Multipart) -> AppResult<Json<ServerEntry>> {
    let mut zip_bytes: Option<Vec<u8>> = None;
    let (mut name, mut loader, mut mc_version) = (None::<String>, None::<String>, None::<String>);
    while let Some(field) = multipart.next_field().await.map_err(|e| anyhow::anyhow!("envoi invalide: {e}"))? {
        match field.name().unwrap_or("") {
            "file" => zip_bytes = Some(field.bytes().await.map_err(|e| anyhow::anyhow!("lecture de l'archive impossible: {e}"))?.to_vec()),
            "name" => name = Some(field.text().await.unwrap_or_default()),
            "loader" => loader = Some(field.text().await.unwrap_or_default()),
            "mc_version" => mc_version = Some(field.text().await.unwrap_or_default()),
            _ => {}
        }
    }
    let zip_bytes = zip_bytes.ok_or_else(|| anyhow::anyhow!("aucune archive .zip reçue"))?;
    let loader: Loader = serde_json::from_value(serde_json::Value::String(loader.unwrap_or_default().to_lowercase()))
        .map_err(|_| anyhow::anyhow!("type de serveur (loader) manquant ou inconnu"))?;
    let mc_version = mc_version.filter(|v| !v.trim().is_empty()).ok_or_else(|| anyhow::anyhow!("version de Minecraft manquante"))?;
    let name = name.filter(|n| !n.trim().is_empty()).unwrap_or_else(|| "Serveur importé".to_string());

    let id = Uuid::new_v4();
    let folder = state.data_dir.join("servers").join(id.to_string());
    tokio::fs::create_dir_all(&folder).await?;
    let (folder2, bytes2) = (folder.clone(), zip_bytes);
    let extracted = tokio::task::spawn_blocking(move || files::import_zip(&folder2, "", &bytes2))
        .await
        .map_err(|e| anyhow::anyhow!("erreur interne: {e}"))?;
    if let Err(e) = extracted {
        let _ = tokio::fs::remove_dir_all(&folder).await;
        return Err(AppError(e));
    }

    // Archives zippées « à la main » : tout est souvent dans UN dossier racine.
    // Si aucun .jar n'est à la racine mais qu'un seul sous-dossier existe, on le remonte d'un niveau.
    let launch = |f: PathBuf| async move {
        if loader.is_bedrock() { bedrock_dl::detect_launch_file(&f, loader) } else { detect_java_launch(&f, loader).await }
    };
    if launch(folder.clone()).await.is_none() {
        let mut subdirs = Vec::new();
        if let Ok(mut rd) = tokio::fs::read_dir(&folder).await {
            while let Ok(Some(e)) = rd.next_entry().await {
                if e.path().is_dir() {
                    subdirs.push(e.path());
                }
            }
        }
        if subdirs.len() == 1 && launch(subdirs[0].clone()).await.is_some() {
            let inner = subdirs.remove(0);
            if let Ok(mut rd) = tokio::fs::read_dir(&inner).await {
                while let Ok(Some(e)) = rd.next_entry().await {
                    let _ = tokio::fs::rename(e.path(), folder.join(e.file_name())).await;
                }
            }
            let _ = tokio::fs::remove_dir(&inner).await;
        }
    }
    let Some(jar_name) = launch(folder.clone()).await else {
        let _ = tokio::fs::remove_dir_all(&folder).await;
        return Err(AppError(anyhow::anyhow!("aucun fichier de lancement de serveur trouvé dans cette archive (server.jar, paper-*.jar, fabric-server-launch.jar... ou bedrock_server, PocketMine-MP.phar, nukkit.jar pour Bedrock)")));
    };

    let java_path = runtime_for(&state, loader).await;
    let port = read_port_from_properties(&folder).await.unwrap_or(loader.default_port());
    let eula_accepted = read_eula_accepted(&folder).await;
    let entry = ServerEntry {
        id, name, loader, mc_version, loader_version: None,
        folder: folder.to_string_lossy().to_string(),
        jar_name, java_path, xms_mb: 1024, xmx_mb: 2048, port,
        extra_args: vec![], eula_accepted,
        auto_backup_minutes: None, backup_retention: None,
        auto_restart: false, auto_restart_delay_secs: 5,
        scheduled_restart_minutes: None, stop_when_empty_minutes: None,
        aikar_flags: false, managed_addons: vec![], dynamic_server: false,
        created_at: chrono::Utc::now(),
    };
    state.servers.write().await.insert(id, entry.clone());
    save_servers(&state).await?;
    Ok(Json(entry))
}

async fn update_server(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Json(req): Json<UpdateServerRequest>) -> AppResult<Json<ServerEntry>> {
    let mut servers = state.servers.write().await;
    let entry = servers.get_mut(&id).ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?;
    if let Some(v) = req.name { entry.name = v; }
    if let Some(v) = req.xms_mb { entry.xms_mb = v; }
    if let Some(v) = req.xmx_mb { entry.xmx_mb = v; }
    if let Some(v) = req.port { entry.port = v; }
    if let Some(v) = req.extra_args { entry.extra_args = v; }
    if let Some(v) = req.aikar_flags { entry.aikar_flags = v; }
    if let Some(v) = req.auto_restart { entry.auto_restart = v; }
    if let Some(v) = req.auto_restart_delay_secs { entry.auto_restart_delay_secs = v; }
    if let Some(v) = req.scheduled_restart_minutes { entry.scheduled_restart_minutes = v; }
    if let Some(v) = req.stop_when_empty_minutes { entry.stop_when_empty_minutes = v; }
    if let Some(v) = req.dynamic_server { entry.dynamic_server = v; }
    if req.auto_backup_minutes.is_some() { entry.auto_backup_minutes = req.auto_backup_minutes; }
    if let Some(v) = req.backup_retention { entry.backup_retention = v; }
    if let Some(v) = req.java_path { entry.java_path = v; }
    let updated = entry.clone();
    drop(servers);
    save_servers(&state).await?;
    Ok(Json(updated))
}

#[derive(Deserialize)]
struct TestJavaBody {
    java_path: Option<String>,
    xmx_mb: Option<u32>,
}

/// Validates a Java executable (and, if the configured heap size is given,
/// that it can actually be allocated) *before* the user tries to start the
/// real server and gets a cryptic JVM crash. Reuses the server's saved
/// java_path/xmx_mb when the request doesn't override them, so "Tester ce
/// Java" in Settings checks exactly what a real launch would use.
async fn test_java(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, body: Option<Json<TestJavaBody>>) -> AppResult<Json<serde_json::Value>> {
    let entry = state.servers.read().await.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?;
    let body = body.map(|b| b.0).unwrap_or(TestJavaBody { java_path: None, xmx_mb: None });
    let java_path = body.java_path.filter(|s| !s.trim().is_empty()).unwrap_or(entry.java_path);
    let xmx_mb = body.xmx_mb.unwrap_or(entry.xmx_mb);

    let output = tokio::process::Command::new(&java_path)
        .arg(format!("-Xmx{xmx_mb}M"))
        .arg("-version")
        .output()
        .await
        .map_err(|e| anyhow::anyhow!("impossible de lancer \"{java_path}\" : {e} (chemin introuvable ou non executable ?)"))?;

    // `java -version` prints to stderr by convention, not stdout.
    let text = format!("{}{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
    Ok(Json(json!({
        "ok": output.status.success(),
        "java_path": java_path,
        "xmx_mb": xmx_mb,
        "output": text.trim(),
    })))
}

/// État de la migration des données (version du schéma, sauvegardes de migration, serveurs écartés).
async fn migration_status(State(state): State<AppState>) -> Json<serde_json::Value> {
    Json(migrate::status(&state.data_dir))
}

// ───────────────────────── Bedrock : packs, mondes, accès, réglages ─────────────────────────

/// Serveur Bedrock local identifié, ou une erreur claire (Java, distant, introuvable).
async fn bedrock_server(state: &AppState, id: Uuid) -> anyhow::Result<ServerEntry> {
    let entry = state.servers.read().await.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?;
    if !entry.loader.is_bedrock() {
        anyhow::bail!("cette fonction ne concerne que les serveurs Bedrock");
    }
    Ok(entry)
}

async fn bedrock_level(entry: &ServerEntry) -> String {
    bedrock::level_name(&tokio::fs::read_to_string(PathBuf::from(&entry.folder).join("server.properties")).await.unwrap_or_default())
}

async fn is_running(state: &AppState, id: Uuid) -> bool {
    state.runtime.read().await.get(&id).map(|r| r.running).unwrap_or(false)
}

#[derive(Deserialize)]
struct SchemaQuery {
    loader: String,
}

/// Catalogue des réglages `server.properties` d'un type de serveur Bedrock (champs, bornes, textes FR/EN).
async fn bedrock_schema(Query(q): Query<SchemaQuery>) -> AppResult<Json<serde_json::Value>> {
    let loader = parse_loader(&q.loader)?;
    Ok(Json(json!({ "loader": loader.as_str(), "edition": loader.edition(), "properties": bedrock::props_for(loader) })))
}

async fn bedrock_packs_list(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<serde_json::Value>> {
    let entry = bedrock_server(&state, id).await?;
    let (folder, level) = (PathBuf::from(&entry.folder), bedrock_level(&entry).await);
    Ok(Json(bedrock_packs::summary(&folder, &level)))
}

/// Lit un envoi multipart : fichier (écrit dans un fichier temporaire, pas en mémoire) + champs texte.
async fn read_upload(mut multipart: Multipart, max_bytes: u64) -> anyhow::Result<(PathBuf, String, std::collections::HashMap<String, String>)> {
    use tokio::io::AsyncWriteExt;
    let tmp = std::env::temp_dir().join(format!("mcmanager-upload-{}", Uuid::new_v4()));
    let (mut file_name, mut fields, mut got) = (String::new(), std::collections::HashMap::new(), false);
    while let Some(mut field) = multipart.next_field().await.map_err(|e| anyhow::anyhow!("envoi invalide: {e}"))? {
        let name = field.name().unwrap_or("").to_string();
        if name == "file" {
            file_name = field.file_name().unwrap_or("").to_string();
            let mut out = tokio::fs::File::create(&tmp).await?;
            let mut total = 0u64;
            while let Some(chunk) = field.chunk().await.map_err(|e| anyhow::anyhow!("lecture interrompue: {e}"))? {
                total += chunk.len() as u64;
                if total > max_bytes {
                    drop(out);
                    let _ = tokio::fs::remove_file(&tmp).await;
                    anyhow::bail!("fichier trop volumineux (maximum {} Mo)", max_bytes / 1_048_576);
                }
                out.write_all(&chunk).await?;
            }
            got = true;
        } else {
            fields.insert(name, field.text().await.unwrap_or_default());
        }
    }
    if !got {
        anyhow::bail!("aucun fichier reçu");
    }
    Ok((tmp, file_name, fields))
}

async fn bedrock_packs_upload(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, multipart: Multipart) -> AppResult<Json<serde_json::Value>> {
    let entry = bedrock_server(&state, id).await?;
    if !entry.loader.is_official_bedrock() {
        return Err(AppError(anyhow::anyhow!("les packs concernent le serveur officiel : pour PocketMine-MP et Nukkit, déposez des plugins dans l'onglet Mods / Plugins")));
    }
    let (tmp, name, fields) = read_upload(multipart, 1024 * 1024 * 1024).await?;
    let lower = name.to_lowercase();
    if !(lower.ends_with(".mcpack") || lower.ends_with(".mcaddon") || lower.ends_with(".zip")) {
        let _ = tokio::fs::remove_file(&tmp).await;
        return Err(AppError(anyhow::anyhow!("format non pris en charge : envoyez un .mcpack, un .mcaddon ou un .zip")));
    }
    let activate = fields.get("activate").map(|v| v != "false").unwrap_or(true);
    let (folder, level) = (PathBuf::from(&entry.folder), bedrock_level(&entry).await);
    let t2 = tmp.clone();
    let res = tokio::task::spawn_blocking(move || bedrock_packs::install_archive(&folder, &level, &t2, activate)).await.map_err(|e| anyhow::anyhow!("erreur interne: {e}"));
    let _ = tokio::fs::remove_file(&tmp).await;
    let installed = res??;
    let running = is_running(&state, id).await;
    Ok(Json(json!({ "ok": true, "installed": installed, "restart_needed": running })))
}

#[derive(Deserialize)]
struct ActivateBody {
    on: bool,
}

async fn bedrock_pack_activate(State(state): State<AppState>, AxPath((id, uuid)): AxPath<(Uuid, String)>, Json(b): Json<ActivateBody>) -> AppResult<Json<serde_json::Value>> {
    let entry = bedrock_server(&state, id).await?;
    let (folder, level) = (PathBuf::from(&entry.folder), bedrock_level(&entry).await);
    tokio::task::spawn_blocking(move || bedrock_packs::set_active(&folder, &level, &uuid.to_ascii_lowercase(), b.on)).await.map_err(|e| anyhow::anyhow!("erreur interne: {e}"))??;
    Ok(Json(json!({ "ok": true, "restart_needed": is_running(&state, id).await })))
}

async fn bedrock_pack_delete(State(state): State<AppState>, AxPath((id, uuid)): AxPath<(Uuid, String)>) -> AppResult<Json<serde_json::Value>> {
    let entry = bedrock_server(&state, id).await?;
    let folder = PathBuf::from(&entry.folder);
    let removed = tokio::task::spawn_blocking(move || bedrock_packs::remove_pack(&folder, &uuid.to_ascii_lowercase())).await.map_err(|e| anyhow::anyhow!("erreur interne: {e}"))??;
    Ok(Json(json!({ "ok": removed, "restart_needed": is_running(&state, id).await })))
}

async fn bedrock_worlds_list(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<serde_json::Value>> {
    let entry = bedrock_server(&state, id).await?;
    let (folder, level) = (PathBuf::from(&entry.folder), bedrock_level(&entry).await);
    Ok(Json(json!({ "level": level, "worlds": bedrock_packs::list_worlds(&folder, &level) })))
}

async fn bedrock_world_import(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, multipart: Multipart) -> AppResult<Json<serde_json::Value>> {
    let entry = bedrock_server(&state, id).await?;
    if !entry.loader.is_official_bedrock() {
        return Err(AppError(anyhow::anyhow!("import de .mcworld : serveur officiel Bedrock seulement")));
    }
    let (tmp, file_name, fields) = read_upload(multipart, 16 * 1024 * 1024 * 1024).await?;
    let overwrite = fields.get("overwrite").map(|v| v == "true").unwrap_or(false);
    let fallback = std::path::Path::new(&file_name).file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
    let folder = PathBuf::from(&entry.folder);
    let (t2, f2) = (tmp.clone(), folder.clone());
    let res = tokio::task::spawn_blocking(move || bedrock_packs::import_world(&f2, &t2, &fallback, overwrite)).await.map_err(|e| anyhow::anyhow!("erreur interne: {e}"));
    let _ = tokio::fs::remove_file(&tmp).await;
    let name = res??;
    if fields.get("activate").map(|v| v == "true").unwrap_or(false) {
        set_level_name(&folder, &name).await?;
    }
    Ok(Json(json!({ "ok": true, "world": name })))
}

async fn set_level_name(folder: &Path, name: &str) -> anyhow::Result<()> {
    let p = folder.join("server.properties");
    let cur = tokio::fs::read_to_string(&p).await.unwrap_or_default();
    tokio::fs::write(&p, ai_tools::set_property(&cur, "level-name", name)).await?;
    Ok(())
}

async fn bedrock_world_activate(State(state): State<AppState>, AxPath((id, name)): AxPath<(Uuid, String)>) -> AppResult<Json<serde_json::Value>> {
    let entry = bedrock_server(&state, id).await?;
    if !bedrock_packs::valid_world_name(&name) || !PathBuf::from(&entry.folder).join("worlds").join(&name).is_dir() {
        return Err(AppError(anyhow::anyhow!("monde introuvable")));
    }
    set_level_name(&PathBuf::from(&entry.folder), &name).await?;
    Ok(Json(json!({ "ok": true, "restart_needed": is_running(&state, id).await })))
}

async fn bedrock_world_delete(State(state): State<AppState>, AxPath((id, name)): AxPath<(Uuid, String)>) -> AppResult<Json<serde_json::Value>> {
    let entry = bedrock_server(&state, id).await?;
    let level = bedrock_level(&entry).await;
    let folder = PathBuf::from(&entry.folder);
    if is_running(&state, id).await {
        return Err(AppError(anyhow::anyhow!("arretez le serveur avant de supprimer un monde")));
    }
    let ok = tokio::task::spawn_blocking(move || bedrock_packs::remove_world(&folder, &name, &level)).await.map_err(|e| anyhow::anyhow!("erreur interne: {e}"))??;
    Ok(Json(json!({ "ok": ok })))
}

async fn bedrock_allowlist_get(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<serde_json::Value>> {
    let entry = bedrock_server(&state, id).await?;
    let folder = PathBuf::from(&entry.folder);
    Ok(Json(json!({ "allowlist": bedrock::read_allowlist(&folder), "permissions": bedrock::read_permissions(&folder), "running": is_running(&state, id).await, "official": entry.loader.is_official_bedrock() })))
}

#[derive(Deserialize)]
struct AllowBody {
    name: String,
    #[serde(default)]
    xuid: Option<String>,
}

/// Prévient le serveur qu'un fichier d'accès a changé (`allowlist reload` / `permission reload`) s'il tourne.
async fn bedrock_reload(state: &AppState, id: Uuid, command: &str) {
    if is_running(state, id).await {
        let _ = process::send_command(state, id, command).await;
    }
}

async fn bedrock_allowlist_add(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Json(b): Json<AllowBody>) -> AppResult<Json<serde_json::Value>> {
    let entry = bedrock_server(&state, id).await?;
    let folder = PathBuf::from(&entry.folder);
    let (name, xuid) = (b.name, b.xuid);
    let added = tokio::task::spawn_blocking(move || bedrock::allowlist_add(&folder, &name, xuid.as_deref())).await.map_err(|e| anyhow::anyhow!("erreur interne: {e}"))??;
    bedrock_reload(&state, id, "allowlist reload").await;
    Ok(Json(json!({ "ok": true, "added": added })))
}

async fn bedrock_allowlist_remove(State(state): State<AppState>, AxPath((id, name)): AxPath<(Uuid, String)>) -> AppResult<Json<serde_json::Value>> {
    let entry = bedrock_server(&state, id).await?;
    let folder = PathBuf::from(&entry.folder);
    let removed = tokio::task::spawn_blocking(move || bedrock::allowlist_remove(&folder, &name)).await.map_err(|e| anyhow::anyhow!("erreur interne: {e}"))??;
    bedrock_reload(&state, id, "allowlist reload").await;
    Ok(Json(json!({ "ok": removed })))
}

#[derive(Deserialize)]
struct PermBody {
    xuid: String,
    /// `visitor` | `member` | `operator` ; `none` retire l'entrée.
    level: String,
}

async fn bedrock_permission_set(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Json(b): Json<PermBody>) -> AppResult<Json<serde_json::Value>> {
    let entry = bedrock_server(&state, id).await?;
    let folder = PathBuf::from(&entry.folder);
    tokio::task::spawn_blocking(move || if b.level == "none" { bedrock::remove_permission(&folder, &b.xuid).map(|_| ()) } else { bedrock::set_permission(&folder, &b.xuid, &b.level) }).await.map_err(|e| anyhow::anyhow!("erreur interne: {e}"))??;
    bedrock_reload(&state, id, "permission reload").await;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct BedrockPropsBody {
    changes: std::collections::HashMap<String, String>,
}

/// Enregistre des réglages après validation (types, bornes, valeurs permises) ; commentaires et clés inconnues conservés.
async fn bedrock_properties_save(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Json(b): Json<BedrockPropsBody>) -> AppResult<Json<serde_json::Value>> {
    let entry = bedrock_server(&state, id).await?;
    let path = PathBuf::from(&entry.folder).join("server.properties");
    let mut text = tokio::fs::read_to_string(&path).await.unwrap_or_default();
    let mut keys: Vec<_> = b.changes.keys().cloned().collect();
    keys.sort();
    for k in keys {
        let v = bedrock::validate_property(entry.loader, &k, &b.changes[&k])?;
        text = ai_tools::set_property(&text, &k, &v);
    }
    tokio::fs::write(&path, text).await?;
    // Le port du serveur suit server-port : le tableau de bord et Discord affichent le bon.
    let port = read_port_from_properties(&PathBuf::from(&entry.folder)).await;
    if let Some(p) = port {
        if let Some(e) = state.servers.write().await.get_mut(&id) {
            e.port = p;
        }
        save_servers(&state).await?;
    }
    Ok(Json(json!({ "ok": true, "restart_needed": is_running(&state, id).await })))
}

#[derive(Deserialize)]
struct BedrockUpdateBody {
    version: String,
}

/// Installe une autre version du serveur officiel par-dessus (réglages, accès et mondes conservés), serveur arrêté.
async fn bedrock_update(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Json(b): Json<BedrockUpdateBody>) -> AppResult<Json<serde_json::Value>> {
    let entry = bedrock_server(&state, id).await?;
    if !entry.loader.is_official_bedrock() {
        return Err(AppError(anyhow::anyhow!("mise à jour de version : serveur officiel Bedrock seulement")));
    }
    if is_running(&state, id).await {
        return Err(AppError(anyhow::anyhow!("arretez le serveur avant de changer de version")));
    }
    // Sauvegarde de sécurité avant de toucher aux fichiers (le monde n'est pas modifié, mais un échec en cours de route le serait peut-être).
    let folder = PathBuf::from(&entry.folder);
    let (data_dir, f2) = (state.data_dir.clone(), folder.clone());
    let _ = tokio::task::spawn_blocking(move || backup::create_backup(&data_dir, &id, &f2)).await;
    bedrock_dl::install_official(&state.http, entry.loader == Loader::Bedrockpreview, &b.version, &folder).await?;
    if let Some(e) = state.servers.write().await.get_mut(&id) {
        e.mc_version = b.version.clone();
    }
    save_servers(&state).await?;
    Ok(Json(json!({ "ok": true, "version": b.version })))
}

// ───────────────────────── modèles de serveur ─────────────────────────

async fn list_templates(State(state): State<AppState>) -> Json<Vec<templates::TemplateMeta>> {
    Json(templates::list(&state.data_dir).await)
}

#[derive(Deserialize)]
struct CreateTemplateBody {
    server_id: Uuid,
    name: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    include_world: bool,
}

async fn create_template(State(state): State<AppState>, Json(b): Json<CreateTemplateBody>) -> AppResult<Json<templates::TemplateMeta>> {
    Ok(Json(templates::create_from_server(&state, b.server_id, &b.name, &b.description, b.include_world).await?))
}

async fn delete_template(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<serde_json::Value>> {
    Ok(Json(json!({ "ok": templates::delete(&state.data_dir, id).await? })))
}

#[derive(Deserialize)]
struct FromTemplateBody {
    name: String,
    #[serde(default)]
    port: Option<u16>,
}

async fn create_from_template(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Json(b): Json<FromTemplateBody>) -> AppResult<Json<ServerEntry>> {
    Ok(Json(templates::instantiate(&state, id, &b.name, b.port).await?))
}

// ───────────────────────── transferts entre machines ─────────────────────────

async fn list_transfers() -> Json<Vec<transfer::Job>> {
    Json(transfer::list_jobs())
}

/// Démarre un transfert (déplacer/copier un serveur, envoyer/récupérer une sauvegarde) et renvoie tout de suite l'identifiant de suivi.
async fn start_transfer(State(state): State<AppState>, Json(spec): Json<transfer::Spec>) -> AppResult<Json<serde_json::Value>> {
    let job = transfer::new_job(&state, &spec).await;
    tokio::spawn(transfer::run_job(state.clone(), job.clone(), spec));
    Ok(Json(json!({ "ok": true, "job": job })))
}

/// Reprend un transfert en erreur là où il s'était arrêté.
async fn retry_transfer(State(state): State<AppState>, AxPath(id): AxPath<String>) -> AppResult<Json<serde_json::Value>> {
    let spec = transfer::retry_spec(&id).ok_or_else(|| anyhow::anyhow!("seul un transfert en erreur peut etre repris"))?;
    tokio::spawn(transfer::run_job(state.clone(), id.clone(), spec));
    Ok(Json(json!({ "ok": true, "job": id })))
}

async fn list_incoming_backups(State(state): State<AppState>) -> Json<Vec<transfer::IncomingBackup>> {
    Json(transfer::list_incoming(&state.data_dir))
}

async fn delete_incoming_backup(State(state): State<AppState>, AxPath((source, name)): AxPath<(String, String)>) -> AppResult<Json<serde_json::Value>> {
    Ok(Json(json!({ "ok": transfer::delete_incoming(&state.data_dir, &source, &name)? })))
}

async fn get_mirrors(State(state): State<AppState>) -> Json<serde_json::Value> {
    Json(json!(transfer::load_mirrors(&state.data_dir).await))
}

#[derive(Deserialize)]
struct MirrorBody {
    target: Option<String>,
}

/// Machine vers laquelle chaque nouvelle sauvegarde de ce serveur est copiée automatiquement (`null` = aucune).
async fn set_mirror(State(state): State<AppState>, AxPath(server_id): AxPath<Uuid>, Json(b): Json<MirrorBody>) -> AppResult<Json<serde_json::Value>> {
    if !state.servers.read().await.contains_key(&server_id) {
        return Err(AppError(anyhow::anyhow!("serveur introuvable")));
    }
    if let Some(t) = b.target.as_deref().filter(|t| !t.is_empty()) {
        if crate::hub::target_by_label(&state, t).await.is_none() {
            return Err(AppError(anyhow::anyhow!("machine distante inconnue")));
        }
    }
    transfer::set_mirror(&state.data_dir, server_id, b.target).await?;
    Ok(Json(json!({ "ok": true })))
}

/// Alertes du tableau de bord (disque, sauvegardes, EULA, bot Discord) : voir `alerts.rs`.
async fn get_alerts(State(state): State<AppState>) -> Json<Vec<alerts::Alert>> {
    Json(alerts::evaluate(&alerts::gather(&state).await))
}

#[derive(Deserialize)]
struct DetectJavaQuery {
    mc_version: Option<String>,
}

/// Installations Java trouvées sur la machine. Avec `mc_version`, indique la version majeure requise et
/// marque chaque installation `compatible` ou non.
async fn detect_java(Query(q): Query<DetectJavaQuery>) -> AppResult<Json<serde_json::Value>> {
    let installs = crate::java::detect().await;
    let required = q.mc_version.as_deref().map(crate::java::required_major);
    let list: Vec<_> = installs.iter().map(|j| json!({ "path": j.path, "version": j.version, "major": j.major, "compatible": required.map(|r| j.major.unwrap_or(0) >= r) })).collect();
    Ok(Json(json!({ "installs": list, "required_major": required })))
}

async fn delete_server(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<serde_json::Value>> {
    let warnings = remove_server(&state, id).await?;
    Ok(Json(json!({ "ok": true, "warnings": warnings })))
}

/// Supprime un serveur (entrée, dossier, sauvegardes). Refuse s'il tourne. Partagé avec les transferts (« déplacer »).
pub(crate) async fn remove_server(state: &AppState, id: Uuid) -> anyhow::Result<Vec<String>> {
    {
        let runtime = state.runtime.read().await;
        if let Some(rt) = runtime.get(&id) {
            if rt.running {
                anyhow::bail!("arretez le serveur avant de le supprimer");
            }
        }
    }
    let entry = {
        let mut servers = state.servers.write().await;
        servers.remove(&id).ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?
    };
    save_servers(state).await?;
    state.runtime.write().await.remove(&id);
    state.backup_progress.write().await.remove(&id);
    resume::remove(state, id).await;
    let _ = transfer::set_mirror(&state.data_dir, id, None).await;

    let mut warnings = Vec::new();
    let folder = PathBuf::from(&entry.folder);
    if folder.exists() {
        if let Err(e) = tokio::fs::remove_dir_all(&folder).await {
            warnings.push(format!("dossier du serveur non supprime ({e})"));
        }
    }
    let backups_dir = state.data_dir.join("backups").join(id.to_string());
    if backups_dir.exists() {
        if let Err(e) = tokio::fs::remove_dir_all(&backups_dir).await {
            warnings.push(format!("sauvegardes non supprimees ({e})"));
        }
    }
    Ok(warnings)
}

async fn start_server(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<serde_json::Value>> {
    process::start_server(&state, id).await?;
    Ok(Json(json!({ "ok": true })))
}

async fn stop_server(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<serde_json::Value>> {
    process::stop_server(&state, id, false).await?;
    Ok(Json(json!({ "ok": true })))
}

async fn kill_server(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<serde_json::Value>> {
    process::stop_server(&state, id, true).await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct CommandBody {
    cmd: String,
}

async fn send_command(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Json(body): Json<CommandBody>) -> AppResult<Json<serde_json::Value>> {
    process::send_command(&state, id, &body.cmd).await?;
    Ok(Json(json!({ "ok": true })))
}

async fn clear_console(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<serde_json::Value>> {
    process::clear_console(&state, id).await?;
    Ok(Json(json!({ "ok": true })))
}

async fn server_status(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<ServerStatus>> {
    let entry = {
        let servers = state.servers.read().await;
        servers.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?
    };
    let (running, started_at, pid) = {
        let runtime = state.runtime.read().await;
        match runtime.get(&id) {
            Some(rt) => (rt.running, rt.started_at, rt.pid),
            None => (false, None, None),
        }
    };
    let (cpu, mem) = pid.map(stats::process_stats).unwrap_or((0.0, 0.0));
    let (players_online, players_max, motd) = if running {
        stats::ping_entry(&entry).await.unwrap_or((None, None, None))
    } else {
        (None, None, None)
    };
    Ok(Json(ServerStatus {
        id,
        running,
        started_at,
        cpu_percent: cpu,
        mem_mb: mem,
        players_online,
        players_max,
        motd,
    }))
}

// ───────────────────────── files ─────────────────────────

#[derive(Deserialize)]
struct PathQuery {
    path: Option<String>,
}

async fn server_folder(state: &AppState, id: Uuid) -> AppResult<PathBuf> {
    let servers = state.servers.read().await;
    let entry = servers.get(&id).ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?;
    Ok(PathBuf::from(&entry.folder))
}

async fn list_files(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Query(q): Query<PathQuery>) -> AppResult<Json<Vec<files::FileEntry>>> {
    let root = server_folder(&state, id).await?;
    let entries = files::list_dir(&root, q.path.as_deref().unwrap_or(""))?;
    Ok(Json(entries))
}

async fn delete_file(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Query(q): Query<PathQuery>) -> AppResult<Json<serde_json::Value>> {
    let root = server_folder(&state, id).await?;
    let path = q.path.ok_or_else(|| anyhow::anyhow!("parametre path manquant"))?;
    files::delete_path(&root, &path)?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct ReadFileQuery {
    path: Option<String>,
    /// `1` : seulement la fin du fichier, en lecture seule (journaux trop gros pour l'éditeur).
    tail: Option<u8>,
}

async fn read_file(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Query(q): Query<ReadFileQuery>) -> AppResult<Json<serde_json::Value>> {
    let root = server_folder(&state, id).await?;
    let path = q.path.ok_or_else(|| anyhow::anyhow!("parametre path manquant"))?;
    let max = state.config.read().await.editor_max_bytes();
    if q.tail == Some(1) {
        let (content, truncated) = tokio::task::spawn_blocking(move || files::read_text_tail(&root, &path, max.min(8 * 1024 * 1024))).await
            .map_err(|e| anyhow::anyhow!("erreur interne: {e}"))??;
        return Ok(Json(json!({ "content": content, "truncated": truncated, "read_only": true })));
    }
    let size = files::safe_join(&root, &path).ok().and_then(|p| std::fs::metadata(p).ok()).map(|m| m.len());
    let content = files::read_text_file_max(&root, &path, max)?;
    Ok(Json(json!({ "content": content, "size": size, "max_bytes": max })))
}

#[derive(Deserialize)]
struct WriteFileBody {
    path: String,
    content: String,
}

async fn write_file(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Json(body): Json<WriteFileBody>) -> AppResult<Json<serde_json::Value>> {
    let root = server_folder(&state, id).await?;
    files::write_text_file(&root, &body.path, &body.content)?;
    Ok(Json(json!({ "ok": true })))
}

/// Sert un fichier du serveur tel quel : affichage (images) ou téléchargement (`download=1`, ou tout fichier
/// qui n'est pas une image). Le contenu est servi avec `nosniff` et un bac à sable : même un SVG piégé ne peut
/// rien exécuter dans la page.
#[derive(Deserialize)]
struct RawQuery {
    path: String,
    download: Option<u8>,
}

const MAX_RAW_BYTES: u64 = 64 * 1024 * 1024;

async fn raw_file(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Query(q): Query<RawQuery>) -> AppResult<impl IntoResponse> {
    let root = server_folder(&state, id).await?;
    let path = files::safe_join(&root, &q.path)?;
    let meta = tokio::fs::metadata(&path).await.map_err(|_| anyhow::anyhow!("fichier introuvable"))?;
    if !meta.is_file() {
        return Err(AppError(anyhow::anyhow!("ce n'est pas un fichier")));
    }
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "fichier".into());
    let (mime, inline) = files::mime_for(&name);
    let as_attachment = q.download == Some(1) || !inline;
    if !as_attachment && meta.len() > MAX_RAW_BYTES {
        return Err(AppError(anyhow::anyhow!("image trop volumineuse pour l'apercu (maximum {} Mo) : telechargez-la", MAX_RAW_BYTES / 1_048_576)));
    }
    let file = tokio::fs::File::open(&path).await?;
    let body = Body::from_stream(tokio_util::io::ReaderStream::new(file));
    let safe_name: String = name.chars().map(|c| if c.is_ascii_graphic() && c != '"' && c != '\\' { c } else { '_' }).collect();
    let disposition = if as_attachment { format!("attachment; filename=\"{safe_name}\"") } else { "inline".to_string() };
    let headers = [
        (header::CONTENT_TYPE, mime.to_string()),
        (header::CONTENT_DISPOSITION, disposition),
        (header::CONTENT_LENGTH, meta.len().to_string()),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_string()),
        (header::CONTENT_SECURITY_POLICY, "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:".to_string()),
        (header::CACHE_CONTROL, "no-cache".to_string()),
    ];
    Ok((headers, body))
}

#[derive(Deserialize)]
struct MkdirBody {
    path: String,
}

async fn mkdir_file(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Json(body): Json<MkdirBody>) -> AppResult<Json<serde_json::Value>> {
    let root = server_folder(&state, id).await?;
    if let Some(name) = body.path.trim_end_matches('/').rsplit('/').next() {
        files::valid_entry_name(name)?;
    }
    files::make_dir(&root, &body.path)?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct MoveBody {
    from: String,
    to: String,
}

async fn move_file(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Json(body): Json<MoveBody>) -> AppResult<Json<serde_json::Value>> {
    let root = server_folder(&state, id).await?;
    files::move_path(&root, &body.from, &body.to)?;
    Ok(Json(json!({ "ok": true })))
}

async fn copy_file(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Json(body): Json<MoveBody>) -> AppResult<Json<serde_json::Value>> {
    let root = server_folder(&state, id).await?;
    tokio::task::spawn_blocking(move || files::copy_path(&root, &body.from, &body.to)).await
        .map_err(|e| anyhow::anyhow!("erreur interne: {e}"))??;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
struct RenameBody {
    path: String,
    new_name: String,
}

async fn rename_file(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Json(body): Json<RenameBody>) -> AppResult<Json<serde_json::Value>> {
    let root = server_folder(&state, id).await?;
    let to = files::rename_path(&root, &body.path, &body.new_name)?;
    Ok(Json(json!({ "ok": true, "path": to })))
}

// ───────────────────────── icône du serveur ─────────────────────────

async fn get_icon(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<axum::response::Response> {
    let root = server_folder(&state, id).await?;
    match crate::servericon::read(&root) {
        Some(bytes) => Ok((
            [(header::CONTENT_TYPE, "image/png"), (header::CACHE_CONTROL, "no-cache"), (header::X_CONTENT_TYPE_OPTIONS, "nosniff")],
            bytes,
        ).into_response()),
        None => Ok(axum::http::StatusCode::NOT_FOUND.into_response()),
    }
}

/// Reçoit l'icône déjà redimensionnée en PNG 64x64 par le navigateur (corps = le PNG brut).
async fn set_icon(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, body: axum::body::Bytes) -> AppResult<Json<serde_json::Value>> {
    let root = server_folder(&state, id).await?;
    crate::servericon::save(&root, &body)?;
    Ok(Json(json!({ "ok": true })))
}

async fn delete_icon(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<serde_json::Value>> {
    let root = server_folder(&state, id).await?;
    let removed = crate::servericon::remove(&root)?;
    Ok(Json(json!({ "ok": true, "removed": removed })))
}

#[derive(Deserialize)]
struct FetchIconBody {
    /// `hôte` ou `hôte:port` d'un serveur Minecraft Java dont on veut reprendre l'icône. Vide = ce serveur-ci.
    address: Option<String>,
}

async fn fetch_icon(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Json(body): Json<FetchIconBody>) -> AppResult<Json<serde_json::Value>> {
    let entry = {
        let servers = state.servers.read().await;
        servers.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?
    };
    let (host, port) = match body.address.as_deref().map(str::trim).filter(|a| !a.is_empty()) {
        Some(a) => crate::servericon::parse_address(a)?,
        None => ("127.0.0.1".to_string(), entry.port),
    };
    let status = stats::status_json(&host, port, 4000).await?;
    let png = crate::servericon::decode_favicon(&status)?;
    crate::servericon::save(&PathBuf::from(&entry.folder), &png)?;
    Ok(Json(json!({ "ok": true, "from": format!("{host}:{port}") })))
}

// ───────────────────────── configuration de l'interface (côté serveur) ─────────────────────────

async fn get_ui_config(State(state): State<AppState>) -> Json<serde_json::Value> {
    Json(serde_json::Value::Object(crate::uiconfig::load(&state.data_dir).await))
}

async fn put_ui_config(State(state): State<AppState>, Json(patch): Json<serde_json::Map<String, serde_json::Value>>) -> AppResult<Json<serde_json::Value>> {
    let merged = crate::uiconfig::merge_and_save(&state.data_dir, patch).await?;
    Ok(Json(serde_json::Value::Object(merged)))
}

/// Opens a folder inside the server's own directory in the host OS's native
/// file explorer (Explorer/Finder/the desktop's file manager). Only useful
/// when MCManager is being driven from a browser on the same machine as the
/// server (its normal desktop use case) - on a remote Ubuntu box with no screen
/// there is no desktop to open, and the underlying command will simply fail,
/// which we report back rather than silently ignore.
async fn open_in_explorer(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Query(q): Query<PathQuery>) -> AppResult<Json<serde_json::Value>> {
    let root = server_folder(&state, id).await?;
    let target = match q.path.as_deref() {
        Some(p) if !p.is_empty() => files::safe_join(&root, p)?,
        _ => root,
    };
    if !target.exists() {
        return Err(AppError(anyhow::anyhow!("dossier introuvable")));
    }

    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("explorer").arg(&target).spawn();
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(&target).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = std::process::Command::new("xdg-open").arg(&target).spawn();

    result.map_err(|e| anyhow::anyhow!("impossible d'ouvrir l'explorateur de fichiers (pas d'environnement de bureau ?) : {e}"))?;
    Ok(Json(json!({ "ok": true })))
}

async fn upload_file(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, mut multipart: Multipart) -> AppResult<Json<serde_json::Value>> {
    let root = server_folder(&state, id).await?;
    let mut dest_dir = String::new();
    let mut saved = Vec::new();
    while let Some(field) = multipart.next_field().await.map_err(|e| anyhow::anyhow!(e))? {
        let name = field.name().unwrap_or("").to_string();
        if name == "path" {
            dest_dir = String::from_utf8_lossy(&field.bytes().await.map_err(|e| anyhow::anyhow!(e))?).to_string();
            continue;
        }
        let filename = field.file_name().unwrap_or("upload.bin").to_string();
        let data = field.bytes().await.map_err(|e| anyhow::anyhow!(e))?;
        files::save_upload(&root, &dest_dir, &filename, &data).await?;
        saved.push(filename);
    }
    Ok(Json(json!({ "ok": true, "saved": saved })))
}

/// Downloads a zip of `path` (a file or folder inside the server's own
/// directory; empty/missing `path` = the whole server folder). Streams
/// from a temp file rather than buffering the whole archive in memory -
/// world folders can be large - and cleans the temp file up once the
/// response body has been fully sent.
async fn export_files(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Query(q): Query<PathQuery>) -> AppResult<impl IntoResponse> {
    let root = server_folder(&state, id).await?;
    let rel = q.path.unwrap_or_default();
    let root2 = root.clone();
    let rel2 = rel.clone();
    let zip_path = tokio::task::spawn_blocking(move || files::export_zip(&root2, &rel2)).await
        .map_err(|e| anyhow::anyhow!("erreur interne: {e}"))??;

    let download_name = if rel.trim_matches('/').is_empty() {
        "server".to_string()
    } else {
        rel.trim_matches('/').replace('/', "-")
    };

    let file = tokio::fs::File::open(&zip_path).await?;
    let stream = tokio_util::io::ReaderStream::new(file);
    let body = Body::from_stream(stream);

    // Best-effort cleanup: the temp file is removed once the response has
    // been read. If the client disconnects mid-download this can leave a
    // stray file in the OS temp dir - acceptable (the OS cleans its temp
    // dir periodically, and this is bounded by how often exports happen).
    let cleanup_path = zip_path.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(300)).await;
        let _ = tokio::fs::remove_file(&cleanup_path).await;
    });

    let headers = [
        (header::CONTENT_TYPE, "application/zip".to_string()),
        (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{download_name}.zip\"")),
    ];
    Ok((headers, body))
}

/// Uploads a `.zip` (multipart field `file`) and extracts it into `path`
/// (multipart field `path`, optional - defaults to the server root).
/// Extraction is zip-slip safe: see `files::import_zip`.
async fn import_files(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, mut multipart: Multipart) -> AppResult<Json<serde_json::Value>> {
    let root = server_folder(&state, id).await?;
    let mut dest_dir = String::new();
    let mut zip_bytes: Option<bytes::Bytes> = None;
    while let Some(field) = multipart.next_field().await.map_err(|e| anyhow::anyhow!(e))? {
        let name = field.name().unwrap_or("").to_string();
        if name == "path" {
            dest_dir = String::from_utf8_lossy(&field.bytes().await.map_err(|e| anyhow::anyhow!(e))?).to_string();
            continue;
        }
        if name == "file" {
            zip_bytes = Some(field.bytes().await.map_err(|e| anyhow::anyhow!(e))?);
        }
    }
    let zip_bytes = zip_bytes.ok_or_else(|| anyhow::anyhow!("aucun fichier .zip recu"))?;
    let count = tokio::task::spawn_blocking(move || files::import_zip(&root, &dest_dir, &zip_bytes)).await
        .map_err(|e| anyhow::anyhow!("erreur interne: {e}"))??;
    Ok(Json(json!({ "ok": true, "extracted": count })))
}

// ───────────────────────── addons (mods/plugins) ─────────────────────────

async fn list_addons(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<Vec<AddonInfo>>> {
    let entry = {
        let servers = state.servers.read().await;
        servers.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?
    };
    let list = files::list_addons(&PathBuf::from(&entry.folder), entry.loader)?;
    Ok(Json(list))
}

async fn toggle_addon(State(state): State<AppState>, AxPath((id, file)): AxPath<(Uuid, String)>) -> AppResult<Json<serde_json::Value>> {
    let entry = {
        let servers = state.servers.read().await;
        servers.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?
    };
    files::toggle_addon(&PathBuf::from(&entry.folder), entry.loader, &file)?;
    Ok(Json(json!({ "ok": true })))
}

async fn delete_addon(State(state): State<AppState>, AxPath((id, file)): AxPath<(Uuid, String)>) -> AppResult<Json<serde_json::Value>> {
    let entry = {
        let servers = state.servers.read().await;
        servers.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?
    };
    files::delete_addon(&PathBuf::from(&entry.folder), entry.loader, &file)?;
    Ok(Json(json!({ "ok": true })))
}

// ───────────────────────── schematics ─────────────────────────

async fn list_schematics(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<Vec<files::FileEntry>>> {
    let entry = {
        let servers = state.servers.read().await;
        servers.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?
    };
    let dir = files::schematics_dir(&PathBuf::from(&entry.folder));
    tokio::fs::create_dir_all(&dir).await.ok();
    let mut out = Vec::new();
    if let Ok(mut rd) = tokio::fs::read_dir(&dir).await {
        while let Ok(Some(e)) = rd.next_entry().await {
            if let Ok(meta) = e.metadata().await {
                out.push(files::FileEntry { name: e.file_name().to_string_lossy().to_string(), is_dir: meta.is_dir(), size_bytes: meta.len(), modified: None });
            }
        }
    }
    Ok(Json(out))
}

async fn upload_schematic(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, mut multipart: Multipart) -> AppResult<Json<serde_json::Value>> {
    let entry = {
        let servers = state.servers.read().await;
        servers.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?
    };
    let dir = files::schematics_dir(&PathBuf::from(&entry.folder));
    tokio::fs::create_dir_all(&dir).await?;
    let mut saved = Vec::new();
    while let Some(field) = multipart.next_field().await.map_err(|e| anyhow::anyhow!(e))? {
        let filename = field.file_name().unwrap_or("upload.schem").to_string();
        if !(filename.ends_with(".schem") || filename.ends_with(".schematic")) {
            continue;
        }
        let data = field.bytes().await.map_err(|e| anyhow::anyhow!(e))?;
        tokio::fs::write(dir.join(&filename), &data).await?;
        saved.push(filename);
    }
    Ok(Json(json!({ "ok": true, "saved": saved })))
}

async fn delete_schematic(State(state): State<AppState>, AxPath((id, file)): AxPath<(Uuid, String)>) -> AppResult<Json<serde_json::Value>> {
    let entry = {
        let servers = state.servers.read().await;
        servers.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?
    };
    let dir = files::schematics_dir(&PathBuf::from(&entry.folder));
    tokio::fs::remove_file(dir.join(file)).await.map_err(|e| anyhow::anyhow!(e))?;
    Ok(Json(json!({ "ok": true })))
}

// ───────────────────────── backups ─────────────────────────

async fn list_backups(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<Vec<BackupInfo>>> {
    let list = backup::list_backups(&state.data_dir, &id)?;
    Ok(Json(list))
}

async fn create_backup(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<serde_json::Value>> {
    let total = start_backup(&state, id).await?;
    Ok(Json(json!({ "ok": true, "started": true, "total": total })))
}

/// Lance une sauvegarde en arrière-plan et renvoie le nombre d'éléments à archiver.
/// Partagé par la route REST et par l'assistant (outil `create_backup`).
pub(crate) async fn start_backup(state: &AppState, id: Uuid) -> anyhow::Result<u64> {
    let entry = {
        let servers = state.servers.read().await;
        servers.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?
    };
    if state.backup_progress.read().await.contains_key(&id) {
        anyhow::bail!("une sauvegarde est deja en cours pour ce serveur");
    }
    let folder = PathBuf::from(&entry.folder);
    let folder_for_count = folder.clone();
    let total = tokio::task::spawn_blocking(move || backup::count_entries(&folder_for_count)).await
        .map_err(|e| anyhow::anyhow!("erreur interne: {e}"))?;
    let done = Arc::new(AtomicU64::new(0));
    state.backup_progress.write().await.insert(id, BackupProgress { done: done.clone(), total });

    let state2 = state.clone();
    let data_dir = state.data_dir.clone();
    let hot_bedrock = entry.loader.is_official_bedrock() && state.runtime.read().await.get(&id).map(|r| r.running).unwrap_or(false);
    tokio::spawn(async move {
        let folder2 = folder.clone();
        let done2 = done.clone();
        // Serveur officiel Bedrock en marche : `save hold` fige l'écriture, on copie les longueurs exactes, puis `save resume`.
        let limits = if hot_bedrock {
            match bedrock::save_hold(&state2, id).await {
                Ok(l) => Some(l),
                Err(e) => {
                    tracing::error!("Sauvegarde Bedrock de {id} impossible : {e}");
                    bedrock::save_resume(&state2, id).await;
                    state2.backup_progress.write().await.remove(&id);
                    return;
                }
            }
        } else {
            None
        };
        let result = tokio::task::spawn_blocking(move || backup::create_backup_limited(&data_dir, &id, &folder2, done2, limits.as_ref())).await;
        if hot_bedrock {
            bedrock::save_resume(&state2, id).await;
        }
        state2.backup_progress.write().await.remove(&id);
        match result {
            Ok(Ok(name)) => {
                tracing::info!("Sauvegarde {name} terminee pour {id}");
                backup::after_backup_created(&state2, id, &name).await;
            }
            Ok(Err(e)) => tracing::error!("Echec de sauvegarde pour {id}: {e}"),
            Err(e) => tracing::error!("Tache de sauvegarde annulee pour {id}: {e}"),
        }
    });
    Ok(total)
}

async fn backup_progress(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> Json<serde_json::Value> {
    let bp = state.backup_progress.read().await;
    match bp.get(&id) {
        Some(p) => Json(json!({
            "running": true,
            "done": p.done.load(Ordering::Relaxed),
            "total": p.total,
        })),
        None => Json(json!({ "running": false })),
    }
}

async fn restore_backup(State(state): State<AppState>, AxPath((id, name)): AxPath<(Uuid, String)>) -> AppResult<Json<serde_json::Value>> {
    let entry = {
        let servers = state.servers.read().await;
        servers.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?
    };
    {
        let runtime = state.runtime.read().await;
        if let Some(rt) = runtime.get(&id) {
            if rt.running {
                return Err(AppError(anyhow::anyhow!("arretez le serveur avant de restaurer une sauvegarde")));
            }
        }
    }
    let data_dir = state.data_dir.clone();
    let folder = PathBuf::from(&entry.folder);
    tokio::task::spawn_blocking(move || backup::restore_backup(&data_dir, &id, &name, &folder))
        .await.map_err(|e| anyhow::anyhow!("erreur interne: {e}"))??;
    Ok(Json(json!({ "ok": true })))
}

async fn delete_backup(State(state): State<AppState>, AxPath((id, name)): AxPath<(Uuid, String)>) -> AppResult<Json<serde_json::Value>> {
    backup::delete_backup(&state.data_dir, &id, &name)?;
    Ok(Json(json!({ "ok": true })))
}

// ───────────────────────── marketplace ─────────────────────────

#[derive(Deserialize)]
struct SearchQuery {
    q: Option<String>,
    #[serde(rename = "type")]
    project_type: Option<String>,
    loader: Option<String>,
    version: Option<String>,
    /// `modrinth` (défaut) ou `curseforge`.
    source: Option<String>,
}

fn is_curseforge(source: &Option<String>) -> bool {
    source.as_deref().map(|s| s.eq_ignore_ascii_case("curseforge")).unwrap_or(false)
}

async fn curseforge_key(state: &AppState) -> AppResult<String> {
    crate::curseforge::load_key(&state.data_dir).await.ok_or_else(|| AppError(anyhow::anyhow!(
        "CurseForge demande une cle API gratuite : creez-la sur https://console.curseforge.com puis collez-la dans le Marketplace (sources)"
    )))
}

async fn marketplace_sources(State(state): State<AppState>) -> Json<serde_json::Value> {
    Json(json!({ "modrinth": true, "curseforge": crate::curseforge::load_key(&state.data_dir).await.is_some() }))
}

async fn get_curseforge_config(State(state): State<AppState>) -> Json<serde_json::Value> {
    Json(json!({ "configured": crate::curseforge::load_key(&state.data_dir).await.is_some(), "from_env": std::env::var("CURSEFORGE_API_KEY").map(|k| !k.trim().is_empty()).unwrap_or(false) }))
}

#[derive(Deserialize)]
struct CurseforgeConfigBody {
    /// Vide ou absent = supprimer la clé.
    api_key: Option<String>,
}

async fn put_curseforge_config(State(state): State<AppState>, Json(body): Json<CurseforgeConfigBody>) -> AppResult<Json<serde_json::Value>> {
    crate::curseforge::save_key(&state.data_dir, body.api_key.as_deref()).await?;
    Ok(Json(json!({ "ok": true, "configured": crate::curseforge::load_key(&state.data_dir).await.is_some() })))
}

async fn marketplace_search(State(state): State<AppState>, Query(q): Query<SearchQuery>) -> AppResult<Json<Vec<modrinth::SearchHit>>> {
    let project_type = q.project_type.as_deref().unwrap_or("mod");
    let loader = q.loader.as_deref().filter(|l| !l.is_empty());
    let hits = if is_curseforge(&q.source) {
        let key = curseforge_key(&state).await?;
        crate::curseforge::search(&state.http, &key, q.q.as_deref().unwrap_or(""), project_type == "plugin", loader, q.version.as_deref(), 30).await?
    } else {
        modrinth::search(&state.http, q.q.as_deref().unwrap_or(""), project_type, loader, q.version.as_deref().filter(|v| !v.is_empty()), 30).await?
    };
    Ok(Json(hits))
}

async fn marketplace_versions(State(state): State<AppState>, AxPath(id): AxPath<String>, Query(q): Query<SearchQuery>) -> AppResult<Json<Vec<modrinth::ProjectVersion>>> {
    let versions = if is_curseforge(&q.source) {
        let key = curseforge_key(&state).await?;
        crate::curseforge::project_files(&state.http, &key, &id, q.project_type.as_deref() == Some("plugin"), q.loader.as_deref().filter(|l| !l.is_empty()), q.version.as_deref()).await?
    } else {
        modrinth::project_versions(&state.http, &id, q.loader.as_deref(), q.version.as_deref()).await?
    };
    Ok(Json(versions))
}

#[derive(Deserialize)]
struct InstallBody {
    project_id: String,
    version_id: Option<String>,
    /// `modrinth` (défaut) ou `curseforge`.
    source: Option<String>,
}

async fn marketplace_install(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Json(body): Json<InstallBody>) -> AppResult<Json<serde_json::Value>> {
    let entry = {
        let servers = state.servers.read().await;
        servers.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?
    };
    let dest = PathBuf::from(&entry.folder).join(entry.loader.addon_dir());

    if is_curseforge(&body.source) {
        let key = curseforge_key(&state).await?;
        let loader = entry.loader.modrinth_loader();
        let plugins = !entry.loader.is_modded();
        let mut files = crate::curseforge::project_files(&state.http, &key, &body.project_id, plugins, Some(loader), Some(&entry.mc_version)).await?;
        let version = match &body.version_id {
            Some(vid) => files.into_iter().find(|v| &v.id == vid).ok_or_else(|| anyhow::anyhow!("version introuvable"))?,
            None => {
                if files.is_empty() {
                    return Err(AppError(anyhow::anyhow!("aucun fichier CurseForge compatible avec {} {}", loader, entry.mc_version)));
                }
                files.remove(0)
            }
        };
        let filename = crate::curseforge::download_file(&state.http, &key, &body.project_id, &version, &dest).await?;
        return Ok(Json(json!({ "ok": true, "file": filename, "version": version.version_number, "source": "curseforge" })));
    }

    let version = match body.version_id {
        Some(vid) => modrinth::project_versions(&state.http, &body.project_id, None, None).await?
            .into_iter().find(|v| v.id == vid).ok_or_else(|| anyhow::anyhow!("version introuvable"))?,
        None => modrinth::latest_matching_version(&state.http, &body.project_id, entry.loader.modrinth_loader(), &entry.mc_version).await?
            .ok_or_else(|| anyhow::anyhow!("aucune version compatible trouvee pour ce serveur"))?,
    };
    let filename = modrinth::download_version_file(&state.http, &version, &dest).await?;
    Ok(Json(json!({ "ok": true, "file": filename, "version": version.version_number, "source": "modrinth" })))
}

async fn install_preset(State(state): State<AppState>, AxPath((id, key)): AxPath<(Uuid, String)>) -> AppResult<Json<serde_json::Value>> {
    let entry = {
        let servers = state.servers.read().await;
        servers.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?
    };
    let preset = presets::all().into_iter().find(|p| p.key == key).ok_or_else(|| anyhow::anyhow!("preset inconnu"))?;
    let version = modrinth::latest_matching_version(&state.http, &preset.modrinth_slug, entry.loader.modrinth_loader(), &entry.mc_version).await?
        .ok_or_else(|| anyhow::anyhow!("{} n'est pas disponible pour ce loader/cette version", preset.label))?;
    let dest = PathBuf::from(&entry.folder).join(entry.loader.addon_dir());
    let filename = modrinth::download_version_file(&state.http, &version, &dest).await?;
    Ok(Json(json!({ "ok": true, "file": filename })))
}

/// Powers the "add all performance mods/plugins" button: installs every
/// curated preset in the given category (currently just "Performance",
/// e.g. Chunky/Lithium/spark) that's compatible with this server's loader,
/// in one click. Installs are independent - one failing (e.g. no build for
/// this MC version yet) doesn't stop the rest, and each result is reported
/// back individually so the UI can show exactly what happened.
async fn install_preset_category(State(state): State<AppState>, AxPath((id, category)): AxPath<(Uuid, String)>) -> AppResult<Json<Vec<serde_json::Value>>> {
    let entry = {
        let servers = state.servers.read().await;
        servers.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?
    };
    let matching: Vec<_> = presets::all().into_iter()
        .filter(|p| p.category.eq_ignore_ascii_case(&category) && p.loaders.contains(&entry.loader.as_str().to_string()))
        .collect();
    if matching.is_empty() {
        return Err(AppError(anyhow::anyhow!("aucun preset '{category}' compatible avec ce type de serveur")));
    }
    let dest = PathBuf::from(&entry.folder).join(entry.loader.addon_dir());
    let mut results = Vec::new();
    for preset in matching {
        let outcome = async {
            let version = modrinth::latest_matching_version(&state.http, &preset.modrinth_slug, entry.loader.modrinth_loader(), &entry.mc_version).await?
                .ok_or_else(|| anyhow::anyhow!("aucune version compatible"))?;
            modrinth::download_version_file(&state.http, &version, &dest).await
        }.await;
        match outcome {
            Ok(filename) => results.push(json!({ "key": preset.key, "label": preset.label, "ok": true, "file": filename })),
            Err(e) => results.push(json!({ "key": preset.key, "label": preset.label, "ok": false, "error": e.to_string() })),
        }
    }
    Ok(Json(results))
}

#[derive(Deserialize)]
struct AddManagedAddonBody {
    project_id: String,
    label: String,
}

async fn add_managed_addon(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Json(body): Json<AddManagedAddonBody>) -> AppResult<Json<ServerEntry>> {
    let mut servers = state.servers.write().await;
    let entry = servers.get_mut(&id).ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?;
    if !entry.managed_addons.iter().any(|m| m.project_id == body.project_id) {
        entry.managed_addons.push(crate::models::ManagedAddon { project_id: body.project_id, label: body.label });
    }
    let updated = entry.clone();
    drop(servers);
    save_servers(&state).await?;
    Ok(Json(updated))
}

/// "Start tracking" for a mod/plugin that's already sitting in the
/// mods/plugins folder (installed by hand, or before managed-addons
/// existed) - identifies it by file hash via Modrinth (same lookup
/// `check_addon_updates` already uses) rather than requiring the user to
/// know its project slug/ID.
async fn track_existing_addon(State(state): State<AppState>, AxPath((id, file_name)): AxPath<(Uuid, String)>) -> AppResult<Json<ServerEntry>> {
    let entry = {
        let servers = state.servers.read().await;
        servers.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?
    };
    let path = PathBuf::from(&entry.folder).join(entry.loader.addon_dir()).join(&file_name);
    let bytes = tokio::fs::read(&path).await.map_err(|_| anyhow::anyhow!("fichier introuvable"))?;
    let hash = sha512_hex(&bytes);
    let info = modrinth::identify_by_hash(&state.http, &hash).await?
        .ok_or_else(|| anyhow::anyhow!("ce fichier n'a pas ete reconnu par Modrinth (installe manuellement depuis une autre source ?)"))?;
    let project_id = info["project_id"].as_str().unwrap_or_default().to_string();
    if project_id.is_empty() {
        return Err(anyhow::anyhow!("projet Modrinth introuvable pour ce fichier").into());
    }
    let label = file_name.trim_end_matches(".jar").to_string();

    let mut servers = state.servers.write().await;
    let entry = servers.get_mut(&id).ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?;
    if !entry.managed_addons.iter().any(|m| m.project_id == project_id) {
        entry.managed_addons.push(crate::models::ManagedAddon { project_id, label });
    }
    let updated = entry.clone();
    drop(servers);
    save_servers(&state).await?;
    Ok(Json(updated))
}

async fn remove_managed_addon(State(state): State<AppState>, AxPath((id, project_id)): AxPath<(Uuid, String)>) -> AppResult<Json<ServerEntry>> {
    let mut servers = state.servers.write().await;
    let entry = servers.get_mut(&id).ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?;
    entry.managed_addons.retain(|m| m.project_id != project_id);
    let updated = entry.clone();
    drop(servers);
    save_servers(&state).await?;
    Ok(Json(updated))
}

/// Downloads the latest loader+MC-version-compatible build of every
/// user-defined "managed" mod/plugin, replacing any older build of the same
/// project already installed (identified via Modrinth's file-hash lookup,
/// same mechanism as `check_addon_updates`) so re-syncing never leaves
/// duplicate jars of the same plugin behind.
async fn sync_managed_addons(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<Vec<serde_json::Value>>> {
    let entry = {
        let servers = state.servers.read().await;
        servers.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?
    };
    if entry.managed_addons.is_empty() {
        return Ok(Json(vec![]));
    }
    let dir = PathBuf::from(&entry.folder).join(entry.loader.addon_dir());
    tokio::fs::create_dir_all(&dir).await.ok();

    let mut results = Vec::new();
    for managed in &entry.managed_addons {
        let outcome = async {
            let version = modrinth::latest_matching_version(&state.http, &managed.project_id, entry.loader.modrinth_loader(), &entry.mc_version).await?
                .ok_or_else(|| anyhow::anyhow!("aucune version compatible pour {}/{}", entry.loader.as_str(), entry.mc_version))?;

            // Remove any existing file(s) belonging to the same project
            // before writing the fresh one.
            if let Ok(mut rd) = tokio::fs::read_dir(&dir).await {
                while let Ok(Some(f)) = rd.next_entry().await {
                    let Ok(bytes) = tokio::fs::read(f.path()).await else { continue };
                    let hash = sha512_hex(&bytes);
                    if let Ok(Some(info)) = modrinth::identify_by_hash(&state.http, &hash).await {
                        if info["project_id"].as_str() == Some(managed.project_id.as_str()) {
                            tokio::fs::remove_file(f.path()).await.ok();
                        }
                    }
                }
            }

            modrinth::download_version_file(&state.http, &version, &dir).await
        }.await;
        match outcome {
            Ok(filename) => results.push(json!({ "project_id": managed.project_id, "label": managed.label, "ok": true, "file": filename })),
            Err(e) => results.push(json!({ "project_id": managed.project_id, "label": managed.label, "ok": false, "error": e.to_string() })),
        }
    }
    Ok(Json(results))
}

#[derive(Deserialize)]
struct DiagnosticQuery {
    timeout_secs: Option<u64>,
}

/// Runs the automated crash-cause isolation pass (see `debug.rs`). Blocks
/// until finished - for a server with many addons at the default 45s/addon
/// timeout this can take several minutes, so the frontend also watches the
/// normal console WebSocket for live "[Debug] ..." progress lines rather
/// than only waiting on this response.
async fn run_crash_diagnostic(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Query(q): Query<DiagnosticQuery>) -> AppResult<Json<debug::DiagnosticReport>> {
    let timeout_secs = q.timeout_secs.unwrap_or(45).clamp(5, 120);
    let report = debug::run_crash_diagnostic(state, id, timeout_secs).await?;
    Ok(Json(report))
}

async fn get_server_history(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<history::ServerHistory>> {
    Ok(Json(history::get(&state.data_dir, id).await))
}

#[derive(Deserialize)]
struct SaveAiConfigBody {
    provider: String,
    /// Empty string = "keep the currently saved key" (so changing just the
    /// model or base URL doesn't force re-pasting the API key every time).
    api_key: String,
    model: String,
    #[serde(default)]
    ollama_base_url: String,
    #[serde(default)]
    omniroute_base_url: String,
    /// `off` | `read` | `ask` | `auto` ; vide = on garde le réglage actuel.
    #[serde(default)]
    tools_mode: String,
}

#[derive(Serialize)]
struct AiConfigView {
    provider: String,
    model: String,
    ollama_base_url: String,
    omniroute_base_url: String,
    tools_mode: String,
    has_key: bool,
    masked_key: String,
}

async fn get_ai_config(State(state): State<AppState>) -> AppResult<Json<AiConfigView>> {
    let cfg = ai::load_config(&state.data_dir).await;
    Ok(Json(AiConfigView {
        provider: cfg.provider.clone(),
        model: cfg.model.clone(),
        ollama_base_url: cfg.ollama_base_url.clone(),
        omniroute_base_url: cfg.omniroute_base_url.clone(),
        tools_mode: ai_tools::ToolsMode::parse(&cfg.tools_mode).as_str().to_string(),
        has_key: !cfg.api_key.is_empty(),
        masked_key: cfg.masked_key(),
    }))
}

async fn save_ai_config(State(state): State<AppState>, Json(body): Json<SaveAiConfigBody>) -> AppResult<Json<AiConfigView>> {
    let mut cfg = ai::load_config(&state.data_dir).await;
    cfg.provider = body.provider;
    if !body.api_key.trim().is_empty() {
        cfg.api_key = body.api_key.trim().to_string();
    }
    cfg.model = body.model;
    cfg.ollama_base_url = body.ollama_base_url;
    cfg.omniroute_base_url = body.omniroute_base_url;
    if !body.tools_mode.trim().is_empty() {
        cfg.tools_mode = ai_tools::ToolsMode::parse(&body.tools_mode).as_str().to_string();
    }
    ai::save_config(&state.data_dir, &cfg).await?;
    Ok(Json(AiConfigView {
        provider: cfg.provider.clone(),
        model: cfg.model.clone(),
        ollama_base_url: cfg.ollama_base_url.clone(),
        omniroute_base_url: cfg.omniroute_base_url.clone(),
        tools_mode: ai_tools::ToolsMode::parse(&cfg.tools_mode).as_str().to_string(),
        has_key: !cfg.api_key.is_empty(),
        masked_key: cfg.masked_key(),
    }))
}

async fn list_ai_models(State(state): State<AppState>) -> AppResult<Json<Vec<String>>> {
    let cfg = ai::load_config(&state.data_dir).await;
    let models = ai::list_models(&state.http, &cfg).await?;
    Ok(Json(models))
}

#[derive(Deserialize)]
struct AiChatBody {
    message: String,
    #[serde(default)]
    history: Vec<ai::ChatMessage>,
    /// Optional: which server this conversation is about, so the assistant
    /// gets real context (loader/version/addons/status) instead of guessing.
    server_id: Option<Uuid>,
}

/// Instantané lisible du serveur concerné, inséré dans le prompt système.
async fn ai_context(state: &AppState, server_id: Option<Uuid>) -> String {
    let none = "aucun serveur selectionne".to_string();
    let Some(id) = server_id else { return none };
    if let Some(label) = state.hub.label_for_server(id).await {
        return format!("Serveur distant sur la machine \"{label}\" (non pilotable par l'assistant)");
    }
    let servers = state.servers.read().await;
    let Some(entry) = servers.get(&id) else { return none };
    let running = state.runtime.read().await.get(&id).map(|rt| rt.running).unwrap_or(false);
    let addons = files::list_addons(&PathBuf::from(&entry.folder), entry.loader).unwrap_or_default();
    let addon_list = if addons.is_empty() {
        "aucun".to_string()
    } else {
        addons.iter().map(|a| format!("{} ({})", a.file_name, if a.enabled { "actif" } else { "desactive" })).collect::<Vec<_>>().join(", ")
    };
    format!(
        "Serveur \"{}\" - {} {} - {} - mods/plugins installes : {}",
        entry.name, entry.loader.as_str(), entry.mc_version,
        if running { "en cours d'execution" } else { "arrete" },
        addon_list
    )
}

/// Qui parle (pour l'audit) : le compte connecté en mode serveur, « local » sinon.
fn ai_actor(user: &Option<axum::Extension<crate::auth::User>>, peer: &Option<axum::extract::ConnectInfo<std::net::SocketAddr>>) -> (String, String) {
    let name = user.as_ref().map(|axum::Extension(u)| u.username.clone()).unwrap_or_else(|| "local".to_string());
    let ip = peer.as_ref().map(|axum::extract::ConnectInfo(a)| a.ip().to_string()).unwrap_or_default();
    (name, ip)
}

/// Enveloppe non streamée : collecte les événements de l'agent. Sans interface pour confirmer,
/// le mode `ask` y est traité comme `read`.
async fn ai_chat(
    State(state): State<AppState>,
    user: Option<axum::Extension<crate::auth::User>>,
    peer: Option<axum::extract::ConnectInfo<std::net::SocketAddr>>,
    Json(body): Json<AiChatBody>,
) -> AppResult<Json<serde_json::Value>> {
    let cfg = ai::load_config(&state.data_dir).await;
    let context = ai_context(&state, body.server_id).await;
    let (name, ip) = ai_actor(&user, &peer);
    let params = ai_agent::AgentParams::new(state.clone(), cfg, body.server_id, context, name, ip);
    let out = ai_agent::run_collect(params, body.history, body.message).await?;
    Ok(Json(json!({ "reply": out.reply, "tools": out.tools })))
}

/// Flux SSE : `delta`, `tool_start`, `tool_end`, `error`, `done`. L'agent tourne dans une tâche et s'arrête
/// dès que le navigateur coupe la connexion (le flux est abandonné, le récepteur se ferme).
async fn ai_chat_stream(
    State(state): State<AppState>,
    user: Option<axum::Extension<crate::auth::User>>,
    peer: Option<axum::extract::ConnectInfo<std::net::SocketAddr>>,
    Json(body): Json<AiChatBody>,
) -> axum::response::Response {
    let cfg = ai::load_config(&state.data_dir).await;
    let context = ai_context(&state, body.server_id).await;
    let (name, ip) = ai_actor(&user, &peer);
    let params = ai_agent::AgentParams::new(state.clone(), cfg, body.server_id, context, name, ip);
    let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
    tokio::spawn(ai_agent::run(params, body.history, body.message, tx));
    // Un ping toutes les 15 s de silence : une confirmation peut attendre jusqu'à 2 minutes et les reverse proxys
    // coupent les connexions muettes.
    let stream = futures_util::stream::unfold(rx, |mut rx| async move {
        let chunk = match tokio::time::timeout(crate::ai_stream::SSE_PING_EVERY, rx.recv()).await {
            Ok(Some(ev)) => bytes::Bytes::from(ev.to_sse()),
            Ok(None) => return None,
            Err(_) => bytes::Bytes::from_static(crate::ai_stream::SSE_PING),
        };
        Some((Ok::<_, std::convert::Infallible>(chunk), rx))
    });
    axum::response::Response::builder()
        .header(header::CONTENT_TYPE, "text/event-stream")
        .header(header::CACHE_CONTROL, "no-cache")
        .header("X-Accel-Buffering", "no")
        .body(Body::from_stream(stream))
        .unwrap_or_default()
}

#[derive(Deserialize)]
struct AiApproveBody {
    id: String,
    approve: bool,
}

/// Réponse de l'utilisateur à une demande de confirmation d'outil (voir `ai_tools::wait_approval`).
async fn ai_approve(Json(body): Json<AiApproveBody>) -> AppResult<Json<serde_json::Value>> {
    if ai_tools::resolve_approval(&body.id, body.approve) {
        Ok(Json(json!({ "ok": true })))
    } else {
        Err(AppError(anyhow::anyhow!("demande inconnue ou expiree")))
    }
}

#[derive(Serialize)]
struct NtfyConfigView {
    enabled: bool,
    server_url: String,
    topic: String,
    has_token: bool,
    notify_crash: bool,
    notify_backup: bool,
    notify_scheduled_restart: bool,
    notify_auto_stop: bool,
    notify_player_join_leave: bool,
}

impl From<&ntfy::NtfyConfig> for NtfyConfigView {
    fn from(cfg: &ntfy::NtfyConfig) -> Self {
        NtfyConfigView {
            enabled: cfg.enabled,
            server_url: cfg.server_url.clone(),
            topic: cfg.topic.clone(),
            has_token: !cfg.auth_token.is_empty(),
            notify_crash: cfg.notify_crash,
            notify_backup: cfg.notify_backup,
            notify_scheduled_restart: cfg.notify_scheduled_restart,
            notify_auto_stop: cfg.notify_auto_stop,
            notify_player_join_leave: cfg.notify_player_join_leave,
        }
    }
}

async fn get_ntfy_config(State(state): State<AppState>) -> AppResult<Json<NtfyConfigView>> {
    let cfg = ntfy::load_config(&state.data_dir).await;
    Ok(Json((&cfg).into()))
}

#[derive(Deserialize)]
struct SaveNtfyConfigBody {
    enabled: bool,
    server_url: String,
    topic: String,
    /// Empty string = keep the currently saved token.
    auth_token: String,
    notify_crash: bool,
    notify_backup: bool,
    notify_scheduled_restart: bool,
    notify_auto_stop: bool,
    notify_player_join_leave: bool,
}

async fn save_ntfy_config(State(state): State<AppState>, Json(body): Json<SaveNtfyConfigBody>) -> AppResult<Json<NtfyConfigView>> {
    let mut cfg = ntfy::load_config(&state.data_dir).await;
    cfg.enabled = body.enabled;
    cfg.server_url = body.server_url;
    cfg.topic = body.topic;
    if !body.auth_token.trim().is_empty() {
        cfg.auth_token = body.auth_token.trim().to_string();
    }
    cfg.notify_crash = body.notify_crash;
    cfg.notify_backup = body.notify_backup;
    cfg.notify_scheduled_restart = body.notify_scheduled_restart;
    cfg.notify_auto_stop = body.notify_auto_stop;
    cfg.notify_player_join_leave = body.notify_player_join_leave;
    ntfy::save_config(&state.data_dir, &cfg).await?;
    Ok(Json((&cfg).into()))
}

async fn test_ntfy(State(state): State<AppState>) -> AppResult<Json<serde_json::Value>> {
    let cfg = ntfy::load_config(&state.data_dir).await;
    ntfy::send_test(&state.http, &cfg).await?;
    Ok(Json(json!({ "ok": true })))
}

// ───────────────────────── Journal d'audit ─────────────────────────

/// Journal d'audit (administrateurs : voir `perm.rs`, la route n'est dans aucune liste blanche).
async fn get_audit(State(state): State<AppState>, Query(q): Query<crate::audit::Query>) -> Json<Vec<crate::audit::Entry>> {
    Json(crate::audit::read(&state.data_dir, &q).await)
}

// ───────────────────────── Réseau : domaines, nginx, DNS ─────────────────────────

/// Tous les serveurs connus (locaux + instances jumelées) avec la machine qui les héberge vue d'ici.
async fn known_servers(state: &AppState) -> Vec<(network::KnownServer, Option<String>)> {
    let mut out = Vec::new();
    for (id, s) in state.servers.read().await.iter() {
        out.push((network::KnownServer { id: *id, name: s.name.clone(), port: s.port, backend_host: "127.0.0.1".into(), bedrock: s.loader.is_bedrock() }, None));
    }
    for st in crate::hub::status_snapshot(state).await {
        let host = st.host.rsplit_once(':').map(|(h, _)| h.to_string()).unwrap_or_else(|| st.host.clone());
        for sv in &st.servers {
            if let (Some(id), Some(port)) = (sv["id"].as_str().and_then(|x| Uuid::parse_str(x).ok()), sv["port"].as_u64()) {
                out.push((network::KnownServer { id, name: sv["name"].as_str().unwrap_or("?").to_string(), port: port as u16, backend_host: host.clone(), bedrock: sv["loader"].as_str().map(|l| l.starts_with("bedrock") || l == "pocketmine" || l == "nukkit").unwrap_or(false) }, Some(st.label.clone())));
            }
        }
    }
    out.sort_by(|a, b| a.0.name.to_lowercase().cmp(&b.0.name.to_lowercase()));
    out
}

async fn network_view(state: &AppState, cfg: &network::NetworkConfig) -> serde_json::Value {
    let known = known_servers(state).await;
    let servers: Vec<network::KnownServer> = known.iter().map(|(k, _)| k.clone()).collect();
    let generated = network::generate(cfg, &servers);
    json!({
        "config": cfg,
        "servers": known.iter().map(|(k, remote)| json!({ "id": k.id, "name": k.name, "port": k.port, "remote": remote })).collect::<Vec<_>>(),
        "generated": generated,
    })
}

async fn get_network(State(state): State<AppState>) -> Json<serde_json::Value> {
    let cfg = network::load(&state.data_dir).await;
    Json(network_view(&state, &cfg).await)
}

async fn save_network(State(state): State<AppState>, Json(cfg): Json<network::NetworkConfig>) -> AppResult<Json<serde_json::Value>> {
    network::save(&state.data_dir, &cfg).await?;
    Ok(Json(network_view(&state, &cfg).await))
}

/// Détecte l'IP publique via un service tiers (ipify). Uniquement à la demande de l'utilisateur.
async fn detect_public_ip(State(state): State<AppState>) -> AppResult<Json<serde_json::Value>> {
    let ip = state.http.get("https://api.ipify.org").timeout(std::time::Duration::from_secs(6)).send().await
        .map_err(|e| anyhow::anyhow!("détection impossible : {e}"))?
        .text().await.map_err(|e| anyhow::anyhow!("réponse illisible : {e}"))?;
    let ip = ip.trim().to_string();
    if ip.parse::<std::net::IpAddr>().is_err() {
        return Err(anyhow::anyhow!("réponse inattendue du service de détection").into());
    }
    Ok(Json(json!({ "ip": ip })))
}

#[derive(Deserialize)]
struct GeoBody {
    /// Hôte à situer ; vide = cette machine (son IP publique est détectée d'abord).
    #[serde(default)]
    host: String,
}

/// Situe une machine sur la carte à partir de son IP publique (service ipwho.is), uniquement sur demande.
/// Seule l'adresse IP est envoyée à ce service ; une adresse privée n'est jamais géolocalisable.
async fn geolocate(State(state): State<AppState>, Json(b): Json<GeoBody>) -> AppResult<Json<serde_json::Value>> {
    let timeout = std::time::Duration::from_secs(7);
    let host = network::host_without_port(&b.host);
    if host.len() > 253 || host.chars().any(|c| c.is_control() || c == '/' || c == ' ') {
        return Err(anyhow::anyhow!("adresse invalide").into());
    }
    let ip: std::net::IpAddr = if host.is_empty() {
        let text = state.http.get("https://api.ipify.org").timeout(timeout).send().await.map_err(|e| anyhow::anyhow!("détection de l'IP publique impossible : {e}"))?.text().await?;
        text.trim().parse().map_err(|_| anyhow::anyhow!("réponse inattendue du service de détection"))?
    } else if let Ok(ip) = host.parse() {
        ip
    } else {
        tokio::net::lookup_host((host.as_str(), 0)).await.map_err(|e| anyhow::anyhow!("nom d'hôte introuvable : {e}"))?.next().ok_or_else(|| anyhow::anyhow!("nom d'hôte introuvable"))?.ip()
    };
    if !network::is_public_ip(&ip) {
        return Err(anyhow::anyhow!("{ip} est une adresse privée (réseau local) : elle ne peut pas être située automatiquement, choisissez une ville dans la liste").into());
    }
    let v: serde_json::Value = state.http.get(format!("https://ipwho.is/{ip}")).timeout(timeout).send().await.map_err(|e| anyhow::anyhow!("géolocalisation impossible : {e}"))?.json().await.map_err(|e| anyhow::anyhow!("réponse illisible : {e}"))?;
    if v["success"] != true {
        return Err(anyhow::anyhow!("le service n'a pas pu situer {ip}").into());
    }
    let (lat, lon) = (v["latitude"].as_f64().unwrap_or(f64::NAN), v["longitude"].as_f64().unwrap_or(f64::NAN));
    if !lat.is_finite() || !lon.is_finite() {
        return Err(anyhow::anyhow!("réponse sans coordonnées").into());
    }
    let name = [v["city"].as_str(), v["country"].as_str()].into_iter().flatten().collect::<Vec<_>>().join(", ");
    Ok(Json(json!({ "ip": ip.to_string(), "name": name, "lat": lat, "lon": lon })))
}

// ───────────────────────── Discord ─────────────────────────

#[derive(Serialize)]
struct DiscordConfigView {
    enabled: bool,
    language: String,
    has_token: bool,
    has_webhook: bool,
    guild_id: String,
    channel_id: String,
    operator_user_ids: Vec<String>,
    operator_role_ids: Vec<String>,
    viewer_role_ids: Vec<String>,
    console_view_role_ids: Vec<String>,
    chat_role_ids: Vec<String>,
    servers: std::collections::HashMap<Uuid, discord::ServerChannels>,
    notify_started: bool,
    notify_ready: bool,
    notify_stopped: bool,
    notify_crash: bool,
    notify_backup: bool,
    notify_scheduled_restart: bool,
    notify_auto_stop: bool,
    notify_player_join_leave: bool,
    bot_presence: String,
    activity_type: String,
    activity_text: String,
    join_host: String,
    /// Lien pour ajouter le bot à un serveur Discord (calculé depuis le token, sans appel réseau).
    invite_url: Option<String>,
}

fn discord_view(c: &discord::DiscordConfig) -> DiscordConfigView {
    DiscordConfigView {
        enabled: c.enabled,
        language: c.language.clone(),
        has_token: !c.bot_token.is_empty(),
        has_webhook: !c.webhook_url.is_empty(),
        guild_id: c.guild_id.clone(),
        channel_id: c.channel_id.clone(),
        operator_user_ids: c.operator_user_ids.clone(),
        operator_role_ids: c.operator_role_ids.clone(),
        viewer_role_ids: c.viewer_role_ids.clone(),
        console_view_role_ids: c.console_view_role_ids.clone(),
        chat_role_ids: c.chat_role_ids.clone(),
        servers: c.servers.clone(),
        notify_started: c.notify_started,
        notify_ready: c.notify_ready,
        notify_stopped: c.notify_stopped,
        notify_crash: c.notify_crash,
        notify_backup: c.notify_backup,
        notify_scheduled_restart: c.notify_scheduled_restart,
        notify_auto_stop: c.notify_auto_stop,
        notify_player_join_leave: c.notify_player_join_leave,
        bot_presence: if c.bot_presence.is_empty() { "online".into() } else { c.bot_presence.clone() },
        activity_type: if c.activity_type.is_empty() { "none".into() } else { c.activity_type.clone() },
        activity_text: c.activity_text.clone(),
        join_host: c.join_host.clone(),
        invite_url: discord::invite_url_from_token(&c.bot_token),
    }
}

/// Identifiants Discord : uniquement des chiffres (17 à 20, entier 64 bits).
fn validate_discord_ids(list: &[String], what: &str) -> anyhow::Result<Vec<String>> {
    let mut out = Vec::new();
    for part in list.iter().map(|p| p.trim()).filter(|p| !p.is_empty()) {
        if !part.chars().all(|c| c.is_ascii_digit()) || part.len() < 15 || part.len() > 22 {
            anyhow::bail!("{what} : « {part} » n'est pas un identifiant Discord valide (suite de 17 à 20 chiffres)");
        }
        if !out.iter().any(|x| x == part) {
            out.push(part.to_string());
        }
    }
    Ok(out)
}

async fn get_discord_config(State(state): State<AppState>) -> Json<DiscordConfigView> {
    Json(discord_view(&discord::load_config(&state.data_dir).await))
}

async fn get_discord_status() -> Json<discord::BotStatus> {
    Json(discord::status())
}

#[derive(Deserialize)]
struct SaveDiscordBody {
    enabled: bool,
    #[serde(default)]
    language: String,
    /// Vide = conserver le token enregistré.
    bot_token: String,
    /// Vide = conserver ; "-" = supprimer.
    webhook_url: String,
    guild_id: String,
    channel_id: String,
    operator_user_ids: Vec<String>,
    operator_role_ids: Vec<String>,
    viewer_role_ids: Vec<String>,
    #[serde(default)]
    console_view_role_ids: Vec<String>,
    #[serde(default)]
    chat_role_ids: Vec<String>,
    notify_started: bool,
    notify_ready: bool,
    notify_stopped: bool,
    notify_crash: bool,
    notify_backup: bool,
    notify_scheduled_restart: bool,
    notify_auto_stop: bool,
    notify_player_join_leave: bool,
    /// Absent = inchangé.
    #[serde(default)]
    join_host: Option<String>,
}

async fn save_discord_config(State(state): State<AppState>, Json(b): Json<SaveDiscordBody>) -> AppResult<Json<DiscordConfigView>> {
    let mut cfg = discord::load_config(&state.data_dir).await;
    cfg.enabled = b.enabled;
    if matches!(b.language.as_str(), "fr" | "en") {
        cfg.language = b.language.clone();
    }
    if !b.bot_token.trim().is_empty() {
        cfg.bot_token = b.bot_token.trim().trim_start_matches("Bot ").to_string();
    }
    match b.webhook_url.trim() {
        "" => {}
        "-" => cfg.webhook_url.clear(),
        url => {
            if !url.starts_with("https://") || !url.contains("/api/webhooks/") {
                return Err(AppError(anyhow::anyhow!("l'URL du webhook doit ressembler à https://discord.com/api/webhooks/…")));
            }
            cfg.webhook_url = url.to_string();
        }
    }
    cfg.guild_id = validate_discord_ids(&[b.guild_id], "serveur Discord")?.into_iter().next().unwrap_or_default();
    cfg.channel_id = validate_discord_ids(&[b.channel_id], "salon")?.into_iter().next().unwrap_or_default();
    cfg.operator_user_ids = validate_discord_ids(&b.operator_user_ids, "opérateurs (utilisateurs)")?;
    cfg.operator_role_ids = validate_discord_ids(&b.operator_role_ids, "opérateurs (rôles)")?;
    cfg.viewer_role_ids = validate_discord_ids(&b.viewer_role_ids, "rôles de lecture")?;
    cfg.console_view_role_ids = validate_discord_ids(&b.console_view_role_ids, "rôles de la console (lecture)")?;
    cfg.chat_role_ids = validate_discord_ids(&b.chat_role_ids, "rôles du chat")?;
    cfg.notify_started = b.notify_started;
    cfg.notify_ready = b.notify_ready;
    cfg.notify_stopped = b.notify_stopped;
    cfg.notify_crash = b.notify_crash;
    cfg.notify_backup = b.notify_backup;
    cfg.notify_scheduled_restart = b.notify_scheduled_restart;
    cfg.notify_auto_stop = b.notify_auto_stop;
    cfg.notify_player_join_leave = b.notify_player_join_leave;
    if let Some(h) = b.join_host {
        if !discord::valid_join_host(&h) {
            return Err(AppError(anyhow::anyhow!("adresse publique invalide : un domaine ou une IP, sans http:// ni espace")));
        }
        cfg.join_host = h.trim().to_string();
    }
    discord::save_config(&state.data_dir, &cfg).await?;
    Ok(Json(discord_view(&cfg)))
}

#[derive(Deserialize)]
struct PresenceBody {
    presence: String,
    activity_type: String,
    #[serde(default)]
    activity_text: String,
}

/// Change le statut du bot (en ligne, absent, ne pas déranger, invisible) et son activité, sans reconnexion.
async fn set_discord_presence(State(state): State<AppState>, Json(b): Json<PresenceBody>) -> AppResult<Json<DiscordConfigView>> {
    discord::save_presence(&state.data_dir, &b.presence, &b.activity_type, &b.activity_text).await?;
    Ok(Json(discord_view(&discord::load_config(&state.data_dir).await)))
}

async fn test_discord(State(state): State<AppState>) -> AppResult<Json<serde_json::Value>> {
    let cfg = discord::load_config(&state.data_dir).await;
    discord::send_test(&state.http, &cfg).await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize, Default)]
struct DetectBody {
    /// Token saisi mais pas encore enregistré ; vide = celui déjà enregistré.
    #[serde(default)]
    bot_token: String,
}

/// « Détecter » : serveurs Discord où le bot est présent + lien d'invitation, pour choisir dans un
/// menu au lieu de recopier des identifiants.
async fn detect_discord(State(state): State<AppState>, body: Option<Json<DetectBody>>) -> AppResult<Json<serde_json::Value>> {
    let cfg = discord::load_config(&state.data_dir).await;
    let typed = body.map(|b| b.0.bot_token.trim().trim_start_matches("Bot ").to_string()).unwrap_or_default();
    let token = if typed.is_empty() { cfg.bot_token.clone() } else { typed };
    if token.is_empty() {
        return Err(AppError(anyhow::anyhow!("saisissez d'abord le token du bot")));
    }
    let guilds = discord_bridge::detect_guilds(&state.http, discord::API_BASE, &token).await.map_err(|e| anyhow::anyhow!("détection impossible (token valide ?) : {e}"))?;
    let app_id = discord_bridge::application_id(&state.http, discord::API_BASE, &token).await.ok();
    Ok(Json(json!({
        "guilds": guilds,
        "application_id": app_id,
        "invite_url": app_id.as_deref().map(discord_bridge::invite_url),
    })))
}

async fn detect_discord_guild(State(state): State<AppState>, AxPath(guild_id): AxPath<String>) -> AppResult<Json<serde_json::Value>> {
    validate_discord_ids(&[guild_id.clone()], "serveur Discord")?;
    let cfg = discord::load_config(&state.data_dir).await;
    if cfg.bot_token.is_empty() {
        return Err(AppError(anyhow::anyhow!("enregistrez d'abord le token du bot")));
    }
    Ok(Json(discord_bridge::detect_guild(&state.http, discord::API_BASE, &cfg.bot_token, &guild_id).await?))
}

async fn setup_discord_server(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Json(opts): Json<discord_bridge::SetupOptions>) -> AppResult<Json<discord::ServerChannels>> {
    let name = known_servers(&state).await.into_iter().find(|(k, _)| k.id == id).map(|(k, _)| k.name).ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?;
    let mut cfg = discord::load_config(&state.data_dir).await;
    let mut opts = opts;
    opts.command_role_ids = validate_discord_ids(&opts.command_role_ids, "rôles autorisés à envoyer des commandes")?;
    let sc = discord_bridge::setup_server_channels(&state.http, discord::API_BASE, &mut cfg, id, &name, &opts).await?;
    discord::save_config(&state.data_dir, &cfg).await?;
    Ok(Json(sc))
}

#[derive(Deserialize, Default)]
struct TeardownQuery {
    #[serde(default)]
    delete_channels: bool,
}

async fn teardown_discord_server(State(state): State<AppState>, AxPath(id): AxPath<Uuid>, Query(q): Query<TeardownQuery>) -> AppResult<Json<serde_json::Value>> {
    let mut cfg = discord::load_config(&state.data_dir).await;
    discord_bridge::teardown_server_channels(&state.http, discord::API_BASE, &mut cfg, id, q.delete_channels).await?;
    discord::save_config(&state.data_dir, &cfg).await?;
    Ok(Json(json!({ "ok": true })))
}

// ───────────────────────── controle a distance (piloter une instance mcmanager-server) ─────────────────────────
//
// The desktop app acts as just another client of the RSA/AES-encrypted
// remote protocol implemented in `remote.rs` (and already exercised by
// `mcmanager-server`'s own `remote pair`/`remote list`/etc REPL
// commands) - the browser never touches any crypto, it talks plain HTTP
// to this backend, which does the encrypted round-trip to the actual
// remote instance on the browser's behalf.

async fn remote_targets(State(state): State<AppState>) -> AppResult<Json<Vec<remote::RemoteTarget>>> {
    Ok(Json(remote::load_targets(&state.data_dir).await))
}

#[derive(Deserialize)]
struct RemotePairBody {
    host: String,
    label: String,
    code: String,
}

async fn remote_pair(State(state): State<AppState>, Json(body): Json<RemotePairBody>) -> AppResult<Json<serde_json::Value>> {
    let identity = remote::load_or_create_identity(&state.data_dir).await?;
    remote::client_pair(&state.http, &state.data_dir, &identity, &body.host, &body.label, &body.code).await?;
    // Show the new instance's servers right away instead of after the next background pass.
    if let Some(target) = crate::hub::target_by_label(&state, &body.label).await {
        crate::hub::refresh_target(&state, &target).await;
    }
    Ok(Json(json!({ "ok": true })))
}

/// Live state of every paired instance (reachable or not, latency, last
/// error, how many servers it contributes) - what the Remote tab displays.
async fn remote_hub_status(State(state): State<AppState>) -> Json<Vec<crate::hub::TargetStatus>> {
    Json(crate::hub::status_snapshot(&state).await)
}

async fn remote_forget_target(State(state): State<AppState>, AxPath(label): AxPath<String>) -> AppResult<Json<serde_json::Value>> {
    let removed = remote::forget_target(&state.data_dir, &label).await?;
    state.hub.forget(&label).await;
    Ok(Json(json!({ "ok": removed })))
}

/// Generic passthrough: the request body is the exact action MCManager
/// would otherwise send from the CLI (`{"action":"list"}`,
/// `{"action":"start","server_id":"..."}`, etc - see
/// `remote::dispatch_action`), so the frontend can drive every remote
/// action through one endpoint instead of one route per action.
async fn remote_call(State(state): State<AppState>, AxPath(label): AxPath<String>, Json(action): Json<serde_json::Value>) -> AppResult<Json<serde_json::Value>> {
    let identity = crate::hub::identity(&state).await?;
    let targets = remote::load_targets(&state.data_dir).await;
    let target = targets.iter().find(|t| t.label == label).ok_or_else(|| anyhow::anyhow!("instance distante \"{label}\" inconnue"))?;
    let result = remote::client_call(&state.http, &identity, target, action).await?;
    Ok(Json(result))
}

/// Ancienne route « envoyer ce serveur » : démarre désormais une copie en flux, reprenable et vérifiée (voir `transfer.rs`).
async fn remote_deploy(State(state): State<AppState>, AxPath((label, server_id)): AxPath<(String, Uuid)>) -> AppResult<Json<serde_json::Value>> {
    let spec = transfer::Spec::MoveServer { server_id, label, delete_source: false };
    let job = transfer::new_job(&state, &spec).await;
    tokio::spawn(transfer::run_job(state.clone(), job.clone(), spec));
    Ok(Json(json!({ "ok": true, "job": job })))
}

async fn check_addon_updates(State(state): State<AppState>, AxPath(id): AxPath<Uuid>) -> AppResult<Json<Vec<serde_json::Value>>> {
    let entry = {
        let servers = state.servers.read().await;
        servers.get(&id).cloned().ok_or_else(|| anyhow::anyhow!("serveur introuvable"))?
    };
    let addons = files::list_addons(&PathBuf::from(&entry.folder), entry.loader)?;
    let dir = PathBuf::from(&entry.folder).join(entry.loader.addon_dir());
    let mut results = Vec::new();
    for addon in addons {
        if !addon.enabled {
            continue;
        }
        let path = dir.join(&addon.file_name);
        let Ok(bytes) = tokio::fs::read(&path).await else { continue };
        let hash = sha512_hex(&bytes);
        let Ok(Some(info)) = modrinth::identify_by_hash(&state.http, &hash).await else { continue };
        let project_id = info["project_id"].as_str().unwrap_or_default();
        let current_version_id = info["id"].as_str().unwrap_or_default();
        if let Ok(Some(latest)) = modrinth::latest_matching_version(&state.http, project_id, entry.loader.modrinth_loader(), &entry.mc_version).await {
            if latest.id != current_version_id {
                results.push(json!({
                    "file_name": addon.file_name,
                    "project_id": project_id,
                    "current_version_id": current_version_id,
                    "latest_version_id": latest.id,
                    "latest_version_number": latest.version_number,
                }));
            }
        }
    }
    Ok(Json(results))
}

fn sha512_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha512};
    let mut hasher = Sha512::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

// ───────────────────────── playit.gg ─────────────────────────

async fn playit_download(State(state): State<AppState>) -> AppResult<Json<serde_json::Value>> {
    let path = playit::download_agent(&state).await?;
    Ok(Json(json!({ "ok": true, "path": path })))
}

async fn playit_start(State(state): State<AppState>) -> AppResult<Json<serde_json::Value>> {
    playit::start_agent(&state).await?;
    Ok(Json(json!({ "ok": true })))
}

async fn playit_stop(State(state): State<AppState>) -> AppResult<Json<serde_json::Value>> {
    playit::stop_agent(&state).await?;
    Ok(Json(json!({ "ok": true })))
}

async fn playit_status(State(state): State<AppState>) -> Json<serde_json::Value> {
    let (running, path) = playit::status(&state).await;
    let info = playit::info(&state).await;
    Json(json!({ "running": running, "path": path, "claim_url": info.claim_url, "addresses": info.addresses }))
}

async fn playit_use_local(State(state): State<AppState>) -> AppResult<Json<serde_json::Value>> {
    match playit::use_local(&state).await? {
        Some(path) => Ok(Json(json!({ "ok": true, "found": true, "path": path }))),
        None => Ok(Json(json!({ "ok": true, "found": false }))),
    }
}

//! Icône d'un serveur Minecraft Java : `server-icon.png` (PNG 64x64) à la racine du dossier du serveur.
//!
//! C'est le fichier que le jeu lui-même affiche dans la liste des serveurs : MCManager le lit, l'affiche dans son
//! interface, le remplace (import) ou le récupère depuis un autre serveur (réponse « Server List Ping »).
//! Le redimensionnement en 64x64 est fait par le navigateur avant l'envoi ; ici on se contente de **vérifier**
//! que le fichier est bien un PNG de 64x64 pixels, sinon le jeu l'ignorerait sans rien dire.

use std::path::Path;

use anyhow::{Context, Result};
use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;

pub const ICON_FILE: &str = "server-icon.png";
const PNG_SIGNATURE: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
const MAX_ICON_BYTES: usize = 512 * 1024;

/// Vérifie qu'il s'agit d'un PNG de 64x64 pixels (lecture de l'en-tête IHDR).
pub fn validate_png_64(bytes: &[u8]) -> Result<()> {
    if bytes.len() > MAX_ICON_BYTES {
        anyhow::bail!("image trop volumineuse (maximum {} Ko)", MAX_ICON_BYTES / 1024);
    }
    if bytes.len() < 24 || bytes[..8] != PNG_SIGNATURE || &bytes[12..16] != b"IHDR" {
        anyhow::bail!("ce n'est pas une image PNG");
    }
    let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    if (w, h) != (64, 64) {
        anyhow::bail!("l'icone doit faire exactement 64x64 pixels (celle-ci : {w}x{h})");
    }
    Ok(())
}

pub fn read(folder: &Path) -> Option<Vec<u8>> {
    std::fs::read(folder.join(ICON_FILE)).ok()
}

pub fn save(folder: &Path, bytes: &[u8]) -> Result<()> {
    validate_png_64(bytes)?;
    std::fs::create_dir_all(folder)?;
    std::fs::write(folder.join(ICON_FILE), bytes).context("ecriture de server-icon.png impossible")?;
    Ok(())
}

pub fn remove(folder: &Path) -> Result<bool> {
    let p = folder.join(ICON_FILE);
    if p.exists() {
        std::fs::remove_file(p)?;
        return Ok(true);
    }
    Ok(false)
}

/// Décode le champ `favicon` d'une réponse de statut (« data:image/png;base64,... »).
pub fn decode_favicon(status: &serde_json::Value) -> Result<Vec<u8>> {
    let data = status["favicon"].as_str().context("ce serveur n'a pas d'icone (pas de server-icon.png)")?;
    let b64 = data.split_once("base64,").map(|(_, b)| b).unwrap_or(data);
    let cleaned: String = b64.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = B64.decode(cleaned).context("icone illisible (base64 invalide)")?;
    validate_png_64(&bytes)?;
    Ok(bytes)
}

/// « mon.serveur.com », « mon.serveur.com:25570 », « [::1]:25565 » -> (hôte, port). Port par défaut : 25565.
pub fn parse_address(addr: &str) -> Result<(String, u16)> {
    let a = addr.trim();
    if a.is_empty() || a.len() > 255 || a.contains(char::is_whitespace) || a.contains('/') {
        anyhow::bail!("adresse invalide (exemple : mon.serveur.com ou mon.serveur.com:25565)");
    }
    if let Some(rest) = a.strip_prefix('[') {
        let (host, tail) = rest.split_once(']').context("adresse IPv6 invalide")?;
        let port = tail.strip_prefix(':').map(|p| p.parse::<u16>()).transpose().map_err(|_| anyhow::anyhow!("port invalide"))?.unwrap_or(25565);
        return Ok((host.to_string(), port));
    }
    match a.rsplit_once(':') {
        Some((host, port)) if !host.contains(':') => Ok((host.to_string(), port.parse::<u16>().map_err(|_| anyhow::anyhow!("port invalide"))?)),
        _ => Ok((a.to_string(), 25565)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// PNG minimal : signature + IHDR (largeur, hauteur) ; suffisant pour la validation d'en-tête.
    fn png(w: u32, h: u32) -> Vec<u8> {
        let mut v = PNG_SIGNATURE.to_vec();
        v.extend_from_slice(&13u32.to_be_bytes());
        v.extend_from_slice(b"IHDR");
        v.extend_from_slice(&w.to_be_bytes());
        v.extend_from_slice(&h.to_be_bytes());
        v.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
        v
    }

    #[test]
    fn only_64x64_png_is_accepted() {
        assert!(validate_png_64(&png(64, 64)).is_ok());
        assert!(validate_png_64(&png(128, 128)).unwrap_err().to_string().contains("128x128"));
        assert!(validate_png_64(b"GIF89a-pas-un-png-du-tout-pas-du-tout").is_err());
        assert!(validate_png_64(&[0u8; 4]).is_err());
        assert!(validate_png_64(&vec![0u8; MAX_ICON_BYTES + 1]).is_err());
    }

    #[test]
    fn favicon_roundtrip_and_save() {
        let bytes = png(64, 64);
        let status = serde_json::json!({ "favicon": format!("data:image/png;base64,{}", B64.encode(&bytes)) });
        assert_eq!(decode_favicon(&status).unwrap(), bytes);
        assert!(decode_favicon(&serde_json::json!({})).is_err());
        let d = std::env::temp_dir().join(format!("mcm-icon-{}", uuid::Uuid::new_v4()));
        save(&d, &bytes).unwrap();
        assert_eq!(read(&d).unwrap(), bytes);
        assert!(save(&d, &png(32, 32)).is_err());
        assert!(remove(&d).unwrap() && !remove(&d).unwrap());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn addresses_are_parsed() {
        assert_eq!(parse_address("play.exemple.fr").unwrap(), ("play.exemple.fr".into(), 25565));
        assert_eq!(parse_address(" play.exemple.fr:25570 ").unwrap(), ("play.exemple.fr".into(), 25570));
        assert_eq!(parse_address("[::1]:25566").unwrap(), ("::1".into(), 25566));
        assert!(parse_address("").is_err() && parse_address("a b").is_err() && parse_address("h:99999").is_err() && parse_address("http://x/y").is_err());
    }
}

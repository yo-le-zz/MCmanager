//! Configuration de l'interface **conservée par le serveur** (et non dans le navigateur).
//!
//! Jusqu'ici le thème, la police de la console et la langue vivaient dans le `localStorage` du navigateur : chaque
//! ordinateur avait sa propre configuration. Elles sont maintenant écrites dans `ui-config.json` du dossier de
//! données de l'instance MCManager : on ouvre l'interface depuis un autre PC et on retrouve la même configuration.
//! Le navigateur garde une copie locale uniquement pour s'afficher sans flash au chargement.
//!
//! Seules des clés connues sont acceptées, chacune limitée en taille : ce fichier ne peut pas servir à stocker
//! n'importe quoi.

use std::path::{Path, PathBuf};

use anyhow::Result;
use serde_json::{Map, Value};

/// Clés acceptées -> taille maximale de leur valeur sérialisée (octets).
const ALLOWED: [(&str, usize); 3] = [("appearance", 120_000), ("console", 2_000), ("lang", 8)];

fn path(data_dir: &Path) -> PathBuf {
    data_dir.join("ui-config.json")
}

pub async fn load(data_dir: &Path) -> Map<String, Value> {
    match tokio::fs::read_to_string(path(data_dir)).await {
        Ok(s) => match serde_json::from_str::<Value>(&s) {
            Ok(Value::Object(m)) => sanitize(m),
            _ => Map::new(),
        },
        Err(_) => Map::new(),
    }
}

/// Ne garde que les clés connues dont la valeur n'est pas démesurée.
pub fn sanitize(input: Map<String, Value>) -> Map<String, Value> {
    let mut out = Map::new();
    for (key, max) in ALLOWED {
        if let Some(v) = input.get(key) {
            if v.is_null() {
                continue;
            }
            if serde_json::to_string(v).map(|s| s.len() <= max).unwrap_or(false) {
                out.insert(key.to_string(), v.clone());
            }
        }
    }
    out
}

/// Fusionne `patch` dans la configuration enregistrée (une clé à `null` est supprimée) et l'écrit.
pub async fn merge_and_save(data_dir: &Path, patch: Map<String, Value>) -> Result<Map<String, Value>> {
    let mut current = load(data_dir).await;
    for (key, _) in ALLOWED {
        match patch.get(key) {
            Some(Value::Null) => { current.remove(key); }
            Some(v) => { current.insert(key.to_string(), v.clone()); }
            None => {}
        }
    }
    let current = sanitize(current);
    let tmp = data_dir.join("ui-config.json.part");
    tokio::fs::write(&tmp, serde_json::to_string_pretty(&Value::Object(current.clone()))?).await?;
    tokio::fs::rename(&tmp, path(data_dir)).await?;
    Ok(current)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn unknown_or_oversized_keys_are_dropped() {
        let m = json!({ "appearance": { "theme": "light" }, "lang": "fr", "pirate": "x", "console": "a".repeat(5000) });
        let out = sanitize(m.as_object().unwrap().clone());
        assert_eq!(out.len(), 2);
        assert!(out.contains_key("appearance") && out.contains_key("lang"));
    }

    #[tokio::test]
    async fn merge_persists_and_null_removes() {
        let d = std::env::temp_dir().join(format!("mcm-ui-{}", uuid::Uuid::new_v4()));
        tokio::fs::create_dir_all(&d).await.unwrap();
        assert!(load(&d).await.is_empty());
        merge_and_save(&d, json!({ "lang": "en", "console": { "fontSize": 14 } }).as_object().unwrap().clone()).await.unwrap();
        let after = merge_and_save(&d, json!({ "lang": null, "appearance": { "theme": "light" } }).as_object().unwrap().clone()).await.unwrap();
        assert!(!after.contains_key("lang") && after["console"]["fontSize"] == 14 && after["appearance"]["theme"] == "light");
        assert_eq!(load(&d).await, after, "relu depuis le disque");
        let _ = tokio::fs::remove_dir_all(&d).await;
    }
}

//! Kinds of game the director saved to use again. They belong to this computer, not to one tournament.

use std::path::Path;

use qb_engine::{Rules, TieStep};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "types", derive(ts_rs::TS))]
pub struct Template {
    pub name: String,
    pub rules: Rules,
    /// How ties are settled, if the director saved that too.
    #[serde(default)]
    pub ties: Option<Vec<TieStep>>,
}

const FILE: &str = "templates.json";
const MOST: usize = 100;

pub fn read(dir: &Path) -> Vec<Template> {
    let text = std::fs::read(dir.join(FILE)).unwrap_or_default();
    // One that a newer Director wrote must not hide the others.
    let list: Vec<serde_json::Value> = serde_json::from_slice(&text).unwrap_or_default();
    list.into_iter().filter_map(|v| serde_json::from_value(v).ok()).collect()
}

/// Save, replace or delete the one with this name, and return them all.
pub fn keep(dir: &Path, name: &str, template: Option<Template>) -> Result<Vec<Template>, String> {
    let path = dir.join(FILE);
    let mut list: Vec<serde_json::Value> = match std::fs::read(&path) {
        Ok(text) => serde_json::from_slice(&text).map_err(|_| format!("The file of templates is damaged. Move {} somewhere else and try again.", path.display()))?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => vec![],
        Err(e) => return Err(format!("Your templates could not be read. {e}")),
    };
    let tidy = |s: &str| -> String { s.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect() };
    let same = |v: &serde_json::Value, name: &str| v["name"].as_str().is_some_and(|n| n.to_lowercase() == name.to_lowercase());
    list.retain(|v| !same(v, &tidy(name)));
    if let Some(mut t) = template {
        t.name = tidy(&t.name);
        if t.name.is_empty() {
            return Err("Give the template a name.".into());
        }
        list.retain(|v| !same(v, &t.name));
        if list.len() >= MOST {
            return Err(format!("You have {MOST} templates. Delete one first."));
        }
        t.rules = t.rules.settled();
        list.push(serde_json::to_value(&t).map_err(|e| e.to_string())?);
    }
    list.sort_by_key(|v| v["name"].as_str().unwrap_or_default().to_lowercase());
    // Written beside it first, so a full disk never leaves half a file.
    let new = dir.join(format!("{FILE}.new"));
    let write = || -> std::io::Result<()> {
        std::fs::create_dir_all(dir)?;
        std::fs::write(&new, serde_json::to_vec_pretty(&list)?)?;
        std::fs::rename(&new, &path)
    };
    write().map_err(|e| format!("The template could not be saved. {e}"))?;
    Ok(read(dir))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn templates_are_kept_replaced_and_deleted() {
        let dir = std::env::temp_dir().join(qb_link::join::hex(&crate::random::<8>()));
        let named = |name: &str, tossups| Template { name: name.into(), rules: Rules { tossups, ..Rules::default() }, ties: None };
        assert!(read(&dir).is_empty());
        keep(&dir, "Ours", Some(named(" Ours ", 15))).unwrap();
        keep(&dir, "A second", Some(named("A second", 10))).unwrap();
        let all = keep(&dir, "ours", Some(named("OURS", 24))).unwrap();
        assert_eq!(all.iter().map(|t| (t.name.as_str(), t.rules.tossups)).collect::<Vec<_>>(), [("A second", 10), ("OURS", 24)]);
        // Something this version cannot read stays in the file.
        let path = dir.join(FILE);
        let mut list: Vec<serde_json::Value> = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        list.push(serde_json::json!({ "name": "Newer", "rules": { "parts": [{ "kind": "relay" }] } }));
        std::fs::write(&path, serde_json::to_vec(&list).unwrap()).unwrap();
        assert_eq!(keep(&dir, "Ours", None).unwrap().len(), 1);
        assert!(std::fs::read_to_string(&path).unwrap().contains("relay"));
        assert!(keep(&dir, "", Some(named("  ", 5))).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}

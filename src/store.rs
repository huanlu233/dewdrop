use serde::{Deserialize, Serialize};
use std::{fs, io, path::Path, time::{SystemTime, UNIX_EPOCH}};

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Store {
    pub alphabetical: bool,
    pub model_profiles: Vec<ModelProfile>,
    #[serde(rename = "preferences", skip_serializing)]
    legacy_preferences: Option<ModelPreferences>,
    next_id: u64,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct ModelProfile { pub id: u64, pub name: String, pub settings: ModelPreferences }

#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ModelPreferences {
    pub provider: i32, pub endpoint: String,
    #[serde(alias = "model", deserialize_with = "read_models")]
    pub models: Vec<String>,
    pub temperature: f32, pub top_p: f32, pub context: u32, pub max_tokens: u32,
}
fn read_models<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<String>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Saved { One(String), Many(Vec<String>) }
    let names = match Saved::deserialize(d)? { Saved::One(s) => vec![s], Saved::Many(v) => v };
    let mut models = Vec::new();
    for name in names { let name = name.trim(); if !name.is_empty() && !models.iter().any(|s| s == name) { models.push(name.to_owned()); } }
    Ok(models)
}
impl Default for ModelPreferences {
    fn default() -> Self {
        Self { provider: 0, endpoint: "https://api.openai.com/v1".into(), models: Vec::new(),
            temperature: 0.7, top_p: 0.9, context: 1_000_000, max_tokens: 2048 }
    }
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Document { pub title: String, pub text: String }

pub fn now() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis()
}
impl Store {
    pub fn load(path: &Path) -> io::Result<Self> {
        match fs::read(path) {
            Ok(data) => {
                let mut db: Self = serde_json::from_slice(&data)?;
                if let Some(prefs) = db.legacy_preferences.take().filter(|p|
                    db.model_profiles.is_empty() && p != &ModelPreferences::default()) {
                    let name = prefs.models.first().map(String::as_str).unwrap_or("原有模型配置");
                    db.save_profile(None, name.to_owned(), prefs);
                }
                Ok(db)
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(e),
        }
    }
    pub fn save(&self, path: &Path) -> io::Result<()> {
        let folder = path.parent().ok_or_else(|| io::Error::other("缺少数据目录"))?;
        fs::create_dir_all(folder)?;
        let mut tmp = tempfile::NamedTempFile::new_in(folder)?;
        serde_json::to_writer(&mut tmp, self)?;
        tmp.as_file().sync_all()?;
        tmp.persist(path)?;
        Ok(())
    }
    pub fn save_profile(&mut self, id: Option<u64>, name: String, settings: ModelPreferences) -> Option<u64> {
        if let Some(id) = id {
            let entry = self.model_profiles.iter_mut().find(|p| p.id == id)?;
            entry.name = name; entry.settings = settings;
            Some(id)
        } else {
            self.next_id += 1;
            self.model_profiles.push(ModelProfile { id: self.next_id, name, settings });
            Some(self.next_id)
        }
    }
    pub fn remove_profile(&mut self, id: u64) -> bool {
        let before = self.model_profiles.len();
        self.model_profiles.retain(|p| p.id != id);
        self.model_profiles.len() != before
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn model_profiles_migrate_and_remain_independent_after_restart() -> io::Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("settings.json");
        let old = serde_json::json!({ "preferences": ModelPreferences::default() });
        fs::write(&path, old.to_string())?;
        assert!(Store::load(&path)?.model_profiles.is_empty());

        fs::write(&path, r#"{"preferences":{"provider":1,"model":"old-model","context":8192}}"#)?;
        let mut db = Store::load(&path)?;
        let migrated = &db.model_profiles[0];
        assert_eq!((migrated.name.as_str(), migrated.settings.context), ("old-model", 8192));
        let first = migrated.id;
        let second = db.save_profile(None, "old-model".into(), ModelPreferences::default()).unwrap();
        let edited = ModelPreferences { models: vec!["second-model".into(), "third-model".into()], ..Default::default() };
        assert_eq!(db.save_profile(Some(second), "我的模型".into(), edited), Some(second));
        assert!(db.remove_profile(first));
        db.save(&path)?;
        let mut db = Store::load(&path)?;
        assert_eq!(db.model_profiles.len(), 1);
        let p = &db.model_profiles[0];
        assert_eq!((p.id, p.name.as_str()), (second, "我的模型"));
        assert_eq!(p.settings.models, ["second-model", "third-model"]);
        assert!(db.remove_profile(second));
        db.save(&path)?;
        assert!(Store::load(&path)?.model_profiles.is_empty());
        Ok(())
    }
}

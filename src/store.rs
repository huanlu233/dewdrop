use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{self, Write},
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

mod cipher;

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct CompressionSettings {
    pub percent: u8,
    pub prompt: String,
}
impl Default for CompressionSettings {
    fn default() -> Self {
        Self { percent: 80, prompt: "将此次对话总结为交接简报，以便一位无法访问完整历史记录的新助手继续推进。这是一个脱离角色、世界观的请求：请勿以角色身份继续对话或回复,你是一个总结ai.你需要遵守以下总结规则1.前提设定、背景环境及已确立的世界规则,你需要保留2.人物的情感,语言风格等细节需要保留3.当前的状态故事的叙事风格,当前正在发生的事情你需要保留4.没解决的事情——比如说故事的伏笔,故事未解决的剧情点.你需要保留5.故事的专有名词(包括人物名字)你需要保留6.用户发来的的语言是什么,你就应该使用什么语言进行回复.简明扼要且内容完整。不要包含前言或评价这个故事,客观的描述".into() }
    }
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Store {
    #[serde(default)]
    pub compression: CompressionSettings,
    pub alphabetical: bool,
    pub model_profiles: Vec<ModelProfile>,
    next_id: u64,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct ModelProfile {
    pub id: u64,
    pub name: String,
    pub settings: ModelPreferences,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub api_key: String,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct ModelPreferences {
    pub provider: i32,
    pub endpoint: String,
    pub models: Vec<String>,
    pub temperature: f32,
    pub top_p: f32,
    pub context: u32,
    pub max_tokens: u32,
}
impl Default for ModelPreferences {
    fn default() -> Self {
        Self {
            provider: 0,
            endpoint: "https://api.openai.com/v1".into(),
            models: Vec::new(),
            temperature: 0.7,
            top_p: 0.9,
            context: 1_000_000,
            max_tokens: 10_240,
        }
    }
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Document {
    pub title: String,
    pub text: String,
}

pub fn now() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}
impl Store {
    pub fn load(path: &Path) -> io::Result<Self> {
        match fs::read(path) {
            Ok(mut file) => {
                let value: serde_json::Value = serde_json::from_slice(cipher::open(&mut file)?)?;
                let legacy = value.get("compression").is_none();
                let mut store: Self = serde_json::from_value(value)?;
                if legacy {
                    for p in &mut store.model_profiles {
                        if p.settings.max_tokens == 2048 && p.settings.context >= 20_000 {
                            p.settings.max_tokens = 10_240;
                        }
                    }
                }
                Ok(store)
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(e),
        }
    }
    pub fn save(&self, path: &Path) -> io::Result<()> {
        let folder = path
            .parent()
            .ok_or_else(|| io::Error::other("缺少数据目录"))?;
        fs::create_dir_all(folder)?;
        let mut tmp = tempfile::NamedTempFile::new_in(folder)?;
        tmp.write_all(&cipher::seal(serde_json::to_vec(self)?)?)?;
        tmp.as_file().sync_all()?;
        tmp.persist(path)?;
        Ok(())
    }
    pub fn save_profile(
        &mut self,
        id: Option<u64>,
        name: String,
        settings: ModelPreferences,
        api_key: String,
    ) -> Option<u64> {
        if let Some(id) = id {
            let entry = self.model_profiles.iter_mut().find(|p| p.id == id)?;
            entry.name = name;
            entry.settings = settings;
            entry.api_key = api_key;
            Some(id)
        } else {
            self.next_id += 1;
            self.model_profiles.push(ModelProfile {
                id: self.next_id,
                name,
                settings,
                api_key,
            });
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
    fn model_profiles_remain_independent_after_restart() -> io::Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("settings.enc");
        let mut db = Store::load(&path)?;
        assert!(db.model_profiles.is_empty());
        let first = db
            .save_profile(
                None,
                "模型".into(),
                ModelPreferences::default(),
                String::new(),
            )
            .unwrap();
        let second = db
            .save_profile(
                None,
                "模型".into(),
                ModelPreferences::default(),
                "test-key".into(),
            )
            .unwrap();
        let edited = ModelPreferences {
            models: vec!["second-model".into(), "third-model".into()],
            ..Default::default()
        };
        assert_eq!(
            db.save_profile(
                Some(second),
                "我的模型".into(),
                edited,
                "updated-test-key".into()
            ),
            Some(second)
        );
        assert!(db.remove_profile(first));
        db.save(&path)?;
        let mut db = Store::load(&path)?;
        assert_eq!(db.model_profiles.len(), 1);
        let p = &db.model_profiles[0];
        assert_eq!(p.api_key, "updated-test-key");
        assert_eq!((p.id, p.name.as_str()), (second, "我的模型"));
        assert_eq!(p.settings.models, ["second-model", "third-model"]);
        assert!(db.remove_profile(second));
        db.save(&path)?;
        assert!(Store::load(&path)?.model_profiles.is_empty());
        Ok(())
    }

    #[test]
    fn encrypted_settings_are_portable_and_reject_damage() -> io::Result<()> {
        let source = tempfile::tempdir()?;
        let destination = tempfile::tempdir()?;
        let path = source.path().join("settings.enc");
        let copy = destination.path().join("settings.enc");
        let secret = "fixture-key-123456";
        let mut store = Store::default();
        store.save_profile(
            None,
            "test".into(),
            ModelPreferences::default(),
            secret.into(),
        );
        store.save(&path)?;
        let first = fs::read(&path)?;
        store.save(&path)?;
        let mut second = fs::read(&path)?;
        assert_ne!(first, second);
        assert!(
            !second
                .windows(secret.len())
                .any(|bytes| bytes == secret.as_bytes())
        );
        fs::copy(&path, &copy)?;
        assert_eq!(Store::load(&copy)?.model_profiles[0].api_key, secret);
        *second.last_mut().unwrap() ^= 1;
        fs::write(&copy, &second)?;
        assert!(Store::load(&copy).is_err());
        assert_eq!(fs::read(&copy)?, second);
        Ok(())
    }
}

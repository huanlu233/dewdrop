use crate::store::{Document, now};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    io::{self, Cursor, Write},
    path::{Component, Path, PathBuf},
};

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    World,
    Character,
    Addon,
}

impl Kind {
    pub const ALL: [Self; 3] = [Self::World, Self::Character, Self::Addon];

    pub fn from_index(index: i32) -> Option<Self> {
        Self::ALL.get(usize::try_from(index).ok()?).copied()
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::World => "世界书",
            Self::Character => "角色卡",
            Self::Addon => "补充卡",
        }
    }

    fn folder(self) -> &'static str {
        match self {
            Self::World => "worldbooks",
            Self::Character => "characters",
            Self::Addon => "addons",
        }
    }

    pub fn extensions(self) -> &'static [&'static str] {
        match self {
            Self::Character => &["json", "png", "txt", "md", "markdown"],
            _ => &["json", "txt", "md", "markdown"],
        }
    }

    fn supports(self, ext: &str) -> bool {
        self.extensions().iter().any(|known| known.eq_ignore_ascii_case(ext))
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct CardFile {
    pub filename: String,
    pub title: String,
}

pub struct Resource {
    pub kind: Kind,
    pub file: CardFile,
    pub summary: String,
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Cards {
    pub world: Option<CardFile>,
    pub character: Option<CardFile>,
    pub addons: Vec<CardFile>,
}

impl Cards {
    pub fn for_kind(&self, kind: Kind) -> &[CardFile] {
        match kind {
            Kind::World => self.world.as_slice(),
            Kind::Character => self.character.as_slice(),
            Kind::Addon => &self.addons,
        }
    }

    pub fn set(&mut self, kind: Kind, selection: Vec<CardFile>) {
        match kind {
            Kind::World => self.world = selection.into_iter().next(),
            Kind::Character => self.character = selection.into_iter().next(),
            Kind::Addon => self.addons = selection,
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct SavedSession {
    #[serde(default)]
    pub messages: Vec<crate::chat_api::Message>,
    #[serde(default)]
    pub chat_model: Option<crate::chat_api::Choice>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thinking_effort: Option<String>,
    pub updated: u128,
    pub document: Document,
    #[serde(default)]
    pub cards: Cards,
}

pub struct Portable {
    root: PathBuf,
}

impl Portable {
    pub fn from_exe(exe: &Path) -> io::Result<Self> {
        let root = exe.parent().filter(|p| p.is_absolute())
            .ok_or_else(|| io::Error::other("无法确定程序所在目录"))?;
        Ok(Self { root: root.to_path_buf() })
    }

    pub fn settings_path(&self) -> PathBuf {
        self.root.join("settings.json")
    }

    fn resource_dir(&self, kind: Kind) -> PathBuf {
        self.root.join("resources").join(kind.folder())
    }

    fn session_root(&self) -> PathBuf {
        self.root.join("sessions")
    }

    pub fn load_resources(&self) -> (Vec<Resource>, usize) {
        let mut resources = Vec::new();
        let mut errors = 0;
        for kind in Kind::ALL {
            scan(&self.resource_dir(kind), &mut errors, |entry| {
                let path = entry.path();
                if !kind.supports(extension(&path)) || !entry.file_type()?.is_file() {
                    return Ok(());
                }
                let filename = basename(&path)?.to_owned();
                let content = read_card(&path, &fs::read(&path)?)?;
                resources.push(resource(kind, filename, content));
                Ok(())
            });
        }
        sort_resources(&mut resources);
        (resources, errors)
    }

    pub fn import_resource(&self, kind: Kind, path: &Path) -> io::Result<Resource> {
        let original_name = basename(path)?;
        let ext = extension(path);
        if !kind.supports(ext) {
            return Err(invalid(format!("不支持该{}的文件格式", kind.name())));
        }
        let bytes = fs::read(path)?;
        let content = read_card(path, &bytes)?;
        let dir = self.resource_dir(kind);
        fs::create_dir_all(&dir)?;
        let mut tmp = tempfile::NamedTempFile::new_in(&dir)?;
        tmp.write_all(&bytes)?;
        tmp.as_file().sync_all()?;
        let stem = path.file_stem().and_then(|name| name.to_str()).unwrap_or(original_name);
        for copy in 1.. {
            let filename = if copy == 1 {
                original_name.to_owned()
            } else {
                format!("{stem} ({copy}).{ext}")
            };
            match tmp.persist_noclobber(dir.join(&filename)) {
                Ok(_) => return Ok(resource(kind, filename, content)),
                Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => tmp = e.file,
                Err(e) => return Err(e.error),
            }
        }
        unreachable!()
    }

    pub fn read_resource(&self, entry: &Resource) -> io::Result<Document> {
        let path = self.resource_dir(entry.kind).join(&entry.file.filename);
        Ok(read_card(&path, &fs::read(&path)?)?.document(&entry.file.filename))
    }

    pub fn load_sessions(&self) -> (BTreeMap<String, SavedSession>, usize) {
        let mut sessions = BTreeMap::new();
        let mut errors = 0;
        scan(&self.session_root(), &mut errors, |entry| {
            let name = entry.file_name();
            let Some(id) = name.to_str().filter(|id| valid_session_id(id)) else { return Ok(()) };
            if !entry.file_type()?.is_dir() {
                return Ok(());
            }
            let bytes = match fs::read(entry.path().join("session.json")) {
                Ok(bytes) => bytes,
                Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
                Err(e) => return Err(e),
            };
            sessions.insert(id.to_owned(), serde_json::from_slice(&bytes)?);
            Ok(())
        });
        (sessions, errors)
    }

    pub fn create_session(&self, document: Document, cards: Cards) -> io::Result<(String, SavedSession)> {
        self.create_with(document, cards, || rand::random_range(0..1_000_000))
    }

    fn create_with(
        &self,
        document: Document,
        cards: Cards,
        mut random: impl FnMut() -> u32,
    ) -> io::Result<(String, SavedSession)> {
        let updated = now();
        let stamp = base36(updated);
        let root = self.session_root();
        fs::create_dir_all(&root)?;
        let (id, folder) = reserve_folder(&root, || format!("{stamp}{:06}", random()))?;
        let session = SavedSession { updated, document, cards, messages: Vec::new(), chat_model: None, thinking_effort: None };
        let result = (|| {
            for kind in Kind::ALL {
                let selected = session.cards.for_kind(kind);
                if selected.is_empty() {
                    continue;
                }
                let dest = folder.join(kind.folder());
                fs::create_dir(&dest)?;
                for entry in selected {
                    let name = Path::new(&entry.filename);
                    if basename(name)? != entry.filename || !kind.supports(extension(name)) {
                        return Err(invalid("卡片文件名无效"));
                    }
                    let source = self.resource_dir(kind).join(name);
                    fs::copy(&source, dest.join(name)).map_err(|e| {
                        io::Error::new(e.kind(), format!("复制「{}」失败：{e}", entry.title))
                    })?;
                }
            }
            // Publish the session only after all selected files have been copied.
            write_session(&folder, &session)
        })();
        if result.is_err() {
            let _ = fs::remove_dir_all(&folder);
        }
        result.map(|()| (id, session))
    }

    fn session_folder(&self, id: &str) -> io::Result<PathBuf> {
        if !valid_session_id(id) {
            return Err(invalid("会话编号无效"));
        }
        let folder = self.session_root().join(id);
        if !fs::symlink_metadata(&folder)?.file_type().is_dir() {
            return Err(invalid("会话目录无效"));
        }
        Ok(folder)
    }

    pub fn save_session(&self, id: &str, session: &SavedSession) -> io::Result<()> {
        write_session(&self.session_folder(id)?, session)
    }

    pub fn delete_session(&self, id: &str) -> io::Result<()> {
        let folder = match self.session_folder(id) {
            Ok(folder) => folder,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(e),
        };
        let trash = tempfile::Builder::new().prefix(".deleted-").tempdir_in(self.session_root())?;
        // An atomic move removes the entry from history even if physical cleanup fails.
        fs::rename(folder, trash.path().join("session"))
    }
}

pub fn sort_resources(resources: &mut [Resource]) {
    resources.sort_by_cached_key(|r| (r.kind as usize, r.file.title.to_lowercase(), r.file.filename.to_lowercase()));
}

fn scan(dir: &Path, errors: &mut usize, mut read: impl FnMut(fs::DirEntry) -> io::Result<()>) {
    match fs::read_dir(dir) {
        Ok(entries) => {
            for entry in entries {
                if entry.and_then(&mut read).is_err() {
                    *errors += 1;
                }
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => (),
        Err(_) => *errors += 1,
    }
}

fn write_session(folder: &Path, session: &SavedSession) -> io::Result<()> {
    let mut tmp = tempfile::NamedTempFile::new_in(folder)?;
    serde_json::to_writer(&mut tmp, session)?;
    tmp.as_file().sync_all()?;
    tmp.persist(folder.join("session.json"))?;
    Ok(())
}

fn reserve_folder(root: &Path, mut candidate: impl FnMut() -> String) -> io::Result<(String, PathBuf)> {
    loop {
        let id = candidate();
        let folder = root.join(&id);
        // The filesystem checks existence and creates the folder in one operation.
        match fs::create_dir(&folder) {
            Ok(()) => return Ok((id, folder)),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
}

fn base36(mut value: u128) -> String {
    let digits = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut result = Vec::new();
    loop {
        result.push(digits[(value % 36) as usize] as char);
        value /= 36;
        if value == 0 {
            return result.into_iter().rev().collect();
        }
    }
}

fn valid_session_id(id: &str) -> bool {
    id.is_ascii() && id.len() > 6 && id.len() <= 31 && {
        let (stamp, random) = id.split_at(id.len() - 6);
        stamp.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_lowercase())
            && random.bytes().all(|b| b.is_ascii_digit())
    }
}

fn invalid(message: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message.into())
}

fn basename(path: &Path) -> io::Result<&str> {
    match path.components().next_back() {
        Some(Component::Normal(name)) => name.to_str().ok_or_else(|| invalid("文件名无法识别")),
        _ => Err(invalid("文件名无效")),
    }
}

fn extension(path: &Path) -> &str {
    path.extension().and_then(|ext| ext.to_str()).unwrap_or("")
}

struct CardContent {
    title: Option<String>,
    text: String,
    description: Option<String>,
}

impl CardContent {
    fn document(self, filename: &str) -> Document {
        let stem = Path::new(filename).file_stem().and_then(|name| name.to_str()).unwrap_or(filename);
        Document { title: self.title.unwrap_or_else(|| stem.to_owned()), text: self.text }
    }
}

fn read_card(path: &Path, bytes: &[u8]) -> io::Result<CardContent> {
    let ext = extension(path);
    let png = ext.eq_ignore_ascii_case("png");
    let text = if png {
        let mut reader = png::Decoder::new(Cursor::new(bytes)).read_info().map_err(|e| invalid(e.to_string()))?;
        reader.finish().map_err(|e| invalid(e.to_string()))?;
        let chunks = &reader.info().uncompressed_latin1_text;
        let chunk = ["ccv3", "chara"].into_iter().find_map(|key| {
            chunks.iter().find(|chunk| chunk.keyword.eq_ignore_ascii_case(key))
        }).ok_or_else(|| invalid("此 PNG 不含角色卡数据"))?;
        let json = STANDARD.decode(chunk.text.trim()).map_err(|_| invalid("PNG 角色卡数据无法解码"))?;
        String::from_utf8(json).map_err(|_| invalid("角色卡内容不是 UTF-8 文本"))?
    } else {
        std::str::from_utf8(bytes).map_err(|_| invalid("请选择 UTF-8 编码的文件"))?
            .trim_start_matches('\u{feff}').to_owned()
    };
    let (title, description) = if png || ext.eq_ignore_ascii_case("json") {
        let json: serde_json::Value = serde_json::from_str(&text)
            .map_err(|e| invalid(format!("JSON 格式无效：{e}")))?;
        let field = |name: &str| {
            [json.get("data").and_then(|data| data.get(name)), json.get(name)].into_iter()
                .flatten().filter_map(serde_json::Value::as_str).map(str::trim)
                .find(|value| !value.is_empty()).map(str::to_owned)
        };
        (field("name"), field("description"))
    } else {
        (None, None)
    };
    Ok(CardContent { title, text, description })
}

fn resource(kind: Kind, filename: String, content: CardContent) -> Resource {
    let summary = content.description.as_deref().unwrap_or(&content.text)
        .lines().map(str::trim).find(|line| !line.is_empty()).unwrap_or("").chars().take(65).collect();
    let doc = content.document(&filename);
    Resource { kind, file: CardFile { filename, title: doc.title }, summary }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Store;

    #[test]
    fn reservation_retries_for_existing_file_and_folder() -> io::Result<()> {
        let root = tempfile::tempdir()?;
        let prefix = base36(12345);
        assert_eq!(prefix, "9ix");
        let id = |random: u32| format!("{prefix}{random:06}");
        let existing = root.path().join(id(7));
        fs::create_dir(&existing)?;
        fs::write(existing.join("keep"), b"existing conversation")?;
        fs::write(root.path().join(id(8)), b"existing file")?;
        let mut candidates = [id(7), id(8), id(9)].into_iter();
        let (key, folder) = reserve_folder(root.path(), || candidates.next().unwrap())?;
        assert_eq!(key, "9ix000009");
        assert!(folder.is_dir());
        assert_eq!(fs::read(existing.join("keep"))?, b"existing conversation");
        assert_eq!(fs::read(root.path().join(id(8)))?, b"existing file");
        Ok(())
    }

    #[test]
    fn settings_resources_and_sessions_follow_the_executable_directory() -> io::Result<()> {
        let input = tempfile::tempdir()?;
        let root = tempfile::tempdir()?;
        let installed = root.path().join("installed");
        fs::create_dir(&installed)?;
        let db = Portable::from_exe(&installed.join("dewdrop.exe"))?;
        let mut settings = Store::load(&db.settings_path())?;
        settings.alphabetical = true;
        settings.save(&db.settings_path())?;
        assert!(installed.join("settings.json").is_file());

        let json = input.path().join("设定.json");
        let world = "{\"name\":\"迷雾森林\",\"entries\":[]}".as_bytes();
        fs::write(&json, world)?;
        let original_world = db.import_resource(Kind::World, &json)?;
        let addon_one = db.import_resource(Kind::Addon, &json)?;
        let second = b"{\"name\":\"another note\"}";
        fs::write(&json, second)?;
        let addon_two = db.import_resource(Kind::Addon, &json)?;
        assert_ne!(addon_one.file.filename, addon_two.file.filename);

        let image = input.path().join("角色.png");
        let card = r#"{"spec":"chara_card_v2","data":{"name":"主角","description":"描述"}}"#;
        let mut png_bytes = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut png_bytes, 1, 1);
            encoder.add_text_chunk("chara".into(), STANDARD.encode(card)).unwrap();
            encoder.write_header().unwrap().write_image_data(&[0]).unwrap();
        }
        fs::write(&image, &png_bytes)?;
        let character = db.import_resource(Kind::Character, &image)?;
        assert_eq!(character.file.title, "主角");
        assert_eq!(db.read_resource(&character)?.text, card);
        assert_eq!(fs::read(installed.join("resources/worldbooks/设定.json"))?, world);
        assert_eq!(fs::read(installed.join("resources/characters/角色.png"))?, png_bytes);
        assert_eq!(fs::read(installed.join("resources/addons").join(&addon_two.file.filename))?, second);
        let (catalog, errors) = db.load_resources();
        assert_eq!((catalog.len(), errors), (4, 0));
        assert_eq!(catalog.iter().filter(|r| r.kind == Kind::Addon).count(), 2);

        let cards = Cards { world: Some(original_world.file), character: Some(character.file),
            addons: vec![addon_one.file, addon_two.file] };
        let document = Document { title: "会话".into(), text: "对话正文".into() };
        let (id, _) = db.create_session(document.clone(), cards.clone())?;
        let (other, _) = db.create_session(document, Cards::default())?;
        assert_ne!(id, other);
        let (stamp, digits) = id.split_at(id.len() - 6);
        assert!(u128::from_str_radix(stamp, 36).is_ok());
        assert!(digits.bytes().all(|b| b.is_ascii_digit()));
        fs::remove_file(installed.join("resources/characters/角色.png"))?;
        fs::write(installed.join("resources/worldbooks/设定.json"), b"changed")?;

        let relocated = root.path().join("relocated");
        fs::rename(&installed, &relocated)?;
        let restarted = Portable::from_exe(&relocated.join("dewdrop.exe"))?;
        assert!(Store::load(&restarted.settings_path())?.alphabetical);
        let folder = relocated.join("sessions").join(&id);
        assert_eq!(fs::read(folder.join("worldbooks/设定.json"))?, world);
        assert_eq!(fs::read(folder.join("characters/角色.png"))?, png_bytes);
        assert_eq!(fs::read(folder.join("addons").join(&cards.addons[0].filename))?, world);
        assert_eq!(fs::read(folder.join("addons").join(&cards.addons[1].filename))?, second);
        let (mut sessions, errors) = restarted.load_sessions();
        assert_eq!((sessions.len(), errors), (2, 0));
        let session = sessions.get_mut(&id).unwrap();
        assert_eq!(session.document.text, "对话正文");
        assert_eq!(session.cards.character.as_ref().unwrap().title, "主角");
        session.document.title = "改名".into();
        restarted.save_session(&id, session)?;
        assert_eq!(restarted.load_sessions().0[&id].document.title, "改名");
        restarted.delete_session(&id)?;
        assert!(!folder.exists());
        assert!(restarted.load_sessions().0.contains_key(&other));
        assert_eq!(fs::read(restarted.resource_dir(Kind::Addon).join(&cards.addons[0].filename))?, world);
        Ok(())
    }

    #[test]
    fn failed_copy_does_not_leave_a_new_session() -> io::Result<()> {
        let root = tempfile::tempdir()?;
        let db = Portable::from_exe(&root.path().join("dewdrop.exe"))?;
        let doc = Document { title: "未完成".into(), text: String::new() };
        let missing = CardFile { filename: "lost.json".into(), title: "遗失".into() };
        let cards = Cards { character: Some(missing), ..Default::default() };
        assert!(db.create_session(doc, cards).is_err());
        assert!(db.load_sessions().0.is_empty());
        assert_eq!(fs::read_dir(db.session_root())?.count(), 0);
        Ok(())
    }
}

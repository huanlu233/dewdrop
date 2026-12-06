#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod chat;
mod chat_api;
mod compression;
mod desktop;
mod history;
mod notices;
mod portable;
mod settings;
mod store;
mod thinking;
mod transport;
mod wizard;
use portable::{Cards, Kind, Portable, Resource, SavedSession};
use slint::{ModelRc, VecModel};
use std::{cell::RefCell, collections::BTreeMap, env, fs, rc::Rc};
use store::{Document, Store};
slint::include_modules!();

struct App {
    window: slint::Weak<MainWindow>,
    notice_timer: slint::Timer,
    data: RefCell<Store>,
    portable: Portable,
    chat: chat::ChatState,
    sessions: RefCell<BTreeMap<String, SavedSession>>,
    resources: RefCell<Vec<Resource>>,
    wizard: RefCell<wizard::Wizard>,
    history_state: RefCell<history::HistoryState>,
}
impl App {
    fn refresh(&self) {
        let Some(w) = self.window.upgrade() else {
            return;
        };
        let data = self.data.borrow();
        self.refresh_rows(&w);
        w.set_total(self.sessions.borrow().len() as i32);
        w.set_alphabetical(data.alphabetical);
    }
    fn refresh_resources(&self) {
        let resources = self.resources.borrow();
        let groups = Kind::ALL
            .into_iter()
            .map(|kind| {
                let items = resources
                    .iter()
                    .filter(|r| r.kind == kind)
                    .map(|r| ResourceItem {
                        title: r.file.title.as_str().into(),
                        filename: r.file.filename.as_str().into(),
                        summary: r.summary.as_str().into(),
                    })
                    .collect::<Vec<_>>();
                ResourceGroup {
                    title: kind.name().into(),
                    items: ModelRc::new(VecModel::from(items)),
                }
            })
            .collect::<Vec<_>>();
        self.window
            .unwrap()
            .set_resources(ModelRc::new(VecModel::from(groups)));
    }
    fn delete_resource(&self, kind: Kind, filename: &str) {
        let mut resources = self.resources.borrow_mut();
        let Some(index) = resources
            .iter()
            .position(|r| r.kind == kind && r.file.filename == filename)
        else {
            return;
        };
        if let Err(e) = self.portable.delete_resource(&resources[index]) {
            self.notice(format!("删除失败：{e}"));
            return;
        }
        resources.remove(index);
        drop(resources);
        self.refresh_resources();
        self.refresh_picker();
        self.notice(format!(
            "已从资源库删除{kind_name}「{filename}」",
            kind_name = kind.name()
        ));
    }
    fn edit<T>(&self, f: impl FnOnce(&mut Store) -> T) -> Option<T> {
        let mut next = self.data.borrow().clone();
        let result = f(&mut next);
        let path = self.portable.settings_path();
        if let Err(e) = next.save(&path) {
            self.notice(format!("无法保存设置（{}）：{e}", path.display()));
            return None;
        }
        self.data.replace(next);
        self.refresh();
        Some(result)
    }
    fn notice(&self, message: impl Into<slint::SharedString>) {
        if let Some(w) = self.window.upgrade() {
            w.set_notice(message.into());
            let window = self.window.clone();
            self.notice_timer.start(
                slint::TimerMode::SingleShot,
                std::time::Duration::from_secs(5),
                move || {
                    if let Some(w) = window.upgrade() {
                        w.set_notice("".into());
                    }
                },
            );
        }
    }
    fn open(&self, id: &str) {
        let Some(w) = self.window.upgrade() else {
            return;
        };
        if let Some(s) = self.sessions.borrow().get(id) {
            if w.get_active_id().as_str() != id {
                w.set_chat_draft("".into());
            }
            w.set_active_id(id.into());
            w.set_session_title(s.document.title.as_str().into());
            self.display_chat(id, s);
            w.set_page(4);
        }
    }
    fn create(&self, document: Document, cards: Cards) {
        let (id, session) = match self.portable.create_session(document, cards) {
            Ok(created) => created,
            Err(e) => {
                self.notice(format!("无法创建会话：{e}"));
                return;
            }
        };
        self.sessions.borrow_mut().insert(id.clone(), session);
        let w = self.window.unwrap();
        w.set_new_title("".into());
        w.set_query("".into());
        self.refresh();
        self.open(&id);
    }
    fn import_resources(&self, kind: Kind) {
        let Some(paths) = rfd::FileDialog::new()
            .set_title(format!("导入{}", kind.name()))
            .add_filter(kind.name(), kind.extensions())
            .pick_files()
        else {
            return;
        };
        let mut success = 0;
        let mut errors = Vec::new();
        {
            let mut resources = self.resources.borrow_mut();
            for path in paths {
                match self.portable.import_resource(kind, &path) {
                    Ok(resource) => {
                        resources.push(resource);
                        success += 1;
                    }
                    Err(e) => errors.push(format!(
                        "{}：{e}",
                        path.file_name().unwrap_or_default().to_string_lossy()
                    )),
                }
            }
            portable::sort_resources(&mut resources);
        }
        self.refresh_resources();
        self.refresh_picker();
        match errors.first() {
            None => self.notice(format!("已导入 {success} 项{}", kind.name())),
            Some(e) => self.notice(format!("已导入 {success} 项，{} 项失败。{e}", errors.len())),
        };
    }
    fn import_conversation(&self) {
        let Some(path) = rfd::FileDialog::new()
            .set_title("打开本地对话文本")
            .add_filter("对话文本", &["txt", "md", "markdown"])
            .pick_file()
        else {
            return;
        };
        let text = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(e) => {
                self.notice(format!("读取失败：{e}"));
                return;
            }
        };
        let title = path
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        self.create(Document { title, text }, Cards::default());
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    desktop::configure()?;
    let w = MainWindow::new()?;
    w.set_custom_titlebar(cfg!(target_os = "windows"));
    let portable = Portable::from_exe(&env::current_exe()?)?;
    let path = portable.settings_path();
    let data = match Store::load(&path) {
        Ok(data) => data,
        Err(e) => {
            rfd::MessageDialog::new()
                .set_title("无法读取 DewDrop 设置")
                .set_description(format!("{}\n{e}\n原数据文件未被修改。", path.display()))
                .show();
            return Err(e.into());
        }
    };
    let (sessions, session_errors) = portable.load_sessions();
    let (resources, resource_errors) = portable.load_resources();
    let app = Rc::new(App {
        window: w.as_weak(),
        notice_timer: slint::Timer::default(),
        data: RefCell::new(data),
        portable,
        chat: Default::default(),
        sessions: RefCell::new(sessions),
        resources: RefCell::new(resources),
        wizard: RefCell::default(),
        history_state: RefCell::default(),
    });
    app.refresh();
    app.refresh_resources();
    if session_errors + resource_errors > 0 {
        app.notice(format!(
            "有 {session_errors} 项会话和 {resource_errors} 项资源无法读取。"
        ));
    }
    history::connect(&w, &app);
    chat::connect(&w, &app);
    wizard::connect(&w, &app);
    settings::connect(&w, &app);
    notices::connect(&w);
    let a = app.clone();
    w.on_notify(move |message| a.notice(message));
    let a = app.clone();
    w.on_filter(move |_| a.refresh());
    let a = app.clone();
    w.on_toggle_sort(move || {
        if let Some(alpha) = a.edit(|db| {
            db.alphabetical = !db.alphabetical;
            db.alphabetical
        }) {
            a.notice(if alpha {
                "历史对话已按名称排列"
            } else {
                "历史对话已按最近更新排列"
            });
        }
    });
    let a = app.clone();
    w.on_choose_file(move || a.import_conversation());
    let a = app.clone();
    w.on_choose_resource(move |index| {
        if let Some(kind) = Kind::from_index(index) {
            a.import_resources(kind);
        }
    });
    let a = app.clone();
    w.on_delete_resource(move |index, filename| {
        if let Some(kind) = Kind::from_index(index) {
            a.delete_resource(kind, &filename);
        }
    });
    let a = app.clone();
    w.on_read_resource(move |index, filename| {
        let Some(kind) = Kind::from_index(index) else {
            return;
        };
        if let Some(entry) = a
            .resources
            .borrow()
            .iter()
            .find(|r| r.kind == kind && r.file.filename == filename.as_str())
        {
            match a.portable.read_resource(entry) {
                Ok(doc) => {
                    let w = a.window.unwrap();
                    w.set_resource_title(doc.title.as_str().into());
                    w.set_resource_text(doc.text.as_str().into());
                    w.set_page(5);
                }
                Err(e) => a.notice(format!("读取资源失败：{e}")),
            }
        }
    });
    w.on_select_session(move |id| app.open(&id));
    w.run()?;
    Ok(())
}

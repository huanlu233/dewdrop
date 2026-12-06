use crate::{Dependency, MainWindow, SettingsState};
use serde::Deserialize;
use slint::{ComponentHandle, ModelRc, VecModel};
use std::sync::LazyLock;

#[derive(Deserialize)]
struct Entry {
    name: String,
    version: String,
    license: String,
    texts: Vec<usize>,
}
#[derive(Deserialize)]
struct Notices {
    entries: Vec<Entry>,
    texts: Vec<String>,
}
static NOTICES: LazyLock<Notices> = LazyLock::new(|| {
    serde_json::from_str(include_str!(concat!(
        env!("OUT_DIR"),
        "/dependency-notices.json"
    )))
    .expect("bundled dependency notices")
});
pub fn connect(w: &MainWindow) {
    let state = w.global::<SettingsState>();
    let rows = NOTICES
        .entries
        .iter()
        .filter(|e| e.name != "slint")
        .map(|e| Dependency {
            name: e.name.as_str().into(),
            version: e.version.as_str().into(),
            license: e.license.as_str().into(),
        })
        .collect::<Vec<_>>();
    state.set_licenses(ModelRc::new(VecModel::from(rows)));
    let weak = w.as_weak();
    state.on_read_license(move |index| {
        let w = weak.unwrap();
        let s = w.global::<SettingsState>();
        let entry = if index == -1 {
            NOTICES.entries.iter().find(|e| e.name == "slint")
        } else {
            NOTICES
                .entries
                .iter()
                .filter(|e| e.name != "slint")
                .nth(index as usize)
        };
        if let Some(e) = entry {
            let mut body = format!("{}  {}\n{}\n", e.name, e.version, e.license);
            for &id in &e.texts {
                body.push_str("\n");
                body.push_str(&NOTICES.texts[id]);
                body.push_str("\n");
            }
            if e.texts.is_empty() {
                body.push_str("\n此依赖包在 Cargo 元数据中声明了上述许可，未单独附带许可文件。");
            }
            s.set_license_body(body.into());
            s.set_license_title(e.name.as_str().into());
            s.set_tab(3);
        }
    });
}

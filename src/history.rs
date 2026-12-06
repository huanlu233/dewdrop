use super::{App, HistoryItem, MainWindow, portable::SavedSession, store};
use slint::{ModelRc, VecModel};
use std::{
    collections::{BTreeMap, BTreeSet},
    rc::Rc,
};

#[derive(Default)]
pub(super) struct HistoryState {
    multi: bool,
    selected: BTreeSet<String>,
    pending: Option<Change>,
}

#[derive(Clone)]
enum Change {
    Rename(String),
    Delete { ids: BTreeSet<String>, batch: bool },
}

impl App {
    fn visible_sessions<'a>(
        &self,
        sessions: &'a BTreeMap<String, SavedSession>,
        query: &str,
    ) -> Vec<(&'a String, &'a SavedSession)> {
        let query = query.trim().to_lowercase();
        let mut rows = sessions
            .iter()
            .filter(|(_, s)| s.document.title.to_lowercase().contains(&query))
            .collect::<Vec<_>>();
        if self.data.borrow().alphabetical {
            rows.sort_by_cached_key(|(_, s)| s.document.title.to_lowercase());
        } else {
            rows.sort_by_key(|(id, s)| std::cmp::Reverse((s.updated, *id)));
        }
        rows
    }

    pub(super) fn refresh_rows(&self, w: &MainWindow) {
        let state = self.history_state.borrow();
        let sessions = self.sessions.borrow();
        let rows: Vec<_> = self
            .visible_sessions(&sessions, &w.get_query())
            .into_iter()
            .map(|(id, s)| HistoryItem {
                id: id.as_str().into(),
                title: s.document.title.as_str().into(),
                selected: state.selected.contains(id),
            })
            .collect();
        w.set_all_visible_selected(!rows.is_empty() && rows.iter().all(|row| row.selected));
        w.set_history(ModelRc::new(VecModel::from(rows)));
        w.set_multi(state.multi);
        w.set_selected_count(state.selected.len() as i32);
    }

    fn change_selection(&self, change: impl FnOnce(&mut HistoryState)) {
        change(&mut self.history_state.borrow_mut());
        self.refresh_rows(&self.window.unwrap());
    }

    fn prompt(&self, change: Change) {
        let w = self.window.unwrap();
        let sessions = self.sessions.borrow();
        let kind = match &change {
            Change::Rename(id) => {
                let Some(s) = sessions.get(id) else { return };
                w.set_prompt_title(s.document.title.as_str().into());
                1
            }
            Change::Delete { ids, .. } => {
                if ids.is_empty() {
                    return;
                }
                let target = if ids.len() == 1 {
                    let Some(s) = ids.first().and_then(|id| sessions.get(id)) else {
                        return;
                    };
                    let t = &s.document.title;
                    let short: String = t.chars().take(36).collect();
                    format!(
                        "「{short}{}」",
                        if t.chars().count() > 36 { "…" } else { "" }
                    )
                } else {
                    format!("选中的 {} 个对话", ids.len())
                };
                let visible = self
                    .visible_sessions(&sessions, &w.get_query())
                    .into_iter()
                    .filter(|(id, _)| ids.contains(*id))
                    .count();
                let hidden = ids.len().saturating_sub(visible);
                let extra = if hidden > 0 {
                    format!("其中 {hidden} 项不在当前搜索结果中。")
                } else {
                    String::new()
                };
                w.set_prompt_description(
                    format!("将删除{target}及其卡片副本。{extra}此操作无法撤销。").into(),
                );
                2
            }
        };
        self.history_state.borrow_mut().pending = Some(change);
        w.set_history_prompt(kind);
    }

    fn close_prompt(&self) {
        self.history_state.borrow_mut().pending = None;
        self.window.unwrap().set_history_prompt(0);
    }

    fn confirm_change(&self) {
        let w = self.window.unwrap();
        let pending = self.history_state.borrow().pending.clone();
        match pending {
            Some(Change::Rename(id)) => {
                let input = w.get_prompt_title();
                let title = input.trim();
                if title.is_empty() {
                    self.notice("请输入对话名称");
                    return;
                }
                let Some(mut session) = self.sessions.borrow().get(&id).cloned() else {
                    return;
                };
                session.document.title = title.into();
                session.updated = store::now();
                if let Err(e) = self.portable.save_session(&id, &session) {
                    self.notice(format!("重命名失败：{e}"));
                    return;
                }
                self.sessions.borrow_mut().insert(id.clone(), session);
                self.refresh();
                if w.get_active_id().as_str() == id {
                    w.set_session_title(title.into());
                }
                self.close_prompt();
                self.notice("对话已重命名");
            }
            Some(Change::Delete { ids, batch }) => {
                let mut deleted = BTreeSet::new();
                let mut first_error = None;
                for id in &ids {
                    match self.portable.delete_session(id) {
                        Ok(()) => {
                            deleted.insert(id.clone());
                        }
                        Err(e) => {
                            first_error.get_or_insert(e);
                        }
                    }
                }
                self.sessions
                    .borrow_mut()
                    .retain(|id, _| !deleted.contains(id));
                if deleted.contains(w.get_active_id().as_str()) {
                    w.set_active_id("".into());
                    w.set_session_title("".into());
                    if w.get_page() == 4 {
                        w.set_page(0);
                    }
                }
                self.change_selection(|s| {
                    s.selected.retain(|id| !deleted.contains(id));
                    if batch && first_error.is_none() {
                        s.multi = false;
                    }
                });
                self.refresh();
                self.close_prompt();
                let count = deleted.len();
                if let Some(e) = first_error {
                    self.notice(format!(
                        "已删除 {count} 个对话，{} 个删除失败：{e}",
                        ids.len() - count
                    ));
                } else {
                    self.notice(format!("已删除 {count} 个对话"));
                }
            }
            None => {}
        }
    }
}

pub(super) fn connect(w: &MainWindow, app: &Rc<App>) {
    let a = app.clone();
    w.on_toggle_multi(move || {
        a.change_selection(|s| {
            s.multi = !s.multi;
            s.selected.clear();
        })
    });
    let a = app.clone();
    w.on_toggle_selection(move |id| {
        a.change_selection(|s| {
            if s.multi && !s.selected.remove(id.as_str()) {
                s.selected.insert(id.to_string());
            }
        });
    });
    let a = app.clone();
    w.on_toggle_visible(move || {
        let w = a.window.unwrap();
        let sessions = a.sessions.borrow();
        let visible = a.visible_sessions(&sessions, &w.get_query());
        a.change_selection(|s| {
            if !s.multi {
                return;
            }
            let deselect = visible.iter().all(|(id, _)| s.selected.contains(*id));
            for (id, _) in visible {
                if deselect {
                    s.selected.remove(id);
                } else {
                    s.selected.insert(id.clone());
                }
            }
        });
    });
    let a = app.clone();
    w.on_request_rename(move |id| a.prompt(Change::Rename(id.to_string())));
    let a = app.clone();
    w.on_request_delete(move |id| {
        let batch = id.is_empty();
        let ids = if batch {
            a.history_state.borrow().selected.clone()
        } else {
            BTreeSet::from([id.to_string()])
        };
        a.prompt(Change::Delete { ids, batch });
    });
    let a = app.clone();
    w.on_confirm_history(move || a.confirm_change());
    let a = app.clone();
    w.on_cancel_history(move || a.close_prompt());
}

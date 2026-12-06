use crate::{
    App, MainWindow, PickerItem, SetupCard,
    portable::{CardFile, Cards, Kind},
    store::Document,
};
use slint::{Model, ModelRc, VecModel};
use std::rc::Rc;

#[derive(Default)]
pub(super) struct Wizard {
    cards: Cards,
    picker: Option<Picker>,
}

struct Picker {
    kind: Kind,
    query: String,
    selected: Vec<CardFile>,
}

impl App {
    fn reset_draft(&self) {
        let w = self.window.unwrap();
        self.wizard.replace(Wizard::default());
        w.set_picker_kind(-1);
        w.set_new_title("".into());
        self.display_draft();
        w.set_page(1);
    }

    fn display_draft(&self) {
        fn card(doc: Option<&CardFile>, detail: &str) -> SetupCard {
            match doc {
                Some(d) => SetupCard {
                    name: d.title.as_str().into(),
                    detail: detail.into(),
                },
                None => SetupCard::default(),
            }
        }
        let w = self.window.unwrap();
        let draft = self.wizard.borrow();
        let catalog = self.resources.borrow();
        let cards = &draft.cards;
        w.set_world(card(cards.world.as_ref(), "规则背景 · 已选择"));
        let summary = cards
            .character
            .as_ref()
            .and_then(|c| {
                catalog
                    .iter()
                    .find(|r| r.kind == Kind::Character && r.file.filename == c.filename)
            })
            .map_or("", |r| r.summary.as_str());
        w.set_character(card(cards.character.as_ref(), summary));
        let count = cards.addons.len();
        let status = if count > 1 {
            format!("{count} 项")
        } else {
            "已选择".into()
        };
        w.set_addon(card(cards.addons.last(), &status));
    }

    pub(super) fn refresh_picker(&self) {
        let w = self.window.unwrap();
        let draft = self.wizard.borrow();
        let Some(picker) = &draft.picker else { return };
        let catalog = self.resources.borrow();
        let rows = catalog
            .iter()
            .filter(|r| r.kind == picker.kind)
            .filter(|r| {
                r.file.title.to_lowercase().contains(&picker.query)
                    || r.file.filename.to_lowercase().contains(&picker.query)
            })
            .map(|r| PickerItem {
                key: r.file.filename.as_str().into(),
                title: r.file.title.as_str().into(),
                selected: picker
                    .selected
                    .iter()
                    .any(|f| f.filename == r.file.filename),
            })
            .collect::<Vec<_>>();
        w.set_picker_count(picker.selected.len() as i32);
        w.set_picker_items(ModelRc::new(VecModel::from(rows)));
    }

    fn open_picker(&self, index: i32) {
        let Some(kind) = Kind::from_index(index) else {
            return;
        };
        let mut draft = self.wizard.borrow_mut();
        draft.picker = Some(Picker {
            kind,
            query: String::new(),
            selected: draft.cards.for_kind(kind).to_vec(),
        });
        drop(draft);
        self.refresh_picker();
        self.window.unwrap().set_picker_kind(index);
    }

    fn toggle_card(&self, key: &str) {
        let mut draft = self.wizard.borrow_mut();
        let Some(picker) = &mut draft.picker else {
            return;
        };
        if let Some(idx) = picker.selected.iter().position(|f| f.filename == key) {
            picker.selected.remove(idx);
        } else if let Some(r) = self
            .resources
            .borrow()
            .iter()
            .find(|r| r.kind == picker.kind && r.file.filename == key)
        {
            if picker.kind != Kind::Addon {
                picker.selected.clear();
            }
            picker.selected.push(r.file.clone());
        }
        let w = self.window.unwrap();
        let rows = w.get_picker_items();
        for (idx, mut row) in rows.iter().enumerate() {
            let selected = picker
                .selected
                .iter()
                .any(|f| f.filename == row.key.as_str());
            if row.selected != selected {
                row.selected = selected;
                rows.set_row_data(idx, row);
            }
        }
        w.set_picker_count(picker.selected.len() as i32);
    }

    fn close_picker(&self, apply: bool) {
        let mut draft = self.wizard.borrow_mut();
        if let Some(picker) = draft.picker.take().filter(|_| apply) {
            draft.cards.set(picker.kind, picker.selected);
        }
        drop(draft);
        self.window.unwrap().set_picker_kind(-1);
        self.display_draft();
    }
}

pub(super) fn connect(w: &MainWindow, app: &Rc<App>) {
    let a = app.clone();
    w.on_begin_wizard(move || a.reset_draft());
    let a = app.clone();
    w.on_reset_wizard(move || a.reset_draft());
    let a = app.clone();
    w.on_open_picker(move |kind| a.open_picker(kind));
    let a = app.clone();
    w.on_search_picker(move |query| {
        if let Some(picker) = &mut a.wizard.borrow_mut().picker {
            picker.query = query.trim().to_lowercase();
        }
        a.refresh_picker();
    });
    let a = app.clone();
    w.on_toggle_picker_card(move |key| a.toggle_card(&key));
    let a = app.clone();
    w.on_close_picker(move |apply| a.close_picker(apply));
    let a = app.clone();
    w.on_create_session(move |title| {
        let title = title.trim();
        if title.is_empty() {
            a.notice("请先填写会话标题");
            return;
        }
        let cards = a.wizard.borrow().cards.clone();
        a.create(
            Document {
                title: title.into(),
                text: String::new(),
            },
            cards,
        );
    });
}

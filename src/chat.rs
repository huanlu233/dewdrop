use crate::{App, MainWindow, ChatRow, chat_api::{Choice, Message, Request, Role}, portable::SavedSession, store::now};
use slint::{ComponentHandle, ModelRc, VecModel};
use std::{cell::RefCell, collections::{BTreeMap, BTreeSet}, rc::Rc};

#[derive(Default)]
pub struct ChatState {
    busy: RefCell<BTreeSet<String>>,
    errors: RefCell<BTreeMap<String, String>>,
    live: RefCell<BTreeMap<String,Live>>,
}
struct Live { text: String, thought: String, label: String, input: usize, regenerate: bool }

impl App {
    fn show_meter(&self, w: &MainWindow, session: &SavedSession, choice: Option<&Choice>, draft: &str) {
        let data = self.data.borrow();
        let Some((c,p)) = choice.and_then(|c| data.model_profiles.iter().find(|p| p.id==c.profile).map(|p| (c,&p.settings))) else {
            w.set_context_limit(0.); w.set_context_used(0.); return;
        };
        let live = self.chat.live.borrow();
        let (used,est) = if let Some(l)=live.get(w.get_active_id().as_str()) {
            (l.input.saturating_add(l.text.len()).saturating_add(l.thought.len()),true)
        } else { crate::chat_api::meter(&session.messages,draft,&session.document.text,p,c) };
        w.set_context_limit(p.context as f32); w.set_context_used(used as f32); w.set_context_estimate(est);
    }
    fn thinking_options(&self, choice: &Choice) -> Option<crate::thinking::Thinking> {
        let data = self.data.borrow();
        let p = &data.model_profiles.iter().find(|p| p.id == choice.profile)?.settings;
        Some(crate::thinking::Thinking::for_model(p.provider, &choice.model, p.max_tokens))
    }
    fn choices(&self) -> Vec<(Choice, String)> {
        self.data.borrow().model_profiles.iter().flat_map(|p| p.settings.models.iter().map(|model| (
            Choice { profile: p.id, model: model.clone() }, format!("{} · {}", p.name, model),
        ))).collect()
    }

    pub fn display_chat(&self, id: &str, session: &SavedSession) {
        let w = self.window.unwrap();
        let choices = self.choices();
        // Never silently route a conversation to a different provider after its saved model is removed.
        let index = match &session.chat_model {
            Some(chosen) => choices.iter().position(|(c, _)| c == chosen),
            None => (!choices.is_empty()).then_some(0),
        };
        let levels = index.and_then(|i| self.thinking_options(&choices[i].0)).map_or(&[][..], |t| t.levels);
        self.show_meter(&w, session, index.map(|i| &choices[i].0), &w.get_chat_draft());
        let key = session.thinking_effort.as_deref().unwrap_or("default");
        w.set_effort_index(levels.iter().position(|k| *k == key).unwrap_or(0) as i32);
        w.set_effort_levels(ModelRc::new(VecModel::from(levels.iter().map(|k| crate::thinking::label(k).into()).collect::<Vec<_>>())));
        w.set_chat_models(ModelRc::new(VecModel::from(choices.into_iter().map(|(_, label)| label.into()).collect::<Vec<_>>())));
        w.set_chat_index(index.map_or(-1, |i| i as i32));
        let mut rows = Vec::new();
        if !session.document.text.trim().is_empty() {
            rows.push(ChatRow { speaker: "导入的对话记录".into(), body: session.document.text.as_str().into(), imported: true, ..Default::default() });
        }
        rows.extend(session.messages.iter().map(|m| ChatRow {
            speaker: if m.role == Role::User { "我".into() } else if let Some(info) = &m.reported { info.footer().into() }
                else if !m.thought.trim().is_empty() { "模型未记录 · 已思考 · 强度未记录".into() }
                else { "模型未记录 · 思考模式未记录".into() },
            body: m.content.as_str().into(), player: m.role == Role::User, thought: m.thought.as_str().into(), imported: false,
        }));
        let live = self.chat.live.borrow();
        if let Some(l) = live.get(id) {
            if l.regenerate { rows.pop(); }
            w.set_live_text(l.text.as_str().into()); w.set_live_thought(l.thought.as_str().into()); w.set_live_label(l.label.as_str().into());
        } else {
            w.set_live_text("".into()); w.set_live_thought("".into()); w.set_live_label("".into());
        }
        w.set_chat_rows(ModelRc::new(VecModel::from(rows)));
        w.set_chat_busy(self.chat.busy.borrow().contains(id));
        w.set_chat_pending(session.messages.last().is_some_and(|m| m.role == Role::User));
        w.set_chat_error(self.chat.errors.borrow().get(id).map(String::as_str).unwrap_or("").into());
    }

    fn commit_chat(&self, id: &str, session: SavedSession) -> Result<(), String> {
        self.portable.save_session(id, &session).map_err(|e| format!("保存对话失败：{e}"))?;
        self.sessions.borrow_mut().insert(id.to_owned(), session);
        self.refresh();
        Ok(())
    }

    fn redraw_chat(&self, id: &str) {
        let w = self.window.unwrap();
        if w.get_page() == 4 && w.get_active_id().as_str() == id {
            if let Some(session) = self.sessions.borrow().get(id) { self.display_chat(id, session); }
        }
    }

    fn select_chat_model(&self, index: i32) -> Result<(), String> {
        let id = self.window.unwrap().get_active_id();
        if self.chat.busy.borrow().contains(id.as_str()) { return Err("请等待当前回复完成".into()); }
        let (choice, _) = self.choices().into_iter().nth(index as usize).ok_or("模型不存在")?;
        let mut session = self.sessions.borrow().get(id.as_str()).cloned().ok_or("会话不存在")?;
        if session.chat_model.as_ref() != Some(&choice) { session.thinking_effort = None; }
        session.chat_model = Some(choice);
        self.commit_chat(&id, session)?;
        self.chat.errors.borrow_mut().remove(id.as_str());
        self.redraw_chat(&id);
        Ok(())
    }

    fn submit_chat(&self, text: &str, retry: bool, regenerate: bool) -> Result<(), String> {
        let w = self.window.unwrap();
        let id = w.get_active_id().to_string();
        if self.chat.busy.borrow().contains(&id) { return Err("请等待当前回复完成".into()); }
        let (choice, label) = self.choices().into_iter().nth(w.get_chat_index() as usize)
            .ok_or("请先选择模型，或在设置中添加模型")?;
        let prefs = self.data.borrow().model_profiles.iter().find(|p| p.id == choice.profile)
            .ok_or("模型配置已删除")?.settings.clone();
        let key = self.keys.borrow().get(&choice.profile).map(ToString::to_string).unwrap_or_default();
        let mut session = self.sessions.borrow().get(&id).cloned().ok_or("会话不存在")?;
        let pending = session.messages.last().is_some_and(|m| m.role == Role::User);
        if regenerate {
            if !session.messages.last().is_some_and(|m| m.role == Role::Assistant) { return Err("没有可重新生成的回复".into()); }
        } else if retry {
            if !pending { return Err("没有待回复的消息".into()); }
        } else {
            let content = text.trim();
            if content.is_empty() { return Err("请输入消息".into()); }
            if pending { session.messages.pop(); }
            session.messages.push(Message { role: Role::User, content: content.into(), model: String::new(), reported: None, thought: String::new(), usage: None });
        }
        // Keep the original reply on disk until a replacement succeeds.
        let history = &session.messages[..session.messages.len() - usize::from(regenerate)];
        let request = Request::build(&prefs, &choice.model, history, &session.document.text, session.thinking_effort.as_deref())?;
        let input = crate::chat_api::meter(history,"",&session.document.text,&prefs,&choice).0;
        session.chat_model = Some(choice);
        session.updated = now();
        self.commit_chat(&id, session)?;
        self.chat.busy.borrow_mut().insert(id.clone());
        self.chat.live.borrow_mut().insert(id.clone(),Live { text:String::new(),thought:String::new(),label:String::new(),input,regenerate });
        self.chat.errors.borrow_mut().remove(&id);
        self.redraw_chat(&id);
        let weak = w.as_weak();
        std::thread::spawn(move || {
            let mut last = None;
            let (mut text,mut thought) = (String::new(),String::new());
            let result = request.run(&key, |t,r,report| {
                text.push_str(t); thought.push_str(r);
                if last.is_some_and(|at: std::time::Instant| at.elapsed().as_millis()<32) { return; }
                last = Some(std::time::Instant::now());
                let (part, note, target)=(std::mem::take(&mut text),std::mem::take(&mut thought),id.clone());
                let footer = report.footer();
                let _ = weak.upgrade_in_event_loop(move |w| w.invoke_chat_delta(target.into(),part.into(),note.into(),footer.into()));
            });
            let _ = weak.upgrade_in_event_loop(move |w| {
                let (reply,err) = match result { Ok(reply)=>(reply,String::new()), Err(err)=>(Default::default(),err) };
                let report = crate::ResponseInfo { model: reply.report.model.into(), effort: reply.report.effort.into(), reasoned: reply.report.reasoned };
                w.invoke_chat_finished(id.into(),label.into(),reply.text.into(),reply.thought.into(),reply.total.map_or(-1,|n| n.min(i32::MAX as u32) as i32),err.into(),report);
            });
        });
        Ok(())
    }

    fn finish_chat(&self, id: &str, label: &str, reply: &str, thought: &str, total: i32, err: &str, report: crate::ResponseInfo) {
        if !self.chat.busy.borrow_mut().remove(id) { return; }
        self.chat.live.borrow_mut().remove(id);
        let Some(mut session) = self.sessions.borrow().get(id).cloned() else { return };
        let result = if err.is_empty() {
            if session.messages.last().is_some_and(|m| m.role == Role::Assistant) { session.messages.pop(); }
            let usage = session.chat_model.clone().filter(|_| total>=0).map(|choice| crate::chat_api::Usage {choice,total:total as u32});
            let reported = Some(crate::chat_api::stream::Report { model: report.model.to_string(), effort: report.effort.to_string(), reasoned: report.reasoned });
            session.messages.push(Message { role: Role::Assistant, content: reply.into(), model: label.into(), reported, thought:thought.into(),usage });
            session.updated = now();
            self.commit_chat(id, session)
        } else { Err(err.into()) };
        if let Err(e) = result { self.chat.errors.borrow_mut().insert(id.to_owned(), e); }
        self.redraw_chat(id);
    }
}

pub fn connect(w: &MainWindow, app: &Rc<App>) {
    let a = app.clone();
    w.on_quick_chat(move || a.create(crate::Document { title: "新对话".into(), text: String::new() }, Default::default()));
    let a = app.clone();
    w.on_pick_chat_model(move |index| {
        if let Err(e) = a.select_chat_model(index) {
            a.notice(e);
            a.redraw_chat(&a.window.unwrap().get_active_id());
        }
    });
    let a = app.clone();
    w.on_pick_effort(move |index| {
        let w = a.window.unwrap();
        let id = w.get_active_id();
        if a.chat.busy.borrow().contains(id.as_str()) { return; }
        let Some((choice, _)) = a.choices().into_iter().nth(w.get_chat_index() as usize) else { return };
        let Some(levels) = a.thinking_options(&choice) else { return };
        let Some(&key) = levels.levels.get(index as usize) else { return };
        let Some(mut session) = a.sessions.borrow().get(id.as_str()).cloned() else { return };
        session.chat_model = Some(choice);
        session.thinking_effort = (key != "default").then(|| key.to_owned());
        if let Err(e) = a.commit_chat(&id, session) { a.notice(e); }
        a.redraw_chat(&id);
    });
    let a = app.clone();
    w.on_send_chat(move |text, retry| match a.submit_chat(&text, retry, false) {
        Ok(()) => true,
        Err(e) => { a.window.unwrap().set_chat_error(e.into()); false }
    });
    let a = app.clone();
    w.on_regenerate_chat(move || {
        if let Err(e) = a.submit_chat("", false, true) { a.window.unwrap().set_chat_error(e.into()); }
    });
    let a = app.clone();
    w.on_chat_finished(move |id,label,reply,thought,total,err,report| a.finish_chat(&id,&label,&reply,&thought,total,&err,report));
    let a=app.clone();
    w.on_chat_delta(move |id,text,thought,footer| {
        let mut streams=a.chat.live.borrow_mut();
        let Some(l)=streams.get_mut(id.as_str()) else {return};
        l.text.push_str(&text); l.thought.push_str(&thought);
        l.label = footer.to_string();
        let w=a.window.unwrap();
        if w.get_page()==4 && w.get_active_id()==id {
            w.set_live_label(footer);
            if !text.is_empty() { w.set_live_text(l.text.as_str().into()); }
            if !thought.is_empty() { w.set_live_thought(l.thought.as_str().into()); }
            w.set_context_used((l.input+l.text.len()+l.thought.len()) as f32);
        }
    });
    let a=app.clone();
    w.on_measure_draft(move |draft| {
        let w=a.window.unwrap();
        let id=w.get_active_id();
        let sessions=a.sessions.borrow();
        if let Some(s)=sessions.get(id.as_str()) {
            let choices=a.choices();
            a.show_meter(&w,s,choices.get(w.get_chat_index() as usize).map(|(c,_)| c),&draft);
        }
    });
}

#[cfg(all(test, windows))]
mod tests;

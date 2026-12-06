use crate::{
    App, ChatRow, MainWindow,
    chat_api::{Choice, Message, Role},
    portable::SavedSession,
    store::now,
};
use slint::{ComponentHandle, ModelRc, VecModel};
use std::{cell::RefCell, collections::BTreeMap, rc::Rc, sync::Arc};

#[derive(Default)]
pub struct ChatState {
    errors: RefCell<BTreeMap<String, String>>,
    prompt_size: RefCell<Option<(String, usize)>>,
    live: RefCell<BTreeMap<String, Live>>,
}
struct Live {
    cancel: Arc<crate::transport::Cancellation>,
    model_label: String,
    report: Option<crate::chat_api::stream::Report>,
    text: String,
    thought: String,
    label: String,
    input: usize,
    regenerate: bool,
    // Byte boundaries between the saved reply and this request's streamed suffix.
    prefix: (usize, usize),
}

impl Live {
    fn generated_bytes(&self) -> usize {
        self.text.len() - self.prefix.0 + (self.thought.len() - self.prefix.1)
    }
}

impl App {
    fn show_meter(
        &self,
        w: &MainWindow,
        session: &SavedSession,
        choice: Option<&Choice>,
        draft: &str,
    ) {
        let data = self.data.borrow();
        let Some((c, p)) = choice.and_then(|c| {
            data.model_profiles
                .iter()
                .find(|p| p.id == c.profile)
                .map(|p| (c, &p.settings))
        }) else {
            w.set_context_limit(0.);
            w.set_context_used(0.);
            return;
        };
        let live = self.chat.live.borrow();
        let (used, est) = if let Some(l) = live.get(w.get_active_id().as_str()) {
            (l.input.saturating_add(l.generated_bytes()), true)
        } else {
            let id = w.get_active_id();
            let system_len =
                if session.cards.is_empty() || !crate::chat_api::supports_cards(p.provider) {
                    0
                } else {
                    let mut cached = self.chat.prompt_size.borrow_mut();
                    if !cached.as_ref().is_some_and(|(key, _)| key == id.as_str()) {
                        let len = self
                            .portable
                            .session_prompt(&id, &session.cards)
                            .map_or(0, |s| s.len());
                        *cached = Some((id.to_string(), len));
                    }
                    cached.as_ref().unwrap().1
                };
            let summary = session
                .summary
                .as_ref()
                .filter(|m| m.valid_for(session.messages.len()));
            let start = summary.map_or(0, |m| m.covered);
            let imported = if summary.is_some_and(|m| m.imported) {
                ""
            } else {
                &session.document.text
            };
            crate::chat_api::meter(
                &session.messages[start..],
                draft,
                imported,
                system_len + summary.map_or(0, |m| m.prefix_len()),
                p,
                c,
            )
        };
        w.set_context_limit(p.context as f32);
        w.set_context_used(used as f32);
        w.set_context_estimate(est);
    }
    fn thinking_options(&self, choice: &Choice) -> Option<crate::thinking::Thinking> {
        let data = self.data.borrow();
        let p = &data
            .model_profiles
            .iter()
            .find(|p| p.id == choice.profile)?
            .settings;
        Some(crate::thinking::Thinking::for_model(
            p.provider,
            &choice.model,
            p.max_tokens,
        ))
    }
    fn choices(&self) -> Vec<(Choice, String)> {
        self.data
            .borrow()
            .model_profiles
            .iter()
            .flat_map(|p| {
                p.settings.models.iter().map(|model| {
                    (
                        Choice {
                            profile: p.id,
                            model: model.clone(),
                        },
                        format!("{} · {}", p.name, model),
                    )
                })
            })
            .collect()
    }

    pub fn display_chat(&self, id: &str, session: &SavedSession) {
        let w = self.window.unwrap();
        let choices = self.choices();
        // Never silently route a conversation to a different provider after its saved model is removed.
        let index = match &session.chat_model {
            Some(chosen) => choices.iter().position(|(c, _)| c == chosen),
            None => (!choices.is_empty()).then_some(0),
        };
        let levels = index
            .and_then(|i| self.thinking_options(&choices[i].0))
            .map_or(&[][..], |t| t.levels);
        self.show_meter(
            &w,
            session,
            index.map(|i| &choices[i].0),
            &w.get_chat_draft(),
        );
        let key = session.thinking_effort.as_deref().unwrap_or("default");
        w.set_effort_index(levels.iter().position(|k| *k == key).unwrap_or(0) as i32);
        w.set_effort_levels(ModelRc::new(VecModel::from(
            levels
                .iter()
                .map(|k| crate::thinking::label(k).into())
                .collect::<Vec<_>>(),
        )));
        w.set_chat_models(ModelRc::new(VecModel::from(
            choices
                .into_iter()
                .map(|(_, label)| label.into())
                .collect::<Vec<_>>(),
        )));
        w.set_chat_index(index.map_or(-1, |i| i as i32));
        let mut rows = Vec::new();
        if !session.document.text.trim().is_empty() {
            rows.push(ChatRow {
                speaker: "导入的对话记录".into(),
                body: session.document.text.as_str().into(),
                imported: true,
                ..Default::default()
            });
        }
        rows.extend(session.messages.iter().map(|m| ChatRow {
            speaker: if m.role == Role::User {
                "我".into()
            } else if let Some(info) = &m.reported {
                info.footer().into()
            } else if !m.thought.trim().is_empty() {
                "模型未记录 · 已思考 · 强度未记录".into()
            } else {
                "模型未记录 · 思考模式未记录".into()
            },
            body: m.content.as_str().into(),
            player: m.role == Role::User,
            thought: m.thought.as_str().into(),
            imported: false,
        }));
        let live = self.chat.live.borrow();
        if let Some(l) = live.get(id) {
            if l.regenerate {
                rows.pop();
            }
            w.set_live_text(l.text.as_str().into());
            w.set_live_thought(l.thought.as_str().into());
            w.set_live_label(l.label.as_str().into());
        } else {
            w.set_live_text("".into());
            w.set_live_thought("".into());
            w.set_live_label("".into());
        }
        w.set_chat_rows(ModelRc::new(VecModel::from(rows)));
        w.set_chat_busy(live.contains_key(id));
        w.set_chat_stopped(session.reply_stopped);
        w.set_chat_pending(
            session
                .messages
                .last()
                .is_some_and(|m| m.role == Role::User),
        );
        w.set_chat_error(
            self.chat
                .errors
                .borrow()
                .get(id)
                .map(String::as_str)
                .unwrap_or("")
                .into(),
        );
    }

    fn commit_chat(&self, id: &str, session: SavedSession) -> Result<(), String> {
        self.portable
            .save_session(id, &session)
            .map_err(|e| format!("保存对话失败：{e}"))?;
        self.sessions.borrow_mut().insert(id.to_owned(), session);
        self.refresh();
        Ok(())
    }

    fn redraw_chat(&self, id: &str) {
        let w = self.window.unwrap();
        if w.get_page() == 4 && w.get_active_id().as_str() == id {
            if let Some(session) = self.sessions.borrow().get(id) {
                self.display_chat(id, session);
            }
        }
    }

    fn select_chat_model(&self, index: i32) -> Result<(), String> {
        let id = self.window.unwrap().get_active_id();
        if self.chat.live.borrow().contains_key(id.as_str()) {
            return Err("请等待当前回复完成".into());
        }
        let (choice, _) = self
            .choices()
            .into_iter()
            .nth(index as usize)
            .ok_or("模型不存在")?;
        let mut session = self
            .sessions
            .borrow()
            .get(id.as_str())
            .cloned()
            .ok_or("会话不存在")?;
        if session.chat_model.as_ref() != Some(&choice) {
            session.thinking_effort = None;
        }
        session.chat_model = Some(choice);
        self.commit_chat(&id, session)?;
        self.chat.errors.borrow_mut().remove(id.as_str());
        self.redraw_chat(&id);
        Ok(())
    }

    fn submit_chat(
        &self,
        text: &str,
        retry: bool,
        regenerate: bool,
        continue_reply: bool,
    ) -> Result<(), String> {
        let w = self.window.unwrap();
        let id = w.get_active_id().to_string();
        if self.chat.live.borrow().contains_key(&id) {
            return Err("请等待当前回复完成".into());
        }
        let (choice, label) = self
            .choices()
            .into_iter()
            .nth(w.get_chat_index() as usize)
            .ok_or("请先选择模型，或在设置中添加模型")?;
        let (prefs, key) = self
            .data
            .borrow()
            .model_profiles
            .iter()
            .find(|p| p.id == choice.profile)
            .map(|p| (p.settings.clone(), p.api_key.clone()))
            .ok_or("模型配置已删除")?;
        let mut session = self
            .sessions
            .borrow()
            .get(&id)
            .cloned()
            .ok_or("会话不存在")?;
        let pending = session
            .messages
            .last()
            .is_some_and(|m| m.role == Role::User);
        if continue_reply && !session.reply_stopped {
            return Err("没有可继续的中断回复".into());
        }
        if regenerate {
            if !session
                .messages
                .last()
                .is_some_and(|m| m.role == Role::Assistant)
            {
                return Err("没有可重新生成的回复".into());
            }
        } else if retry || (continue_reply && pending) {
            if !pending {
                return Err("没有待回复的消息".into());
            }
        } else if continue_reply {
            if !session.reply_stopped
                || !session
                    .messages
                    .last()
                    .is_some_and(|m| m.role == Role::Assistant)
            {
                return Err("没有可继续的中断回复".into());
            }
        } else {
            let content = text.trim();
            if content.is_empty() {
                return Err("请输入消息".into());
            }
            if pending {
                session.messages.pop();
            }
            session.messages.push(Message {
                role: Role::User,
                content: content.into(),
                model: String::new(),
                reported: None,
                thought: String::new(),
                usage: None,
            });
        }
        // Keep the original reply on disk until a replacement succeeds.
        let mut history =
            session.messages[..session.messages.len() - usize::from(regenerate)].to_vec();
        let previous = if continue_reply && !pending {
            history.last().cloned()
        } else {
            None
        };
        if previous.as_ref().is_some_and(|m| !m.content.is_empty()) {
            history.push(Message::input(
                "请从你上一条回复被中断的位置继续。不要重复已经写出的内容，也不要提及中断或继续生成。".into(),
            ));
        } else if previous.is_some() {
            // A reasoning-only turn has no assistant text to send to the provider.
            history.pop();
        }
        if !session.cards.is_empty() && !crate::chat_api::supports_cards(prefs.provider) {
            return Err("此会话已选择卡片，请切换到 OpenAI 或 DeepSeek 协议".into());
        }
        let system = self
            .portable
            .session_prompt(&id, &session.cards)
            .map_err(|e| e.to_string())?;
        self.chat
            .prompt_size
            .replace(Some((id.clone(), system.len())));
        let settings = self.data.borrow().compression.clone();
        let mut plan = crate::compression::Plan::for_request(
            &history,
            &session.document.text,
            &system,
            &prefs,
            settings.percent,
            session.summary.as_ref(),
            previous.as_ref().is_some_and(|m| !m.content.is_empty()),
        )?;
        let compress = plan.needed();
        if compress && settings.prompt.trim().is_empty() {
            return Err(
                "已达到压缩阈值。请在系统设置 → 上下文压缩中填写并保存压缩系统提示词".into(),
            );
        }
        let model = choice.model.clone();
        let effort = session.thinking_effort.clone();
        let ready = if compress {
            None
        } else {
            Some(plan.prepare(
                &history,
                &session.document.text,
                &system,
                &prefs,
                &model,
                effort.as_deref(),
            )?)
        };
        let input = ready.as_ref().map_or_else(
            || prefs.context as usize * settings.percent as usize / 100,
            |r| r.1,
        );
        let source = if compress {
            history.clone()
        } else {
            Vec::new()
        };
        let transcript = if compress {
            session.document.text.clone()
        } else {
            String::new()
        };
        session.chat_model = Some(choice);
        if !retry && !continue_reply && !regenerate {
            session.reply_stopped = false;
        }
        session.updated = now();
        self.commit_chat(&id, session)?;
        let cancel = Arc::new(crate::transport::Cancellation::default());
        let replace_last = regenerate || previous.is_some();
        let (text, thought, report) = previous
            .map(|m| (m.content, m.thought, m.reported))
            .unwrap_or_default();
        let prefix = (text.len(), thought.len());
        self.chat.live.borrow_mut().insert(
            id.clone(),
            Live {
                cancel: cancel.clone(),
                model_label: label.clone(),
                report,
                text,
                thought,
                label: if compress {
                    "正在压缩早期对话…".into()
                } else {
                    String::new()
                },
                input,
                regenerate: replace_last,
                prefix,
            },
        );
        self.chat.errors.borrow_mut().remove(&id);
        self.redraw_chat(&id);
        let weak = w.as_weak();
        std::thread::spawn(move || {
            let mut last = None;
            let (mut text, mut thought) = (String::new(), String::new());
            let result = (|| {
                let request = if let Some((request, _)) = ready {
                    request
                } else {
                    plan.compress(
                        &source,
                        &transcript,
                        &prefs,
                        &settings,
                        &model,
                        &key,
                        &cancel,
                    )?;
                    let (request, input) = plan.prepare(
                        &source,
                        &transcript,
                        &system,
                        &prefs,
                        &model,
                        effort.as_deref(),
                    )?;
                    let summary = plan.memory;
                    let target = id.clone();
                    let cancel = cancel.clone();
                    let _ = weak.upgrade_in_event_loop(move |w| {
                        if cancel.stopped() {
                            return;
                        }
                        w.invoke_context_ready(
                            target.into(),
                            summary.covered as i32,
                            summary.imported,
                            summary.text.into(),
                            input.min(i32::MAX as usize) as i32,
                        )
                    });
                    request
                };
                request.run(&key, &cancel, |t, r, report| {
                    text.push_str(t);
                    thought.push_str(r);
                    if last.is_some_and(|at: std::time::Instant| at.elapsed().as_millis() < 32) {
                        return;
                    }
                    last = Some(std::time::Instant::now());
                    let (part, note, target) = (
                        std::mem::take(&mut text),
                        std::mem::take(&mut thought),
                        id.clone(),
                    );
                    let info = crate::ResponseInfo {
                        model: report.model.as_str().into(),
                        effort: report.effort.as_str().into(),
                        reasoned: report.reasoned,
                    };
                    let cancel = cancel.clone();
                    let _ = weak.upgrade_in_event_loop(move |w| {
                        if !cancel.stopped() {
                            w.invoke_chat_delta(target.into(), part.into(), note.into(), info)
                        }
                    });
                })
            })();
            let _ = weak.upgrade_in_event_loop(move |w| {
                if cancel.stopped() {
                    return;
                }
                let (reply, err) = match result {
                    Ok(reply) => (reply, String::new()),
                    Err(err) => (Default::default(), err),
                };
                let report = crate::ResponseInfo {
                    model: reply.report.model.into(),
                    effort: reply.report.effort.into(),
                    reasoned: reply.report.reasoned,
                };
                w.invoke_chat_finished(
                    id.into(),
                    label.into(),
                    reply.text.into(),
                    reply.thought.into(),
                    reply.total.map_or(-1, |n| n.min(i32::MAX as u32) as i32),
                    err.into(),
                    report,
                );
            });
        });
        Ok(())
    }

    fn stop_chat(&self) {
        let id = self.window.unwrap().get_active_id();
        let Some(live) = self.chat.live.borrow_mut().remove(id.as_str()) else {
            return;
        };
        live.cancel.stop();
        if let Err(e) = self.save_interrupted(&id, live) {
            self.chat.errors.borrow_mut().insert(id.to_string(), e);
        }
        self.redraw_chat(&id);
    }

    fn save_interrupted(&self, id: &str, live: Live) -> Result<(), String> {
        let mut session = self
            .sessions
            .borrow()
            .get(id)
            .cloned()
            .ok_or("会话不存在")?;
        session.reply_stopped = true;
        if live.generated_bytes() > 0 {
            if live.regenerate {
                session.messages.pop();
            }
            session.messages.push(Message {
                role: Role::Assistant,
                content: live.text,
                thought: live.thought,
                model: live.model_label,
                reported: live.report,
                usage: None,
            });
        }
        session.updated = now();
        self.commit_chat(id, session)
    }

    fn finish_chat(
        &self,
        id: &str,
        label: &str,
        reply: &str,
        thought: &str,
        total: i32,
        err: &str,
        report: crate::ResponseInfo,
    ) {
        let Some(live) = self.chat.live.borrow_mut().remove(id) else {
            return;
        };
        let Some(mut session) = self.sessions.borrow().get(id).cloned() else {
            return;
        };
        let result = if err.is_empty() {
            session.reply_stopped = false;
            if live.regenerate {
                session.messages.pop();
            }
            let usage = session
                .chat_model
                .clone()
                .filter(|_| total >= 0)
                .map(|choice| crate::chat_api::Usage {
                    choice,
                    total: total as u32,
                });
            let reported = Some(crate::chat_api::stream::Report {
                model: report.model.to_string(),
                effort: report.effort.to_string(),
                reasoned: report.reasoned,
            });
            // The final event carries the full new suffix, including throttled deltas.
            let mut text = live.text;
            text.truncate(live.prefix.0);
            text.push_str(reply);
            let mut notes = live.thought;
            notes.truncate(live.prefix.1);
            notes.push_str(thought);
            session.messages.push(Message {
                role: Role::Assistant,
                content: text,
                model: label.into(),
                reported,
                thought: notes,
                usage,
            });
            session.updated = now();
            self.commit_chat(id, session)
        } else if live.generated_bytes() > 0 {
            self.save_interrupted(id, live)
                .and_then(|_| Err(err.into()))
        } else {
            Err(err.into())
        };
        if let Err(e) = result {
            self.chat.errors.borrow_mut().insert(id.to_owned(), e);
        }
        self.redraw_chat(id);
    }
}

pub fn connect(w: &MainWindow, app: &Rc<App>) {
    let a = app.clone();
    w.on_quick_chat(move || {
        a.create(
            crate::Document {
                title: "新对话".into(),
                text: String::new(),
            },
            Default::default(),
        )
    });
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
        if a.chat.live.borrow().contains_key(id.as_str()) {
            return;
        }
        let Some((choice, _)) = a.choices().into_iter().nth(w.get_chat_index() as usize) else {
            return;
        };
        let Some(levels) = a.thinking_options(&choice) else {
            return;
        };
        let Some(&key) = levels.levels.get(index as usize) else {
            return;
        };
        let Some(mut session) = a.sessions.borrow().get(id.as_str()).cloned() else {
            return;
        };
        session.chat_model = Some(choice);
        session.thinking_effort = (key != "default").then(|| key.to_owned());
        if let Err(e) = a.commit_chat(&id, session) {
            a.notice(e);
        }
        a.redraw_chat(&id);
    });
    let a = app.clone();
    w.on_send_chat(
        move |text, retry| match a.submit_chat(&text, retry, false, false) {
            Ok(()) => true,
            Err(e) => {
                a.window.unwrap().set_chat_error(e.into());
                false
            }
        },
    );
    let a = app.clone();
    w.on_stop_chat(move || a.stop_chat());
    let a = app.clone();
    w.on_regenerate_chat(move || {
        if let Err(e) = a.submit_chat("", false, true, false) {
            a.window.unwrap().set_chat_error(e.into());
        }
    });
    let a = app.clone();
    w.on_continue_chat(move || {
        if let Err(e) = a.submit_chat("", false, false, true) {
            a.window.unwrap().set_chat_error(e.into());
        }
    });
    let a = app.clone();
    w.on_context_ready(move |id, covered, imported, text, input| {
        let Some(mut session) = a.sessions.borrow().get(id.as_str()).cloned() else {
            return;
        };
        session.summary = Some(crate::compression::Checkpoint {
            covered: covered as usize,
            imported,
            text: text.to_string(),
        });
        if let Err(e) = a.commit_chat(&id, session) {
            a.notice(e);
        }
        if let Some(l) = a.chat.live.borrow_mut().get_mut(id.as_str()) {
            l.input = input as usize;
            l.label = "已压缩，正在回复…".into();
        }
        a.redraw_chat(&id);
    });
    let a = app.clone();
    w.on_chat_finished(move |id, label, reply, thought, total, err, report| {
        a.finish_chat(&id, &label, &reply, &thought, total, &err, report)
    });
    let a = app.clone();
    w.on_chat_delta(move |id, text, thought, info| {
        let mut streams = a.chat.live.borrow_mut();
        let Some(l) = streams.get_mut(id.as_str()) else {
            return;
        };
        l.text.push_str(&text);
        l.thought.push_str(&thought);
        let report = crate::chat_api::stream::Report {
            model: info.model.to_string(),
            effort: info.effort.to_string(),
            reasoned: info.reasoned,
        };
        l.label = report.footer();
        l.report = Some(report);
        let w = a.window.unwrap();
        if w.get_page() == 4 && w.get_active_id() == id {
            w.set_live_label(l.label.as_str().into());
            if !text.is_empty() {
                w.set_live_text(l.text.as_str().into());
            }
            if !thought.is_empty() {
                w.set_live_thought(l.thought.as_str().into());
            }
            w.set_context_used((l.input + l.generated_bytes()) as f32);
        }
    });
    let a = app.clone();
    w.on_measure_draft(move |draft| {
        let w = a.window.unwrap();
        let id = w.get_active_id();
        let sessions = a.sessions.borrow();
        if let Some(s) = sessions.get(id.as_str()) {
            let choices = a.choices();
            a.show_meter(
                &w,
                s,
                choices.get(w.get_chat_index() as usize).map(|(c, _)| c),
                &draft,
            );
        }
    });
}

#[cfg(all(test, windows))]
mod tests;

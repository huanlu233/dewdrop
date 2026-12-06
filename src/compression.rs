use crate::{
    chat_api::{Message, PREFIX, Request, Role},
    store::{CompressionSettings, ModelPreferences},
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Checkpoint {
    pub covered: usize, // Number of original messages, always at a turn boundary.
    pub imported: bool,
    pub text: String,
}

const MEMORY: &str = "早期对话摘要（历史记录）：\n";
fn prefix_size(prefix: &str, body: &str) -> usize {
    if body.is_empty() {
        0
    } else {
        prefix.len() + body.len() + 2
    }
}
impl Checkpoint {
    pub fn valid_for(&self, len: usize) -> bool {
        self.covered <= len && self.covered % 2 == 0 && !self.text.trim().is_empty()
    }
    pub fn prefix_len(&self) -> usize {
        prefix_size(MEMORY, &self.text)
    }
}

pub struct Plan {
    pub memory: Checkpoint,
    end: usize,
    import: bool,
}

impl Plan {
    #[cfg(test)]
    pub fn new(
        history: &[Message],
        transcript: &str,
        system: &str,
        prefs: &ModelPreferences,
        percent: u8,
        saved: Option<&Checkpoint>,
    ) -> Result<Self, String> {
        Self::for_request(history, transcript, system, prefs, percent, saved, false)
    }

    pub fn for_request(
        history: &[Message],
        transcript: &str,
        system: &str,
        prefs: &ModelPreferences,
        percent: u8,
        saved: Option<&Checkpoint>,
        continuing: bool,
    ) -> Result<Self, String> {
        let (question, old) = history
            .split_last()
            .filter(|(m, _)| m.role == Role::User)
            .ok_or("没有待回复的消息")?;
        // The interrupted turn must stay verbatim: its final characters are the continuation point.
        let (old, protected) = old.split_at(if continuing {
            old.len().checked_sub(2).ok_or("找不到中断的对话轮次")?
        } else {
            old.len()
        });
        let memory = saved
            .filter(|m| m.valid_for(old.len()))
            .cloned()
            .unwrap_or_default();
        let fixed = 16
            + question.content.len()
            + protected.iter().map(|m| 8 + m.content.len()).sum::<usize>()
            + if system.is_empty() {
                0
            } else {
                8 + system.len()
            };
        let budget = prefs.context.saturating_sub(prefs.max_tokens) as usize;
        if fixed > budget {
            return Err("卡片和当前消息超过输入预算，请缩短消息、扩大窗口或减少回复预留".into());
        }
        let limit =
            budget.min((prefs.context as u64 * percent.clamp(50, 95) as u64 / 100) as usize);
        let mut size = fixed + memory.prefix_len();
        let has_import = !memory.imported && !transcript.trim().is_empty();
        let import_size = if has_import {
            prefix_size(PREFIX, transcript)
        } else {
            0
        };
        size += import_size;
        let old_cost = |pair: &[Message]| pair.iter().map(|m| 8 + m.content.len()).sum::<usize>();
        size += old_cost(&old[memory.covered..]);
        let mut end = memory.covered;
        let import = size >= limit && has_import;
        if size >= limit {
            if import {
                size -= import_size;
            }
            // Leave headroom for the new summary and later turns.
            let target = limit * 2 / 3;
            while size > target && end < old.len() {
                let pair = old
                    .get(end..end + 2)
                    .filter(|p| p[0].role == Role::User && p[1].role == Role::Assistant)
                    .ok_or("历史记录不是完整问答，无法安全压缩")?;
                size -= old_cost(pair);
                end += 2;
            }
        }
        Ok(Self {
            memory,
            end,
            import,
        })
    }

    pub fn needed(&self) -> bool {
        self.import || self.end > self.memory.covered
    }

    // One contiguous source, split only for the summarizer's own window. No selected text is dropped.
    pub fn compress(
        &mut self,
        history: &[Message],
        transcript: &str,
        prefs: &ModelPreferences,
        settings: &CompressionSettings,
        model: &str,
        key: &str,
        cancel: &crate::transport::Cancellation,
    ) -> Result<(), String> {
        if !self.needed() {
            return Ok(());
        }
        let mut source = String::new();
        if self.import {
            source.push_str(PREFIX);
            source.push_str(transcript);
        }
        for m in &history[self.memory.covered..self.end] {
            source.push_str(if m.role == Role::User {
                "\n玩家：\n"
            } else {
                "\n角色：\n"
            });
            source.push_str(&m.content);
        }
        let prompt = settings.prompt.trim();
        if prompt.is_empty() {
            return Err("请先在系统设置 → 上下文压缩中填写并保存压缩系统提示词".into());
        }
        let mut summarizer = prefs.clone();
        summarizer.max_tokens = prefs.max_tokens.min(4096).min((prefs.context / 8).max(1));
        let input_budget = summarizer.context.saturating_sub(summarizer.max_tokens) as usize;
        let mut summary = self.memory.text.clone();
        let mut remaining = source.as_str();
        while !remaining.is_empty() {
            let prefix = format!("已有摘要：\n{summary}\n\n待整理的历史原文：\n");
            let space = input_budget.saturating_sub(24 + prompt.len() + prefix.len());
            let mut n = space.min(remaining.len());
            while n > 0 && !remaining.is_char_boundary(n) {
                n -= 1;
            }
            if n == 0 {
                return Err("压缩请求空间不足，请缩短压缩提示词或扩大窗口".into());
            }
            let message = Message::input(format!("{prefix}{}", &remaining[..n]));
            let response = Request::build(&summarizer, model, &[message], "", prompt, None)?
                .run(key, cancel, |_, _, _| {})
                .map_err(|e| format!("上下文压缩失败：{e}"))?;
            summary = response.text.trim().to_owned();
            remaining = &remaining[n..];
        }
        if summary.is_empty()
            || prefix_size(MEMORY, &summary) >= self.memory.prefix_len() + source.len()
        {
            return Err("模型未生成更短的摘要，请调整压缩提示词后重试".into());
        }
        self.memory = Checkpoint {
            covered: self.end,
            imported: self.import || self.memory.imported,
            text: summary,
        };
        Ok(())
    }

    // Summary is history data at user level. Never promote generated text into card/system instructions.
    pub fn prepare(
        &self,
        history: &[Message],
        transcript: &str,
        system: &str,
        prefs: &ModelPreferences,
        model: &str,
        effort: Option<&str>,
    ) -> Result<(Request, usize), String> {
        let tail = &history[self.memory.covered..];
        let mut rows: Vec<_> = tail
            .iter()
            .map(|m| {
                let mut row = Message::input(m.content.clone());
                row.role = m.role;
                row
            })
            .collect();
        if !self.memory.text.is_empty() {
            rows[0].content = format!("{MEMORY}{}\n\n{}", self.memory.text, rows[0].content);
        }
        let imported = if self.memory.imported { "" } else { transcript };
        let size = 8
            + rows.iter().map(|m| 8 + m.content.len()).sum::<usize>()
            + if system.is_empty() {
                0
            } else {
                system.len() + 8
            }
            + if imported.trim().is_empty() {
                0
            } else {
                prefix_size(PREFIX, imported)
            };
        if size > prefs.context.saturating_sub(prefs.max_tokens) as usize {
            return Err(
                "摘要、卡片和近期消息仍超出预算，请缩短消息或摘要，或扩大窗口；原始记录已保留"
                    .into(),
            );
        }
        Ok((
            Request::build(prefs, model, &rows, imported, system, effort)?,
            size,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::ModelPreferences;

    fn msg(role: Role, content: &str) -> Message {
        let mut m = Message::input(content.into());
        m.role = role;
        m
    }

    #[test]
    fn threshold_plans_whole_turn_compression_and_keeps_current_question() {
        let long = "x".repeat(500);
        let history = [
            msg(Role::User, &long),
            msg(Role::Assistant, &long),
            msg(Role::User, &long),
            msg(Role::Assistant, &long),
            msg(Role::User, "current"),
        ];
        let prefs = ModelPreferences {
            context: 3000,
            max_tokens: 100,
            ..Default::default()
        };
        let calm = Plan::new(&history, "", "short cards", &prefs, 80, None).unwrap();
        assert!(!calm.needed());
        let busy = Plan::new(&history, "", "short cards", &prefs, 50, None).unwrap();
        assert!(busy.needed());
        assert_eq!(busy.end, 4);
        assert!(busy.memory.text.is_empty());
    }

    #[test]
    fn checkpoint_requires_even_complete_turn_boundary() {
        let summary = Checkpoint {
            covered: 2,
            imported: false,
            text: "saved".into(),
        };
        assert!(summary.valid_for(3));
        assert!(!summary.valid_for(1));
        let partial = Checkpoint {
            covered: 1,
            ..summary.clone()
        };
        assert!(!partial.valid_for(3));
        assert_eq!(summary.prefix_len(), MEMORY.len() + "saved".len() + 2);
    }

    #[test]
    fn compression_request_uses_saved_prompt_and_commits_a_checkpoint_without_mutating_history() {
        use std::{
            io::{BufRead, BufReader, Read, Write},
            net::TcpListener,
        };
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(&stream);
                let headers: Vec<_> = reader
                    .by_ref()
                    .lines()
                    .map(Result::unwrap)
                    .take_while(|s| !s.is_empty())
                    .collect();
                let len = headers
                    .iter()
                    .find_map(|h| {
                        h.to_lowercase()
                            .strip_prefix("content-length: ")
                            .and_then(|n| n.parse::<usize>().ok())
                    })
                    .unwrap();
                let mut bytes = vec![0; len];
                reader.read_exact(&mut bytes).unwrap();
                let body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
                assert_eq!(body["messages"][0]["role"], "system");
                assert_eq!(body["messages"][0]["content"], "compress exactly");
                assert!(
                    body["messages"][1]["content"]
                        .as_str()
                        .unwrap()
                        .contains("old fact")
                );
                let response = r#"{"choices":[{"message":{"content":"摘要：old fact"}}]}"#;
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{response}",
                    response.len()
                )
                .unwrap();
            }
        });
        let history = [
            msg(Role::User, "old fact"),
            msg(Role::Assistant, "old consequence"),
            msg(Role::User, &"old ".repeat(120)),
            msg(Role::Assistant, &"reply ".repeat(120)),
            msg(Role::User, "current"),
        ];
        let prefs = ModelPreferences {
            provider: 3,
            endpoint,
            context: 1200,
            max_tokens: 200,
            ..Default::default()
        };
        let settings = CompressionSettings {
            percent: 50,
            prompt: "compress exactly".into(),
        };
        let mut plan = Plan::new(&history, "", "CARD", &prefs, settings.percent, None).unwrap();
        assert!(plan.needed());
        plan.compress(
            &history,
            "",
            &prefs,
            &settings,
            "deepseek-chat",
            "test",
            &Default::default(),
        )
        .unwrap();
        server.join().unwrap();
        assert_eq!(plan.memory.covered, 4);
        assert!(plan.memory.text.contains("old fact"));
        assert_eq!(history[0].content, "old fact");
        let (request, _) = plan
            .prepare(&history, "", "CARD", &prefs, "deepseek-chat", None)
            .unwrap();
        let body: serde_json::Value = serde_json::from_str(&request.body).unwrap();
        assert_eq!(body["messages"][0]["role"], "system");
        assert_eq!(body["messages"][0]["content"], "CARD");
        assert!(
            body["messages"][1]["content"]
                .as_str()
                .unwrap()
                .contains("摘要：old fact")
        );
        assert!(
            body["messages"].as_array().unwrap().last().unwrap()["content"]
                .as_str()
                .unwrap()
                .ends_with("current")
        );
    }

    #[test]
    fn prepared_context_keeps_summary_and_full_recent_turns_separate_from_card_prompt() {
        let history = [
            msg(Role::User, "old"),
            msg(Role::Assistant, "old reply"),
            msg(Role::User, "recent"),
            msg(Role::Assistant, "recent reply"),
            msg(Role::User, "now"),
        ];
        let prefs = ModelPreferences {
            endpoint: "http://localhost/v1".into(),
            provider: 3,
            context: 2000,
            max_tokens: 100,
            ..Default::default()
        };
        let summary = Checkpoint {
            covered: 2,
            imported: true,
            text: "old plot".into(),
        };
        let plan = Plan::new(
            &history,
            "imported transcript",
            "CARD",
            &prefs,
            95,
            Some(&summary),
        )
        .unwrap();
        let (request, _) = plan
            .prepare(
                &history,
                "imported transcript",
                "CARD",
                &prefs,
                "deepseek-chat",
                None,
            )
            .unwrap();
        let body: serde_json::Value = serde_json::from_str(&request.body).unwrap();
        let messages = body["messages"].as_array().unwrap();
        assert_eq!(messages[0]["role"], "system");
        assert_eq!(messages[0]["content"], "CARD");
        assert!(
            messages[1]["content"]
                .as_str()
                .unwrap()
                .contains("old plot")
        );
        assert_eq!(messages[2]["content"], "recent reply");
        assert_eq!(messages[3]["content"], "now");
        assert!(!body.to_string().contains("imported transcript"));
    }
}

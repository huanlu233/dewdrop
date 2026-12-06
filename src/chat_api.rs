use crate::{settings, store::ModelPreferences, transport};
use serde::{Deserialize, Serialize};
use serde_json::json;
use url::Url;
pub mod stream;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    User,
    Assistant,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Message {
    pub role: Role,
    pub content: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub model: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reported: Option<stream::Report>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub thought: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<Usage>,
}

impl Message {
    pub fn input(content: String) -> Self {
        Self {
            role: Role::User,
            content,
            model: String::new(),
            reported: None,
            thought: String::new(),
            usage: None,
        }
    }
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
pub struct Choice {
    pub profile: u64,
    pub model: String,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Usage {
    pub choice: Choice,
    pub total: u32,
}

pub(crate) const PREFIX: &str = "导入的对话记录：\n";
fn window(
    history: &[Message],
    question: &str,
    transcript: &str,
    system_len: usize,
    prefs: &ModelPreferences,
) -> (usize, usize, bool) {
    let budget = prefs.context.saturating_sub(prefs.max_tokens) as usize;
    let mut used = 16usize.saturating_add(question.len());
    if system_len > 0 {
        used = used.saturating_add(8).saturating_add(system_len);
    }
    let mut start = history.len();
    while start >= 2
        && history[start - 1].role == Role::Assistant
        && history[start - 2].role == Role::User
    {
        let next = used
            .saturating_add(16)
            .saturating_add(history[start - 1].content.len())
            .saturating_add(history[start - 2].content.len());
        if next > budget {
            break;
        }
        used = next;
        start -= 2;
    }
    let with_import = used
        .saturating_add(PREFIX.len() + 2)
        .saturating_add(transcript.len());
    let include = start == 0 && !transcript.trim().is_empty() && with_import <= budget;
    (start, if include { with_import } else { used }, include)
}

pub fn meter(
    history: &[Message],
    draft: &str,
    transcript: &str,
    system_len: usize,
    prefs: &ModelPreferences,
    choice: &Choice,
) -> (usize, bool) {
    let draft = draft.trim();
    if let Some((last, before)) = history.split_last() {
        if last.role == Role::User {
            return (
                window(
                    before,
                    if draft.is_empty() {
                        &last.content
                    } else {
                        draft
                    },
                    transcript,
                    system_len,
                    prefs,
                )
                .1,
                true,
            );
        }
        if draft.is_empty() {
            if let Some(u) = last.usage.as_ref().filter(|u| &u.choice == choice) {
                return (u.total as usize, false);
            }
            if last.usage.is_none() {
                if let Some((question, earlier)) =
                    before.split_last().filter(|(q, _)| q.role == Role::User)
                {
                    let input = window(earlier, &question.content, transcript, system_len, prefs).1;
                    return (
                        input
                            .saturating_add(last.content.len())
                            .saturating_add(last.thought.len()),
                        true,
                    );
                }
            }
        }
    } else if draft.is_empty() && transcript.is_empty() && system_len == 0 {
        return (0, true);
    }
    (
        window(history, draft, transcript, system_len, prefs).1,
        true,
    )
}

// Keep a contiguous suffix of complete turns plus the current question.
// UTF-8 byte length is a conservative local estimate for text, not a vendor tokenizer.
fn context(
    history: &[Message],
    prefs: &ModelPreferences,
    transcript: &str,
    system: &str,
) -> Result<Vec<Message>, String> {
    let (question, earlier) = history.split_last().ok_or("请先输入消息")?;
    if question.role != Role::User {
        return Err("没有待回复的消息".into());
    }
    let (start, used, include_transcript) =
        window(earlier, &question.content, transcript, system.len(), prefs);
    if used > prefs.context.saturating_sub(prefs.max_tokens) as usize {
        return Err(
            "当前消息和会话设定超过上下文预算，请缩短消息、扩大上下文或调低回复长度".into(),
        );
    }
    let mut messages = history[start..].to_vec();
    if include_transcript {
        messages[0].content = format!("{PREFIX}{transcript}\n\n{}", messages[0].content);
    }
    Ok(messages)
}

pub fn supports_cards(provider: i32) -> bool {
    matches!(provider, 0 | 3)
}

pub struct Request {
    url: Url,
    provider: i32,
    pub(crate) body: String,
    responses: bool,
}

impl Request {
    pub fn build(
        prefs: &ModelPreferences,
        model: &str,
        history: &[Message],
        transcript: &str,
        system: &str,
        effort: Option<&str>,
    ) -> Result<Self, String> {
        let messages = context(history, prefs, transcript, system)?;
        let mut url = settings::endpoint(&prefs.endpoint)?;
        let path = url.path().trim_end_matches('/');
        let responses = prefs.provider == 0 && path.ends_with("/responses");
        let base = if path.is_empty() {
            match prefs.provider {
                2 => "/v1beta",
                3 => "",
                _ => "/v1",
            }
        } else {
            ["/chat/completions", "/responses", "/messages", "/models"]
                .iter()
                .find_map(|suffix| path.strip_suffix(suffix))
                .unwrap_or(path)
        }
        .to_owned();
        url.set_path(&base);
        let rows = || {
            messages
                .iter()
                .map(|m| json!({"role":m.role,"content":m.content}))
                .collect::<Vec<_>>()
        };
        let official = prefs.provider == 0 && url.host_str() == Some("api.openai.com");
        let mut segments = url.path_segments_mut().map_err(|_| "无效的模型地址")?;
        segments.pop_if_empty();
        let mut body = match prefs.provider {
            0 | 3 => {
                let reasoning = prefs.provider == 0
                    && (model.starts_with("gpt-5")
                        || model.starts_with("gpt-6")
                        || ["o1", "o3", "o4"].iter().any(|prefix| {
                            model == *prefix
                                || model
                                    .strip_prefix(prefix)
                                    .is_some_and(|s| s.starts_with('-'))
                        }));
                let mut body = if responses {
                    segments.push("responses");
                    let mut body = json!({"model":model,"input":rows(),"max_output_tokens":prefs.max_tokens,"store":false});
                    if !system.is_empty() {
                        body["instructions"] = system.into();
                    }
                    body
                } else {
                    segments.extend(["chat", "completions"]);
                    let mut chat = rows();
                    if !system.is_empty() {
                        let role = if reasoning { "developer" } else { "system" };
                        chat.insert(0, json!({"role":role,"content":system}));
                    }
                    let mut body = json!({"model":model,"messages":chat});
                    body[if reasoning || official {
                        "max_completion_tokens"
                    } else {
                        "max_tokens"
                    }] = prefs.max_tokens.into();
                    body
                };
                if !reasoning {
                    body["temperature"] = prefs.temperature.into();
                    body["top_p"] = prefs.top_p.into();
                }
                body
            }
            1 => {
                segments.push("messages");
                let mut body =
                    json!({"model":model,"messages":rows(),"max_tokens":prefs.max_tokens});
                if !system.is_empty() {
                    body["system"] = system.into();
                }
                body
            }
            2 => {
                let name = model.strip_prefix("models/").unwrap_or(model);
                if name.is_empty() || name.contains('/') {
                    return Err("Gemini 模型标识无效".into());
                }
                segments
                    .push("models")
                    .push(&format!("{name}:streamGenerateContent"));
                let contents = messages.iter().map(|m| json!({
                    "role":if m.role == Role::User {"user"} else {"model"}, "parts":[{"text":m.content}]
                })).collect::<Vec<_>>();
                let mut body = json!({"contents":contents,"generationConfig":{"maxOutputTokens":prefs.max_tokens,
                    "temperature":prefs.temperature,"topP":prefs.top_p}});
                if !system.is_empty() {
                    body["systemInstruction"] = json!({"parts":[{"text":system}]});
                }
                body
            }
            _ => return Err("不支持的模型协议".into()),
        };
        drop(segments);
        crate::thinking::Thinking::for_model(prefs.provider, model, prefs.max_tokens).apply(
            effort.unwrap_or("default"),
            responses,
            prefs.max_tokens,
            &mut body,
        );
        if prefs.provider == 2 {
            url.query_pairs_mut().append_pair("alt", "sse");
            if crate::thinking::Thinking::for_model(2, model, prefs.max_tokens)
                .levels
                .len()
                > 1
            {
                body["generationConfig"]["thinkingConfig"]["includeThoughts"] = true.into();
            }
        } else {
            body["stream"] = true.into();
        }
        if responses
            && (model.starts_with("gpt-5")
                || model.starts_with("gpt-6")
                || ["o1", "o3", "o4"].iter().any(|p| model.starts_with(p)))
        {
            body["reasoning"]["summary"] = "auto".into();
        }
        if !responses && (official || prefs.provider == 3) {
            body["stream_options"] = json!({"include_usage":true});
        }
        Ok(Self {
            url,
            provider: prefs.provider,
            body: body.to_string(),
            responses,
        })
    }

    pub fn run(
        self,
        key: &str,
        cancel: &transport::Cancellation,
        mut emit: impl FnMut(&str, &str, &stream::Report),
    ) -> Result<stream::Answer, String> {
        transport::stream(&self.url, self.provider, key, &self.body, cancel, |input| {
            stream::decode(input, self.provider, self.responses, &mut emit)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
        time::Duration,
    };

    fn msg(role: Role, content: &str) -> Message {
        Message {
            role,
            content: content.into(),
            model: String::new(),
            reported: None,
            thought: String::new(),
            usage: None,
        }
    }

    #[test]
    fn changing_window_drops_whole_turns_without_changing_history() {
        let history = [
            msg(Role::User, "旧问题"),
            msg(Role::Assistant, "旧回答"),
            msg(Role::User, "new"),
            msg(Role::Assistant, "yes"),
            msg(Role::User, "为什么？"),
        ];
        let mut prefs = ModelPreferences {
            context: 74,
            max_tokens: 20,
            ..Default::default()
        };
        let retained = context(&history, &prefs, "", "").unwrap();
        assert_eq!(retained.len(), 3);
        assert_eq!(retained[0].content, "new");
        prefs.context = 200;
        assert_eq!(context(&history, &prefs, "", "").unwrap().len(), 5);
        prefs.max_tokens = 199;
        assert!(context(&history, &prefs, "", "").is_err());
    }

    #[test]
    fn system_prompt_survives_history_trimming_and_uses_protocol_instruction_field() {
        let history = [
            msg(Role::User, "previous"),
            msg(Role::Assistant, "reply"),
            msg(Role::User, "now"),
        ];
        let system = "世界与角色";
        for (provider, path, model, role) in [
            (0, "chat/completions", "gpt-4o", "system"),
            (0, "chat/completions", "o3", "developer"),
            (0, "responses", "gpt-5", ""),
            (3, "chat/completions", "deepseek-chat", "system"),
        ] {
            let mut prefs = ModelPreferences {
                provider,
                endpoint: format!("http://localhost/v1/{path}"),
                context: 16 + 8 + system.len() as u32 + 3 + 512,
                max_tokens: 512,
                ..Default::default()
            };
            let request = Request::build(&prefs, model, &history, "旧记录", system, None).unwrap();
            let body: Value = serde_json::from_str(&request.body).unwrap();
            let question = json!({"role":"user","content":"now"});
            if path == "responses" {
                assert_eq!(body["instructions"], system);
                assert_eq!(body["input"], json!([question]));
            } else {
                assert_eq!(
                    body["messages"],
                    json!([{"role":role,"content":system},question])
                );
            }
            prefs.context -= 1;
            assert!(Request::build(&prefs, model, &history, "", system, None).is_err());
        }
    }

    // Exercise curl, UTF-8/quoting, provider routing, authentication and reply parsing on loopback.
    #[test]
    fn sends_conversation_to_selected_protocol_and_reads_reply() {
        let question = "引号\" 反斜杠\\\n换行";
        for (provider, suffix, path, header, reply) in [
            (
                0,
                "/v1",
                "/v1/chat/completions",
                "authorization: bearer test",
                r#"{"choices":[{"message":{"content":"回答"}}]}"#,
            ),
            (
                0,
                "/v1/responses",
                "/v1/responses",
                "authorization: bearer test",
                r#"{"output":[{"type":"message","content":[{"type":"output_text","text":"回答"}]}]}"#,
            ),
            (
                1,
                "/proxy/v1/messages",
                "/proxy/v1/messages",
                "x-api-key: test",
                r#"{"content":[{"type":"thinking","thinking":"ignore"},{"type":"text","text":"回答"}]}"#,
            ),
            (
                2,
                "",
                "/v1beta/models/test-model:streamGenerateContent?alt=sse",
                "x-goog-api-key: test",
                r#"{"candidates":[{"content":{"parts":[{"thought":true,"text":"ignore"},{"text":"回答"}]}}]}"#,
            ),
            (
                3,
                "",
                "/chat/completions",
                "authorization: bearer test",
                r#"{"choices":[{"message":{"content":"回答"}}]}"#,
            ),
        ] {
            let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
            let endpoint = format!("http://{}{suffix}", listener.local_addr().unwrap());
            let server = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut reader = BufReader::new(&stream);
                let headers = reader
                    .by_ref()
                    .lines()
                    .map(Result::unwrap)
                    .take_while(|l| !l.is_empty())
                    .collect::<Vec<_>>();
                assert_eq!(headers[0], format!("POST {path} HTTP/1.1"));
                assert!(headers.iter().any(|line| line.eq_ignore_ascii_case(header)));
                let len = headers
                    .iter()
                    .find_map(|h| {
                        h.to_lowercase()
                            .strip_prefix("content-length: ")
                            .and_then(|n| n.parse::<usize>().ok())
                    })
                    .unwrap();
                let mut body = vec![0; len];
                reader.read_exact(&mut body).unwrap();
                let json: Value = serde_json::from_slice(&body).unwrap();
                if provider == 2 {
                    assert_eq!(json["contents"][1]["role"], "model");
                    assert_eq!(json["contents"][2]["parts"][0]["text"], question);
                    assert_eq!(json["generationConfig"]["maxOutputTokens"], 10_240);
                } else {
                    let messages = &json[if path.ends_with("responses") {
                        "input"
                    } else {
                        "messages"
                    }];
                    assert_eq!(messages[0]["content"], "导入的对话记录：\n序章\n\nfirst");
                    assert_eq!(messages[1], json!({"role":"assistant","content":"reply"}));
                    assert_eq!(messages[2], json!({"role":"user","content":question}));
                    assert_eq!(json["model"], "test-model");
                    if provider == 3 {
                        assert_eq!(json["max_tokens"], 10_240);
                        assert!((json["temperature"].as_f64().unwrap() - 0.7).abs() < 1e-6);
                        assert!((json["top_p"].as_f64().unwrap() - 0.9).abs() < 1e-6);
                    }
                }
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}",
                    reply.len()
                )
                .unwrap();
            });
            let prefs = ModelPreferences {
                endpoint,
                provider,
                ..Default::default()
            };
            let history = [
                msg(Role::User, "first"),
                msg(Role::Assistant, "reply"),
                msg(Role::User, question),
            ];
            let response = Request::build(&prefs, "test-model", &history, "序章", "", None)
                .unwrap()
                .run("test", &Default::default(), |_, _, _| {});
            server.join().unwrap();
            assert_eq!(response.unwrap().text, "回答");
        }
    }
}

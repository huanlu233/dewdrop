use serde_json::Value;
use std::io::BufRead;

#[derive(Default)]
pub struct Answer {
    pub text: String,
    pub thought: String,
    pub total: Option<u32>,
    pub report: Report,
}

#[derive(Default, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(default)]
pub struct Report {
    pub model: String,
    pub effort: String,
    pub reasoned: bool,
}

impl Report {
    fn observe(&mut self, v: &Value, provider: i32, responses: bool) {
        let obj = if responses && v["response"].is_object() {
            &v["response"]
        } else if provider == 1 && v["message"].is_object() {
            &v["message"]
        } else {
            v
        };
        let field = |s: &Value| {
            s.as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.len() <= 256 && !s.chars().any(char::is_control))
                .map(str::to_owned)
        };
        if let Some(model) = field(
            &obj[if provider == 2 {
                "modelVersion"
            } else {
                "model"
            }],
        ) {
            self.model = model;
        }
        for ptr in [
            "/reasoning/effort",
            "/reasoning_effort",
            "/output_config/effort",
            "/thinkingConfig/thinkingLevel",
        ] {
            if let Some(effort) = obj.pointer(ptr).and_then(field) {
                self.effort = effort;
                break;
            }
        }
        self.reasoned |= [
            "/usage/completion_tokens_details/reasoning_tokens",
            "/usage/output_tokens_details/reasoning_tokens",
            "/usageMetadata/thoughtsTokenCount",
        ]
        .iter()
        .any(|p| {
            obj.pointer(p)
                .and_then(Value::as_u64)
                .is_some_and(|n| n > 0)
        });
    }
    pub fn reasoning_label(&self) -> String {
        let level = match self.effort.to_ascii_lowercase().as_str() {
            "none" => "关闭",
            "minimal" => "最低",
            "low" => "低",
            "medium" => "中",
            "high" => "高",
            "xhigh" => "极高",
            "max" => "最高",
            _ => &self.effort,
        };
        if !level.is_empty() {
            format!("思考强度：{level}")
        } else if self.reasoned {
            "已思考 · 强度未报告".into()
        } else {
            "思考模式未报告".into()
        }
    }
    pub fn footer(&self) -> String {
        format!(
            "{} · {}",
            if self.model.is_empty() {
                "模型未报告"
            } else {
                &self.model
            },
            self.reasoning_label()
        )
    }
}

// Only decode public response fields. Signatures, encrypted or redacted blocks are opaque.
pub fn decode(
    input: &mut dyn BufRead,
    provider: i32,
    responses: bool,
    emit: &mut impl FnMut(&str, &str, &Report),
) -> Result<Answer, String> {
    let mut answer = Answer::default();
    let mut done = false;
    let mut prompt = 0u64;
    let mut frame = String::new();
    let mut json = String::new();
    let mut plain = false;
    let mut event = |raw: &str, plain: bool| -> Result<(), String> {
        if raw.trim() == "[DONE]" {
            done = true;
            return Ok(());
        }
        let v: Value = serde_json::from_str(raw).map_err(|_| "模型返回了无效的数据帧")?;
        let typ = v["type"].as_str().unwrap_or("");
        if !v["error"].is_null()
            || matches!(typ, "error" | "response.failed" | "response.incomplete")
        {
            return Err("模型未完成回复，请检查回复长度或稍后重试".into());
        }
        let previous = answer.report.clone();
        answer.report.observe(&v, provider, responses);
        let mut text = String::new();
        let mut thought = String::new();
        let mut total = v.pointer("/usage/total_tokens").and_then(Value::as_u64);
        let mut add = |t: &Value, reasoning: bool| {
            if let Some(t) = t.as_str() {
                if reasoning {
                    thought.push_str(t)
                } else {
                    text.push_str(t)
                }
            }
        };
        match provider {
            1 => {
                let usage = if typ == "message_start" {
                    &v["message"]["usage"]
                } else {
                    &v["usage"]
                };
                if usage["input_tokens"].is_number() {
                    prompt = [
                        "input_tokens",
                        "cache_creation_input_tokens",
                        "cache_read_input_tokens",
                    ]
                    .iter()
                    .filter_map(|k| usage[*k].as_u64())
                    .fold(0u64, u64::saturating_add);
                }
                if let Some(out) = usage["output_tokens"].as_u64() {
                    total = Some(prompt.saturating_add(out));
                }
                let read_block =
                    |block: &Value, add: &mut dyn FnMut(&Value, bool)| match block["type"].as_str()
                    {
                        Some("text" | "text_delta") => add(&block["text"], false),
                        Some("thinking" | "thinking_delta") => add(&block["thinking"], true),
                        _ => {}
                    };
                if plain {
                    for b in v["content"].as_array().into_iter().flatten() {
                        read_block(b, &mut add);
                    }
                } else if typ == "content_block_start" {
                    read_block(&v["content_block"], &mut add);
                } else if typ == "content_block_delta" {
                    read_block(&v["delta"], &mut add);
                }
                done |= typ == "message_stop";
            }
            2 => {
                let candidate = &v["candidates"][0];
                for p in candidate["content"]["parts"]
                    .as_array()
                    .into_iter()
                    .flatten()
                {
                    add(&p["text"], p["thought"].as_bool() == Some(true));
                }
                done |= candidate["finishReason"]
                    .as_str()
                    .is_some_and(|s| !s.is_empty());
                total = v["usageMetadata"]["totalTokenCount"].as_u64();
            }
            _ if responses => {
                let obj = if plain { &v } else { &v["response"] };
                if typ == "response.completed" || plain {
                    if obj["status"].as_str().is_some_and(|s| s != "completed") {
                        return Err("模型未完成回复，可以调整回复长度后重试".into());
                    }
                    total = obj["usage"]["total_tokens"].as_u64();
                    done = true;
                    // Some gateways send a completed object without earlier text events.
                    for item in obj["output"].as_array().into_iter().flatten() {
                        if item["type"] == "message" && answer.text.is_empty() {
                            for b in item["content"].as_array().into_iter().flatten() {
                                add(&b["text"], false);
                                add(&b["refusal"], false);
                            }
                        } else if item["type"] == "reasoning" && answer.thought.is_empty() {
                            for b in item["summary"].as_array().into_iter().flatten() {
                                add(&b["text"], true);
                            }
                        }
                    }
                } else if matches!(
                    typ,
                    "response.output_text.delta"
                        | "response.refusal.delta"
                        | "response.reasoning_summary_text.delta"
                ) {
                    add(&v["delta"], typ == "response.reasoning_summary_text.delta");
                }
            }
            _ => {
                let choice = &v["choices"][0];
                let m = &choice[if plain { "message" } else { "delta" }];
                add(&m["reasoning_content"], true);
                add(&m["content"], false);
                add(&m["refusal"], false);
                if let Some(parts) = m["content"].as_array() {
                    for p in parts {
                        if p["type"] == "text" {
                            add(&p["text"], false);
                        }
                    }
                }
                done |= choice["finish_reason"].is_string();
            }
        }
        if let Some(n) = total {
            answer.total = u32::try_from(n).ok();
        }
        answer.report.reasoned |= !thought.trim().is_empty();
        if !text.is_empty() || !thought.is_empty() || answer.report != previous {
            emit(&text, &thought, &answer.report);
            answer.text.push_str(&text);
            answer.thought.push_str(&thought);
        }
        Ok(())
    };
    let mut line = String::new();
    loop {
        line.clear();
        let n = input
            .read_line(&mut line)
            .map_err(|_| "流式响应中断或编码无效")?;
        if n == 0 {
            break;
        }
        let s = line.trim_end_matches(['\n', '\r']);
        if !plain && s.trim_start().starts_with('{') && frame.is_empty() {
            plain = true;
        }
        if plain {
            json.push_str(&line);
        } else if s.is_empty() {
            if !frame.is_empty() {
                event(frame.trim_end_matches('\n'), false)?;
                frame.clear();
            }
        } else if let Some(data) = s.strip_prefix("data:") {
            frame.push_str(data.strip_prefix(' ').unwrap_or(data));
            frame.push('\n');
        }
    }
    if plain {
        event(&json, true)?;
    } else if !frame.is_empty() {
        event(&frame, false)?;
    }
    if !plain && !done {
        return Err("连接在回复完成前中断，可以重试".into());
    }
    if answer.text.trim().is_empty() {
        return Err("模型未返回正文，请检查回复长度或重试".into());
    }
    Ok(answer)
}

#[cfg(test)]
mod tests {
    use super::decode;
    use std::io::Cursor;

    #[test]
    fn delivers_reasoning_before_text_and_reads_final_usage() {
        let events = concat!(
            "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"分析\"}}]}\r\n\r\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"正文\"}}]}\n\n",
            "data: {\"choices\":[],\"usage\":{\"total_tokens\":72}}\n\n",
            "data: [DONE]\n\n",
        );
        let mut parts = Vec::new();
        let a = decode(&mut Cursor::new(events), 3, false, &mut |t, r, _| {
            parts.push((t.to_owned(), r.to_owned()))
        })
        .unwrap();
        assert_eq!(
            parts,
            [
                ("".to_owned(), "分析".to_owned()),
                ("正文".to_owned(), "".to_owned())
            ]
        );
        assert_eq!(
            (a.text.as_str(), a.thought.as_str(), a.total),
            ("正文", "分析", Some(72))
        );
    }

    #[test]
    fn a_partial_reply_is_never_committed_as_complete() {
        let mut partial =
            Cursor::new("data: {\"type\":\"response.output_text.delta\",\"delta\":\"半句\"}\n\n");
        let mut visible = String::new();
        assert!(decode(&mut partial, 0, true, &mut |t, _, _| visible.push_str(t)).is_err());
        assert_eq!(visible, "半句");
    }

    #[test]
    fn attribution_comes_only_from_response_fields_and_survives_later_frames() {
        let events = concat!(
            "data: {\"type\":\"response.created\",\"response\":{\"model\":\"server-snapshot\",\"reasoning\":{\"effort\":\"medium\"}}}\n\n",
            "data: {\"type\":\"response.output_text.delta\",\"delta\":\"我在最高强度模式\"}\n\n",
            "data: {\"type\":\"response.completed\",\"response\":{\"status\":\"completed\"}}\n\n"
        );
        let mut updates = Vec::new();
        let a = decode(&mut Cursor::new(events), 0, true, &mut |_, _, r| {
            updates.push(r.footer())
        })
        .unwrap();
        assert_eq!(updates[0], "server-snapshot · 思考强度：中");
        assert_eq!(a.report.footer(), updates[0]);
        let bare = r#"{"choices":[{"message":{"content":"我是某模型，强度高"}}]}"#;
        let unknown = decode(&mut Cursor::new(bare), 3, false, &mut |_, _, _| {}).unwrap();
        assert_eq!(unknown.report.footer(), "模型未报告 · 思考模式未报告");
    }

    #[test]
    fn recognizes_provider_model_names_without_inventing_effort() {
        for (provider, body, expected) in [
            (
                1,
                r#"{"model":"claude-snapshot","content":[{"type":"thinking","thinking":"摘要"},{"type":"text","text":"答"}]}"#,
                "claude-snapshot · 已思考 · 强度未报告",
            ),
            (
                2,
                r#"{"modelVersion":"gemini-version","usageMetadata":{"thoughtsTokenCount":25},"candidates":[{"content":{"parts":[{"text":"答"}]}}]}"#,
                "gemini-version · 已思考 · 强度未报告",
            ),
            (
                3,
                r#"{"model":"upstream-model","choices":[{"message":{"content":"答","reasoning_content":"摘要"}}]}"#,
                "upstream-model · 已思考 · 强度未报告",
            ),
        ] {
            let a = decode(&mut Cursor::new(body), provider, false, &mut |_, _, _| {}).unwrap();
            assert_eq!(a.report.footer(), expected);
        }
    }
}

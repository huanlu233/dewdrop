use serde_json::{Value, json};

// Model IDs, not profile display names, determine the wire format and valid levels.
#[derive(Clone, Copy)]
pub enum Control {
    Default,
    OpenAi,
    ClaudeAdaptive,
    ClaudeBudget,
    GeminiLevel,
    GeminiBudget,
    DeepSeek,
}

pub struct Thinking {
    control: Control,
    pub levels: &'static [&'static str],
}

pub fn label(key: &str) -> &'static str {
    match key {
        "none" => "关闭",
        "minimal" => "最低",
        "low" => "低",
        "medium" => "中",
        "high" => "高",
        "xhigh" => "极高",
        "max" => "最高",
        _ => "模型默认",
    }
}

fn undated(name: &str) -> &str {
    for len in [10, 8] {
        if let Some(i) = name.len().checked_sub(len + 1) {
            if name.as_bytes()[i] != b'-' {
                continue;
            }
            let date = &name.as_bytes()[i + 1..];
            if date.iter().enumerate().all(|(j, c)| {
                if len == 10 && (j == 4 || j == 7) {
                    *c == b'-'
                } else {
                    c.is_ascii_digit()
                }
            }) {
                return &name[..i];
            }
        }
    }
    name
}

impl Thinking {
    pub fn for_model(provider: i32, model: &str, max_tokens: u32) -> Self {
        use Control::*;
        let name = undated(model.strip_prefix("models/").unwrap_or(model));
        const NORMAL: &[&str] = &["default", "low", "medium", "high"];
        const EXTRA: &[&str] = &["default", "low", "medium", "high", "xhigh"];
        const FULL: &[&str] = &["default", "low", "medium", "high", "xhigh", "max"];
        let (control, levels): (_, &[&str]) = match (provider, name) {
            (0, "gpt-6.2-astra" | "gpt-6.2-sol" | "gpt-6.1-sol" | "gpt-6-astra") => (OpenAi, FULL),
            (0, "gpt-6.1-terra" | "gpt-6-luna" | "gpt-6-sol") => (
                OpenAi,
                &["default", "none", "low", "medium", "high", "xhigh", "max"],
            ),
            (
                0,
                "gpt-5.2" | "gpt-5.4" | "gpt-5.4-mini" | "gpt-5.4-nano" | "gpt-5.5" | "gpt-5.6",
            ) => (
                OpenAi,
                &["default", "none", "low", "medium", "high", "xhigh"],
            ),
            (0, "gpt-5.1") => (OpenAi, &["default", "none", "low", "medium", "high"]),
            (0, "gpt-5" | "gpt-5-mini" | "gpt-5-nano") => {
                (OpenAi, &["default", "minimal", "low", "medium", "high"])
            }
            (0, "gpt-5.5-pro" | "gpt-5.4-pro" | "gpt-5.2-pro") => {
                (OpenAi, &["default", "medium", "high", "xhigh"])
            }
            (0, "gpt-5.3-codex" | "gpt-5.2-codex") => (OpenAi, EXTRA),
            (0, "o1" | "o3" | "o3-mini" | "o4-mini") => (OpenAi, NORMAL),
            (1, "claude-sonnet-4-6" | "claude-opus-4-6") => {
                (ClaudeAdaptive, &["default", "low", "medium", "high", "max"])
            }
            (
                1,
                "claude-opus-4-7" | "claude-opus-4-8" | "claude-opus-5" | "claude-opus-5-5"
                | "claude-sonnet-5" | "claude-sonnet-5-5" | "claude-haiku-5-5" | "claude-fable-5"
                | "claude-fable-5-1" | "claude-fable-5-2" | "claude-mythos-5" | "claude-mythos-5-1"
                | "claude-mythos-5-2",
            ) => (ClaudeAdaptive, FULL),
            (
                1,
                "claude-3-7-sonnet" | "claude-opus-4" | "claude-opus-4-1" | "claude-sonnet-4"
                | "claude-opus-4-5" | "claude-sonnet-4-5" | "claude-haiku-4-5",
            ) if max_tokens >= 1536 => (ClaudeBudget, NORMAL),
            (2, "gemini-3-pro-preview") => (GeminiLevel, &["default", "low", "high"]),
            (2, "gemini-4-neon" | "gemini-4-hydrogen") => (GeminiLevel, EXTRA),
            (
                2,
                "gemini-4-carbon"
                | "gemini-4-argon"
                | "gemini-3.1-pro-preview"
                | "gemini-3.8-flash"
                | "gemini-3.7-flash",
            ) => (GeminiLevel, NORMAL),
            (
                2,
                "gemini-3-flash-preview"
                | "gemini-3.1-flash-lite"
                | "gemini-3.1-flash-lite-preview"
                | "gemini-3.5-flash-lite"
                | "gemini-3.6-flash",
            ) => (
                GeminiLevel,
                &["default", "minimal", "low", "medium", "high"],
            ),
            (2, "gemini-2.5-pro" | "gemini-2.5-flash" | "gemini-2.5-flash-lite")
                if max_tokens >= 1024 =>
            {
                (GeminiBudget, NORMAL)
            }
            (
                3,
                "deepseek-flash"
                | "deepseek-v4-flash"
                | "deepseek-v4-flash-vision-exp"
                | "deepseek-v4-pro",
            ) => (DeepSeek, &["default", "none", "low", "high", "max"]),
            _ => (Default, &["default"]),
        };
        Self { control, levels }
    }

    pub fn apply(&self, key: &str, responses: bool, max_tokens: u32, body: &mut Value) {
        if key == "default" || !self.levels.contains(&key) {
            return;
        }
        match self.control {
            Control::OpenAi if responses => body["reasoning"] = json!({"effort":key}),
            Control::OpenAi => body["reasoning_effort"] = key.into(),
            Control::ClaudeAdaptive => {
                body["thinking"] = json!({"type":"adaptive"});
                body["output_config"] = json!({"effort":key});
            }
            Control::ClaudeBudget | Control::GeminiBudget => {
                let claude = matches!(self.control, Control::ClaudeBudget);
                let floor = if claude { 1024 } else { 512 };
                let ceiling = (max_tokens - max_tokens / 8).min(8192);
                let budget = match key {
                    "low" => floor,
                    "high" => ceiling,
                    _ => (floor + ceiling) / 2,
                };
                if claude {
                    body["thinking"] = json!({"type":"enabled","budget_tokens":budget});
                } else {
                    body["generationConfig"]["thinkingConfig"] = json!({"thinkingBudget":budget});
                }
            }
            Control::GeminiLevel => {
                body["generationConfig"]["thinkingConfig"] =
                    json!({"thinkingLevel":key.to_ascii_uppercase()})
            }
            Control::DeepSeek => {
                body["thinking"] = json!({"type":if key == "none" {"disabled"} else {"enabled"}});
                if key != "none" {
                    body["reasoning_effort"] = key.into();
                    if let Some(obj) = body.as_object_mut() {
                        obj.remove("temperature");
                    }
                }
            }
            Control::Default => {}
        }
    }
}

use super::{App, MainWindow, Preferences, ProfileRow, SettingsState, store::ModelPreferences};
use slint::{ComponentHandle, Model, ModelRc, SharedString, VecModel};
use std::{process::Command, rc::Rc};
use url::Url;

impl From<&ModelPreferences> for Preferences {
    fn from(p: &ModelPreferences) -> Self {
        Self {
            provider: p.provider,
            endpoint: p.endpoint.as_str().into(),
            selected_models: ModelRc::new(VecModel::from(
                p.models
                    .iter()
                    .map(|s| SharedString::from(s.as_str()))
                    .collect::<Vec<_>>(),
            )),
            temperature: p.temperature,
            top_p: p.top_p,
            context: p.context.to_string().into(),
            max_tokens: p.max_tokens.to_string().into(),
        }
    }
}

pub(crate) fn endpoint(raw: &str) -> Result<Url, &'static str> {
    let url = Url::parse(raw.trim()).map_err(|_| "请填写完整的 API 接入地址")?;
    let local = url.host_str().is_some_and(|h| {
        h == "localhost"
            || h == "[::1]"
            || h.parse::<std::net::Ipv4Addr>()
                .is_ok_and(|ip| ip.is_loopback())
    });
    if url.scheme() != "https" && !(url.scheme() == "http" && local) {
        return Err("请使用 HTTPS 地址，本机服务也可使用 HTTP");
    }
    if url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("接入地址不能含账号、密码、查询参数或片段");
    }
    Ok(url)
}

fn validated(d: Preferences) -> Result<ModelPreferences, &'static str> {
    let endpoint = endpoint(&d.endpoint)?.to_string();
    let context = d
        .context
        .trim()
        .parse::<u32>()
        .ok()
        .filter(|v| *v > 0)
        .ok_or("上下文窗口必须为正整数")?;
    let max_tokens = d
        .max_tokens
        .trim()
        .parse::<u32>()
        .ok()
        .filter(|v| *v > 0 && *v <= context)
        .ok_or("回复长度必须为正整数，且不能超过上下文窗口")?;
    if !(0..=3).contains(&d.provider)
        || !(0.0..=2.0).contains(&d.temperature)
        || !(0.1..=1.0).contains(&d.top_p)
    {
        return Err("提供商或采样参数超出范围");
    }
    Ok(ModelPreferences {
        provider: d.provider,
        endpoint,
        models: d.selected_models.iter().map(|s| s.to_string()).collect(),
        temperature: d.temperature,
        top_p: d.top_p,
        context,
        max_tokens,
    })
}

mod updates;

pub(crate) fn system_curl() -> Result<Command, &'static str> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = Command::new(
            std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or("找不到 Windows 目录")?)
                .join("System32/curl.exe"),
        );
        cmd.creation_flags(0x08000000);
        Ok(cmd)
    }
    #[cfg(not(windows))]
    {
        Ok(Command::new("curl"))
    }
}

mod probe;

fn refresh_profiles(w: &MainWindow, app: &App) {
    let rows = app
        .data
        .borrow()
        .model_profiles
        .iter()
        .map(|p| ProfileRow {
            key: p.id.to_string().into(),
            name: p.name.as_str().into(),
        })
        .collect::<Vec<_>>();
    w.global::<SettingsState>()
        .set_profiles(ModelRc::new(VecModel::from(rows)));
}

pub fn connect(w: &MainWindow, app: &Rc<App>) {
    let s = w.global::<SettingsState>();
    s.set_version(env!("CARGO_PKG_VERSION").into());
    s.on_contains_model(|items, name| items.iter().any(|m| m == name));
    let weak = w.as_weak();
    s.on_select_model(move |raw, select| {
        let w = weak.unwrap();
        let s = w.global::<SettingsState>();
        let name = raw.trim();
        if name.is_empty() {
            return;
        }
        let mut draft = s.get_draft();
        let mut names: Vec<_> = draft.selected_models.iter().collect();
        if select {
            if names.iter().any(|m| m.as_str() == name) {
                return;
            }
            names.push(name.into());
        } else {
            names.retain(|m| m.as_str() != name);
        }
        draft.selected_models = ModelRc::new(VecModel::from(names));
        s.set_draft(draft);
    });
    let a = app.clone();
    let return_to_chat = Rc::new(std::cell::Cell::new(false));
    let origin = return_to_chat.clone();
    s.on_open(move || {
        let w = a.window.unwrap();
        let s = w.global::<SettingsState>();
        let db = a.data.borrow();
        let percent = db.compression.percent.clamp(50, 95);
        s.set_compression_percent(((percent + 2) / 5 * 5) as f32);
        s.set_compression_prompt(db.compression.prompt.as_str().into());
        drop(db);
        origin.set(w.get_page() == 4);
        refresh_profiles(&w, &a);
        s.invoke_show_list();
        w.set_page(3);
    });
    let a = app.clone();
    s.on_save_compression(move || {
        let w = a.window.unwrap();
        let s = w.global::<SettingsState>();
        let percent = s.get_compression_percent().round().clamp(50.0, 95.0) as u8;
        let prompt = s.get_compression_prompt().trim().to_owned();
        if a.edit(|db| {
            db.compression = crate::store::CompressionSettings { percent, prompt };
        })
        .is_some()
        {
            a.notice("上下文压缩设置已保存");
        }
    });
    let a = app.clone();
    s.on_edit_profile(move |key| {
        let w = a.window.unwrap();
        let s = w.global::<SettingsState>();
        s.invoke_show_list();
        if key.is_empty() {
            s.set_draft((&ModelPreferences::default()).into());
        } else {
            let Ok(id) = key.parse::<u64>() else { return };
            let data = a.data.borrow();
            let Some(p) = data.model_profiles.iter().find(|p| p.id == id) else {
                return;
            };
            s.set_profile_name(p.name.as_str().into());
            s.set_draft((&p.settings).into());
            s.set_secret(p.api_key.as_str().into());
            s.set_editing_key(key);
        }
        s.set_editing(true);
    });
    let a = app.clone();
    s.on_delete_profile(move |key| {
        let w = a.window.unwrap();
        let s = w.global::<SettingsState>();
        if s.get_pending_delete() != key {
            return;
        }
        let Ok(id) = key.parse::<u64>() else { return };
        if a.edit(|db| db.remove_profile(id)) == Some(true) {
            s.set_pending_delete("".into());
            refresh_profiles(&w, &a);
            a.notice("模型配置已删除");
        }
    });
    updates::connect(w);
    let a = app.clone();
    s.on_cancel(move || {
        let w = a.window.unwrap();
        let s = w.global::<SettingsState>();
        s.invoke_show_list();
        if return_to_chat.replace(false) {
            a.open(&w.get_active_id());
        } else {
            w.set_page(0);
        }
    });
    let a = app.clone();
    s.on_save(move || {
        let w = a.window.unwrap();
        let s = w.global::<SettingsState>();
        if !s.get_editing() {
            return;
        }
        if !s.get_manual_model().trim().is_empty() {
            a.notice("请先添加手动输入的模型，或清空输入框");
            return;
        }
        let name = s.get_profile_name();
        if name.trim().is_empty() {
            a.notice("请填写模型配置的显示名称");
            return;
        }
        let prefs = match validated(s.get_draft()) {
            Ok(prefs) => prefs,
            Err(e) => {
                a.notice(e);
                return;
            }
        };
        let key = s.get_editing_key();
        let id = if key.is_empty() {
            None
        } else {
            let Ok(id) = key.parse() else { return };
            Some(id)
        };
        if let Some(Some(_)) = a
            .edit(|db| db.save_profile(id, name.trim().into(), prefs, s.get_secret().trim().into()))
        {
            refresh_profiles(&w, &a);
            s.invoke_show_list();
            a.notice("模型配置已保存");
        }
    });
    probe::connect(w);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
        time::Duration,
    };

    #[test]
    fn invalid_endpoint_or_token_budget_cannot_be_saved() {
        for invalid in [
            "file:///abc",
            "http://example.org/v1",
            "https://name:key@example.org/v1",
            "https://example.org/?key=x",
        ] {
            assert!(endpoint(invalid).is_err());
        }
        let mut draft: Preferences = (&ModelPreferences::default()).into();
        assert!(validated(draft.clone()).is_ok());
        draft.provider = 3;
        assert!(validated(draft.clone()).is_ok());
        draft.provider = 4;
        assert!(validated(draft.clone()).is_err());
        draft.provider = 0;
        draft.max_tokens = "1000001".into();
        assert!(validated(draft).is_err());
    }

    #[test]
    fn model_requests_use_the_selected_protocol() {
        for (provider, header, body) in [
            (0, "authorization: bearer test", r#"{"data":[{"id":"a"}]}"#),
            (1, "x-api-key: test", r#"{"data":[{"id":"a"}]}"#),
            (
                2,
                "x-goog-api-key: test",
                r#"{"models":[{"name":"models/a"}]}"#,
            ),
            (3, "authorization: bearer test", r#"{"data":[{"id":"a"}]}"#),
        ] {
            let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
            let url = format!("http://{}/v1/", listener.local_addr().unwrap());
            let worker = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let request = BufReader::new(&stream)
                    .lines()
                    .map(Result::unwrap)
                    .take_while(|l| !l.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n")
                    .to_ascii_lowercase();
                assert!(request.starts_with("get /v1/models http/"));
                assert!(request.contains(header));
                if provider == 1 {
                    assert!(request.contains("anthropic-version: 2023-06-01"));
                }
                write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            });
            assert_eq!(probe::fetch_models(&url, provider, "test").unwrap(), ["a"]);
            worker.join().unwrap();
        }
    }
}

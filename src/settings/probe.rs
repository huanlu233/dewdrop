use super::{MainWindow, SettingsState, endpoint};
use crate::transport::{Reply, check_status, get};
#[cfg(test)]
use crate::transport::{revocation_unavailable, tls_error};
use serde_json::Value;
use slint::{ComponentHandle, ModelRc, VecModel};
use std::{collections::BTreeSet, time::Instant};
use url::Url;

fn models_url(base: &str, provider: i32) -> Result<Url, String> {
    let mut url = endpoint(base)?;
    let path = url.path().trim_end_matches('/');
    let prefix = ["/models", "/chat/completions", "/responses", "/messages"]
        .iter()
        .find_map(|suffix| path.strip_suffix(suffix))
        .unwrap_or(path);
    let prefix = if path.is_empty() {
        match provider {
            2 => "/v1beta",
            3 => "",
            _ => "/v1",
        }
    } else {
        prefix
    };
    let path = format!("{prefix}/models");
    url.set_path(&path);
    Ok(url)
}

fn first(base: &str, provider: i32, secret: &str) -> Result<(Url, Reply), String> {
    let mut url = models_url(base, provider)?;
    let mut reply = get(&url, provider, secret)?;
    // A few compatible gateways expose /models directly at the root.
    if reply.status == 404 && endpoint(base)?.path() == "/" {
        url.set_path("/models");
        reply = get(&url, provider, secret)?;
    }
    Ok((url, reply))
}

fn fetch_connection(base: &str, provider: i32, key: &str) -> Result<String, String> {
    let start = Instant::now();
    let (url, reply) = first(base, provider, key)?;
    let ms = start.elapsed().as_millis();
    // An HTTP error still proves the server responded; no inference request or tokens are needed.
    match check_status(&reply, url.path()) {
        Ok(()) => Ok(format!("端点可达 · HTTP {} · {ms} ms", reply.status)),
        Err(reason) => Err(format!("端点已响应 · {ms} ms · {reason}")),
    }
}

pub(super) fn fetch_models(base: &str, provider: i32, key: &str) -> Result<Vec<String>, String> {
    let (base_url, mut reply) = first(base, provider, key)?;
    let mut names = BTreeSet::new();
    let mut seen = BTreeSet::new();
    let start = Instant::now();
    loop {
        check_status(&reply, base_url.path())?;
        let json: Value = serde_json::from_slice(&reply.body)
            .map_err(|_| "响应不是 JSON，请检查是否填写了网页地址")?;
        let rows = json["data"]
            .as_array()
            .or_else(|| json["models"].as_array())
            .or_else(|| json.as_array())
            .ok_or("端点未返回模型列表，请检查所选协议或手动填写模型标识")?;
        let mut valid = false;
        for row in rows {
            let Some(raw) = row["id"]
                .as_str()
                .or_else(|| row["name"].as_str())
                .or_else(|| row.as_str())
            else {
                continue;
            };
            let raw = raw.trim();
            let name = if provider == 2 {
                raw.strip_prefix("models/").unwrap_or(raw)
            } else {
                raw
            };
            if !name.is_empty() {
                valid = true;
                names.insert(name.to_owned());
            }
        }
        if !rows.is_empty() && !valid {
            return Err("列表中没有可识别的模型标识".into());
        }
        let next = if provider == 2 {
            json["nextPageToken"]
                .as_str()
                .filter(|v| !v.is_empty())
                .map(|v| ("pageToken", v))
        } else if provider == 1 && json["has_more"] == true {
            Some((
                "after_id",
                json["last_id"]
                    .as_str()
                    .filter(|v| !v.is_empty())
                    .ok_or("模型列表缺少下一页标识")?,
            ))
        } else {
            None
        };
        let Some((param, token)) = next else { break };
        if !seen.insert(token.to_string()) || seen.len() > 64 || start.elapsed().as_secs() >= 45 {
            return Err("模型列表分页未能完成，请重试或手动填写模型标识".into());
        }
        let mut url = base_url.clone();
        url.query_pairs_mut().append_pair(param, token);
        reply = get(&url, provider, key)?;
    }
    Ok(names.into_iter().collect())
}

pub(super) fn connect(w: &MainWindow) {
    let weak = w.as_weak();
    w.global::<SettingsState>().on_probe(move |pick| {
        let Some(w) = weak.upgrade() else { return };
        let s = w.global::<SettingsState>();
        if s.get_busy() || !s.get_editing() {
            return;
        }
        let draft = s.get_draft();
        let key = s.get_secret().to_string();
        let (base, provider) = (draft.endpoint.to_string(), draft.provider);
        let id = s.get_request_id();
        s.set_picking(pick);
        s.set_busy(true);
        if pick {
            s.set_models(Default::default());
            s.set_list_status("正在拉取模型列表…".into());
        } else {
            s.set_connection_status("正在测试连接…".into());
        }
        let weak = w.as_weak();
        std::thread::spawn(move || {
            let result = if pick {
                fetch_models(&base, provider, &key).map(|names| {
                    let msg = if names.is_empty() {
                        "服务返回了空列表，可以手动填写模型标识".into()
                    } else {
                        format!("已读取 {} 个模型，点击名称即可选用", names.len())
                    };
                    (msg, names)
                })
            } else {
                fetch_connection(&base, provider, &key).map(|msg| (msg, vec![]))
            };
            let _ = weak.upgrade_in_event_loop(move |w| {
                let s = w.global::<SettingsState>();
                if w.get_page() != 3 || !s.get_editing() || id != s.get_request_id() {
                    return;
                }
                s.set_busy(false);
                let msg = match result {
                    Ok((msg, names)) => {
                        if pick {
                            s.set_models(ModelRc::new(VecModel::from(
                                names
                                    .into_iter()
                                    .map(slint::SharedString::from)
                                    .collect::<Vec<_>>(),
                            )));
                        }
                        msg
                    }
                    Err(err) => err,
                };
                if pick {
                    s.set_list_status(msg.as_str().into());
                } else {
                    s.set_connection_status(msg.as_str().into());
                }
                w.invoke_notify(msg.into());
            });
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
        time::Duration,
    };

    // Only test-owned loopback listeners; never use configured endpoints or API keys.
    fn server(
        replies: Vec<(&'static str, u16, &'static str)>,
    ) -> (String, std::thread::JoinHandle<()>) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let worker = std::thread::spawn(move || {
            for (path, code, body) in replies {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(4)))
                    .unwrap();
                let lines = BufReader::new(&stream)
                    .lines()
                    .map(Result::unwrap)
                    .take_while(|l| !l.is_empty())
                    .collect::<Vec<_>>();
                assert_eq!(lines[0], format!("GET {path} HTTP/1.1"));
                write!(
                    stream,
                    "HTTP/1.1 {code} Test\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
                .unwrap();
            }
        });
        (base, worker)
    }

    #[test]
    fn full_paths_and_custom_prefixes_target_the_catalog_once() {
        for (base, provider, expected) in [
            ("https://host", 0, "/v1/models"),
            ("https://host/", 2, "/v1beta/models"),
            ("https://host", 3, "/models"),
            ("https://host/gateway", 3, "/gateway/models"),
            (
                "https://host/gateway/v1/chat/completions",
                0,
                "/gateway/v1/models",
            ),
            ("https://host/gateway/v1/responses", 0, "/gateway/v1/models"),
            ("https://host/v1/messages", 1, "/v1/models"),
            ("https://host/v1beta/models/", 2, "/v1beta/models"),
            ("https://host/models", 0, "/models"),
        ] {
            assert_eq!(models_url(base, provider).unwrap().path(), expected);
        }
    }

    #[test]
    fn offline_revocation_is_distinct_from_invalid_certificates() {
        assert!(revocation_unavailable(
            "crypt_e_revocation_offline (0x80092013)"
        ));
        assert!(revocation_unavailable("0x80092012"));
        for (diagnostic, explanation) in [
            ("cert_e_revoked (0x800b010c)", "吊销"),
            ("sec_e_wrong_principal (0x80090322)", "域名"),
            ("cert_e_expired (0x800b0101)", "有效期"),
            ("sec_e_untrusted_root (0x80090325)", "证书链"),
        ] {
            assert!(!revocation_unavailable(diagnostic));
            assert!(tls_error(60, diagnostic).contains(explanation));
        }
    }

    // Optional manual check of a supplied endpoint. Never load saved profiles or send keys.
    #[cfg(windows)]
    #[test]
    #[ignore = "requires DEWDROP_TEST_TLS_BASE and network access"]
    fn anonymous_windows_tls_smoke() {
        let base = std::env::var("DEWDROP_TEST_TLS_BASE").unwrap();
        let url = models_url(&base, 0).unwrap();
        assert_eq!(url.scheme(), "https");
        let response = get(&url, 0, "").unwrap();
        println!("anonymous model catalog: HTTP {}", response.status);
        assert!((100..600).contains(&response.status));
    }

    #[test]
    fn connectivity_and_list_parsing_report_different_results() {
        let (base, worker) = server(vec![
            ("/v1/models", 200, "not JSON"),
            ("/v1/models", 200, "not JSON"),
            ("/v1/models", 401, "private error details"),
            ("/v1/models", 200, r#"{"data":[]}"#),
        ]);
        assert!(fetch_connection(&base, 0, "").unwrap().contains("HTTP 200"));
        assert!(fetch_models(&base, 0, "").unwrap_err().contains("JSON"));
        let denied = fetch_connection(&base, 0, "").unwrap_err();
        assert!(
            denied.contains("401") && denied.contains("端点已响应") && !denied.contains("private")
        );
        assert!(fetch_models(&base, 0, "").unwrap().is_empty());
        worker.join().unwrap();
    }

    #[test]
    fn catalog_follows_provider_pages_and_removes_duplicates() {
        let (base, worker) = server(vec![
            (
                "/v1beta/models",
                200,
                r#"{"models":[{"name":"models/b"}],"nextPageToken":"next/id"}"#,
            ),
            (
                "/v1beta/models?pageToken=next%2Fid",
                200,
                r#"{"models":[{"name":"models/a"},{"name":"models/b"}]}"#,
            ),
            (
                "/v1/models",
                200,
                r#"{"data":[{"id":"b"}],"has_more":true,"last_id":"b"}"#,
            ),
            (
                "/v1/models?after_id=b",
                200,
                r#"{"data":[{"id":"a"}],"has_more":false}"#,
            ),
            ("/v1/models", 404, ""),
            ("/models", 200, r#"["local"]"#),
        ]);
        for provider in [2, 1] {
            assert_eq!(fetch_models(&base, provider, "").unwrap(), ["a", "b"]);
        }
        assert_eq!(fetch_models(&base, 0, "").unwrap(), ["local"]);
        worker.join().unwrap();
    }

    #[cfg(windows)]
    #[test]
    fn probe_results_reach_the_windows_editor() {
        use slint::{
            Model,
            winit_030::winit::{
                event_loop::EventLoop, platform::windows::EventLoopBuilderExtWindows,
            },
        };
        let mut builder = EventLoop::with_user_event();
        builder.with_any_thread(true);
        slint::BackendSelector::new()
            .backend_name("winit".into())
            .renderer_name("femtovg-wgpu".into())
            .with_winit_event_loop_builder(builder)
            .select()
            .unwrap();
        let w = MainWindow::new().unwrap();
        let (base, worker) = server(vec![
            ("/v1/models", 401, ""),
            ("/v1/models", 200, r#"{"data":[{"id":"local-model"}]}"#),
        ]);
        let s = w.global::<SettingsState>();
        w.set_page(3);
        s.set_editing(true);
        s.set_draft(crate::Preferences {
            endpoint: base.into(),
            ..Default::default()
        });
        connect(&w);
        w.on_notify(|_| {
            let _ = slint::quit_event_loop();
        });
        for pick in [false, true] {
            s.invoke_probe(pick);
            assert!(s.get_busy());
            let timeout = slint::Timer::default();
            timeout.start(slint::TimerMode::SingleShot, Duration::from_secs(8), || {
                let _ = slint::quit_event_loop();
            });
            slint::run_event_loop_until_quit().unwrap();
            assert!(!s.get_busy(), "worker did not reach the editor");
        }
        assert!(s.get_connection_status().contains("401"));
        assert!(s.get_list_status().contains("1 个模型"));
        assert_eq!(s.get_models().row_data(0).as_deref(), Some("local-model"));
        worker.join().unwrap();
    }
}

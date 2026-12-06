use super::*;
use crate::{
    portable::Portable,
    store::{ModelPreferences, Store},
};
use slint::{
    Model,
    winit_030::winit::{event_loop::EventLoop, platform::windows::EventLoopBuilderExtWindows},
};
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    time::{Duration, Instant},
};

#[test]
fn retry_switch_and_reopen_keep_the_right_conversation() {
    // Winit allows only one event loop per process. Isolate this UI test from the settings UI test.
    if std::env::var_os("DEWDROP_CHAT_TEST_CHILD").is_none() {
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "chat::tests::retry_switch_and_reopen_keep_the_right_conversation",
                "--nocapture",
            ])
            .env("DEWDROP_CHAT_TEST_CHILD", "1")
            .status()
            .unwrap();
        assert!(status.success());
        return;
    }
    let mut builder = EventLoop::with_user_event();
    builder.with_any_thread(true);
    slint::BackendSelector::new()
        .backend_name("winit".into())
        .renderer_name("femtovg-wgpu".into())
        .with_winit_event_loop_builder(builder)
        .select()
        .unwrap();
    let w = MainWindow::new().unwrap();
    let root = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let endpoint = format!("http://{}", listener.local_addr().unwrap());
    let portable = Portable::from_exe(&root.path().join("dewdrop.exe")).unwrap();
    let mut cards = crate::portable::Cards::default();
    let mut expected = Vec::new();
    for (kind, var, default) in [
        (
            crate::Kind::World,
            "DEWDROP_TEST_WORLD",
            serde_json::json!({"content":"The ferry sails at dawn."}),
        ),
        (
            crate::Kind::Character,
            "DEWDROP_TEST_CHARACTER",
            serde_json::json!({"name":"Iris","description":"A sailor","personality":"Curious","speech_style":"Quiet"}),
        ),
        (
            crate::Kind::Addon,
            "DEWDROP_TEST_ADDON",
            serde_json::json!({"content":"The ferry is icebound."}),
        ),
    ] {
        let path = if let Some(path) = std::env::var_os(var) {
            std::path::PathBuf::from(path)
        } else {
            let mut json = default;
            for (key, value) in [("id", "test"), ("title", "Card"), ("author", "Writer")] {
                json[key] = value.into();
            }
            json["version"] = 1.into();
            let path = root.path().join(format!("{var}.json"));
            std::fs::write(&path, serde_json::to_vec(&json).unwrap()).unwrap();
            path
        };
        let raw = std::fs::read_to_string(&path).unwrap();
        let json: serde_json::Value =
            serde_json::from_str(raw.trim_start_matches('\u{feff}')).unwrap();
        for key in [
            "content",
            "name",
            "description",
            "personality",
            "speech_style",
            "scenario",
        ] {
            if let Some(text) = json[key].as_str() {
                expected.push(text.to_string());
            }
        }
        cards.set(
            kind,
            vec![portable.import_resource(kind, &path).unwrap().file],
        );
    }
    let server = std::thread::spawn(move || {
        for (idx, model) in ["one", "one", "two", "two", "two", "two"]
            .iter()
            .enumerate()
        {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut reader = BufReader::new(&stream);
            let headers: Vec<_> = reader
                .by_ref()
                .lines()
                .map(Result::unwrap)
                .take_while(|s| !s.is_empty())
                .collect();
            let n = headers
                .iter()
                .find_map(|h| {
                    h.to_lowercase()
                        .strip_prefix("content-length: ")
                        .and_then(|s| s.parse().ok())
                })
                .unwrap();
            let mut bytes = vec![0; n];
            reader.read_exact(&mut bytes).unwrap();
            let json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(json["model"], *model);
            let messages = json["messages"].as_array().unwrap();
            assert_eq!(messages[0]["role"], "system");
            let system = messages[0]["content"].as_str().unwrap();
            for field in &expected {
                assert!(system.contains(field));
            }
            let messages = &messages[1..];
            assert_eq!(messages[0]["content"], "第一问");
            assert_eq!(
                messages.len(),
                match idx {
                    0 | 1 => 1,
                    3 | 4 => 5,
                    _ => 3,
                }
            );
            if idx >= 2 {
                assert_eq!(messages[1]["content"], "第一答");
                assert_eq!(messages[2]["content"], "第二问");
            }
            if idx == 2 {
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\ndata: {{\"choices\":[{{\"delta\":{{\"content\":\"第二\"}}}}]}}\n\n").unwrap();
                stream.flush().unwrap();
                // Wait for the Stop action to actually close the socket.
                match stream.read(&mut [0]) {
                    Ok(0) => (),
                    Err(e)
                        if matches!(
                            e.kind(),
                            std::io::ErrorKind::ConnectionReset
                                | std::io::ErrorKind::ConnectionAborted
                        ) =>
                    {
                        ()
                    }
                    other => panic!("request did not close on stop: {other:?}"),
                }
                continue;
            }
            if matches!(idx, 3 | 4) {
                assert_eq!(
                    messages[3]["content"],
                    if idx == 3 { "第二" } else { "第二答" }
                );
                assert_eq!(messages[4]["role"], "user");
            }
            let (status, body) = match idx {
                0 => (429, "{}"),
                3 => (
                    200,
                    "data: {\"choices\":[{\"delta\":{\"content\":\"答\"}}]}\n\n",
                ),
                1 => (200, r#"{"choices":[{"message":{"content":"第一答"}}]}"#),
                4 => (200, r#"{"choices":[{"message":{"content":"。"}}]}"#),
                _ => (200, r#"{"choices":[{"message":{"content":"第二答"}}]}"#),
            };
            write!(
                stream,
                "HTTP/1.1 {status} Test\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        }
    });
    let mut store = Store::default();
    store.save_profile(
        None,
        "test".into(),
        ModelPreferences {
            endpoint,
            models: vec!["one".into(), "two".into()],
            ..Default::default()
        },
        String::new(),
    );
    let a = Rc::new(App {
        window: w.as_weak(),
        notice_timer: Default::default(),
        data: RefCell::new(store),
        portable,
        chat: Default::default(),
        sessions: Default::default(),
        resources: Default::default(),
        wizard: Default::default(),
        history_state: Default::default(),
    });
    connect(&w, &a);
    let wait = || {
        let started = Instant::now();
        let timer = slint::Timer::default();
        let waiting = a.clone();
        timer.start(
            slint::TimerMode::Repeated,
            Duration::from_millis(10),
            move || {
                if waiting.chat.live.borrow().is_empty()
                    || started.elapsed() > Duration::from_secs(8)
                {
                    let _ = slint::quit_event_loop();
                }
            },
        );
        slint::run_event_loop_until_quit().unwrap();
        assert!(a.chat.live.borrow().is_empty());
    };
    a.create(
        crate::Document {
            title: "卡片测试".into(),
            text: String::new(),
        },
        cards,
    );
    let id = w.get_active_id();
    assert!(w.invoke_send_chat("第一问".into(), false));
    assert!(!w.invoke_send_chat("重复".into(), false));
    wait();
    assert!(w.get_chat_error().contains("429"));
    assert!(w.invoke_send_chat("".into(), true));
    w.invoke_quick_chat();
    let other = w.get_active_id();
    wait();
    assert_eq!(w.get_chat_rows().row_count(), 0);
    a.open(&id);
    assert_eq!(w.get_chat_rows().row_count(), 2);
    w.invoke_pick_chat_model(1);
    assert!(w.invoke_send_chat("第二问".into(), false));
    let watch = slint::Timer::default();
    let win = w.as_weak();
    let start = Instant::now();
    watch.start(
        slint::TimerMode::Repeated,
        Duration::from_millis(10),
        move || {
            let w = win.unwrap();
            if w.get_live_text() == "第二" || start.elapsed() > Duration::from_secs(4) {
                let _ = slint::quit_event_loop();
            }
        },
    );
    slint::run_event_loop_until_quit().unwrap();
    watch.stop();
    assert_eq!(w.get_live_text(), "第二");
    w.invoke_stop_chat();
    assert!(w.get_chat_stopped());
    w.invoke_continue_chat();
    assert_eq!(w.get_chat_rows().row_count(), 3);
    assert_eq!(w.get_live_text(), "第二");
    wait();
    assert!(w.get_chat_stopped());
    assert!(!w.get_chat_error().is_empty());
    assert_eq!(w.get_chat_rows().row_data(3).unwrap().body, "第二答");
    w.invoke_continue_chat();
    wait();
    assert_eq!(w.get_chat_rows().row_count(), 4);
    assert_eq!(w.get_chat_rows().row_data(3).unwrap().body, "第二答。");
    w.invoke_regenerate_chat();
    wait();
    assert!(w.get_chat_error().is_empty());
    let (saved, errors) = a.portable.load_sessions();
    assert_eq!(errors, 0);
    assert!(saved[other.as_str()].messages.is_empty());
    let session = &saved[id.as_str()];
    assert_eq!(session.messages.len(), 4);
    assert_eq!(session.messages.last().unwrap().content, "第二答");
    assert_eq!(session.chat_model.as_ref().unwrap().model, "two");
    server.join().unwrap();
}

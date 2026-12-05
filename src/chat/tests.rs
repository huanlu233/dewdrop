use super::*;
use crate::{portable::Portable, store::{ModelPreferences, Store}};
use slint::{Model, winit_030::winit::{event_loop::EventLoop, platform::windows::EventLoopBuilderExtWindows}};
use std::{io::{BufRead, BufReader, Read, Write}, net::TcpListener, time::{Duration, Instant}};

#[test]
fn retry_switch_and_reopen_keep_the_right_conversation() {
    // Winit allows only one event loop per process. Isolate this UI test from the settings UI test.
    if std::env::var_os("DEWDROP_CHAT_TEST_CHILD").is_none() {
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "chat::tests::retry_switch_and_reopen_keep_the_right_conversation", "--nocapture"])
            .env("DEWDROP_CHAT_TEST_CHILD", "1").status().unwrap();
        assert!(status.success());
        return;
    }
    let mut builder = EventLoop::with_user_event();
    builder.with_any_thread(true);
    slint::BackendSelector::new().backend_name("winit".into()).renderer_name("femtovg-wgpu".into())
        .with_winit_event_loop_builder(builder).select().unwrap();
    let w = MainWindow::new().unwrap();
    let root = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let endpoint = format!("http://{}", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        for (idx, model) in ["one", "one", "two"].iter().enumerate() {
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let mut reader = BufReader::new(&stream);
            let headers: Vec<_> = reader.by_ref().lines().map(Result::unwrap).take_while(|s| !s.is_empty()).collect();
            let n = headers.iter().find_map(|h| h.to_lowercase().strip_prefix("content-length: ").and_then(|s| s.parse().ok())).unwrap();
            let mut bytes = vec![0; n]; reader.read_exact(&mut bytes).unwrap();
            let json: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(json["model"], *model);
            let messages = json["messages"].as_array().unwrap();
            assert_eq!(messages[0]["content"], "第一问");
            assert_eq!(messages.len(), if idx == 2 { 3 } else { 1 });
            if idx == 2 {
                assert_eq!(messages[1]["content"], "第一答");
                assert_eq!(messages[2]["content"], "第二问");
            }
            let (status, body) = match idx {
                0 => (429, "{}"),
                1 => (200, r#"{"choices":[{"message":{"content":"第一答"}}]}"#),
                _ => (200, r#"{"choices":[{"message":{"content":"第二答"}}]}"#),
            };
            write!(stream,"HTTP/1.1 {status} Test\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
        }
    });
    let mut store = Store::default();
    store.save_profile(None, "test".into(), ModelPreferences { endpoint, models: vec!["one".into(),"two".into()], ..Default::default() });
    let portable = Portable::from_exe(&root.path().join("dewdrop.exe")).unwrap();
    let a = Rc::new(App { window: w.as_weak(), notice_timer: Default::default(), data: RefCell::new(store),
        portable, keys: Default::default(), chat: Default::default(), sessions: Default::default(),
        resources: Default::default(), wizard: Default::default(), history_state: Default::default() });
    connect(&w, &a);
    let wait = || {
        let started = Instant::now();
        let timer = slint::Timer::default();
        let waiting = a.clone();
        timer.start(slint::TimerMode::Repeated, Duration::from_millis(10), move || {
            if waiting.chat.busy.borrow().is_empty() || started.elapsed() > Duration::from_secs(8) {
                let _ = slint::quit_event_loop();
            }
        });
        slint::run_event_loop_until_quit().unwrap();
        assert!(a.chat.busy.borrow().is_empty());
    };
    w.invoke_quick_chat();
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
    wait();
    let (saved, errors) = a.portable.load_sessions();
    assert_eq!(errors, 0);
    assert!(saved[other.as_str()].messages.is_empty());
    let session = &saved[id.as_str()];
    assert_eq!(session.messages.len(), 4);
    assert_eq!(session.messages.last().unwrap().content, "第二答");
    assert_eq!(session.chat_model.as_ref().unwrap().model, "two");
    server.join().unwrap();
}

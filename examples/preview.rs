//! Render the empty workspace at a given logical size, without touching user data.
use slint::{ComponentHandle, LogicalSize, Timer};
use std::{env, fs::File, io::BufWriter, time::Duration};
slint::include_modules!();
#[path = "../src/desktop.rs"]
mod desktop;
#[path = "../src/notices.rs"]
mod notices;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = env::args().skip(1);
    let filename = args
        .next()
        .expect("usage: preview OUTPUT.png [WIDTH HEIGHT]");
    let width = args.next().map(|v| v.parse()).transpose()?.unwrap_or(1240.);
    let height = args.next().map(|v| v.parse()).transpose()?.unwrap_or(780.);
    desktop::configure()?;
    let ui = MainWindow::new()?;
    ui.set_custom_titlebar(cfg!(target_os = "windows"));
    let screen = args.next();
    if matches!(
        screen.as_deref(),
        Some("settings" | "model-editor" | "compression" | "about" | "credits")
    ) {
        let s = ui.global::<SettingsState>();
        s.set_version(env!("CARGO_PKG_VERSION").into());
        s.set_editing(screen.as_deref() == Some("model-editor"));
        if screen.as_deref() == Some("settings") {
            let rows = args
                .by_ref()
                .enumerate()
                .map(|(i, name)| ProfileRow {
                    key: i.to_string().into(),
                    name: name.into(),
                    ..Default::default()
                })
                .collect::<Vec<_>>();
            s.set_profiles(slint::ModelRc::new(slint::VecModel::from(rows)));
        }
        s.set_compression_percent(80.);
        s.set_compression_prompt(
            "请保留关键事实、人物关系和未解决情节，不要补写玩家的行动或想法。".into(),
        );
        s.set_draft(Preferences {
            endpoint: "https://api.openai.com/v1".into(),
            temperature: 0.7,
            top_p: 0.9,
            context: "1000000".into(),
            max_tokens: "10240".into(),
            ..Default::default()
        });
        notices::connect(&ui);
        s.set_tab(match screen.as_deref() {
            Some("about") => 1,
            Some("credits") => 2,
            Some("compression") => 4,
            _ => 0,
        });
        ui.set_page(3);
    }
    if screen.as_deref() == Some("resources") {
        let groups = [
            (
                "世界书",
                "雾港",
                "雾港.json",
                "灯塔的蓝色灯光代表航道畅通。",
            ),
            ("角色卡", "林澈", "修表匠.json", "旧车站旁的钟表铺主人。"),
            (
                "补充卡",
                "冬季封航",
                "封航.json",
                "东码头浮桥结冰，渡船从西码头出发。",
            ),
        ]
        .into_iter()
        .map(|(group, title, filename, summary)| ResourceGroup {
            title: group.into(),
            items: slint::ModelRc::new(slint::VecModel::from(vec![ResourceItem {
                title: title.into(),
                filename: filename.into(),
                summary: summary.into(),
            }])),
        })
        .collect::<Vec<_>>();
        ui.set_resources(slint::ModelRc::new(slint::VecModel::from(groups)));
        ui.set_page(2);
    }
    if matches!(
        screen.as_deref(),
        Some("chat" | "chat-stopped" | "chat-busy")
    ) {
        ui.set_chat_stopped(screen.as_deref() == Some("chat-stopped"));
        ui.set_chat_busy(screen.as_deref() == Some("chat-busy"));
        ui.set_session_title("对话".into());
        let label = "本地服务 · chat-model";
        ui.set_chat_models(slint::ModelRc::new(slint::VecModel::from(vec![
            label.into(),
        ])));
        ui.set_chat_index(0);
        let rows = args
            .by_ref()
            .enumerate()
            .map(|(i, body)| ChatRow {
                speaker: (if i % 2 == 0 { "我" } else { label }).into(),
                body: body.into(),
                player: i % 2 == 0,
                ..Default::default()
            })
            .collect::<Vec<_>>();
        ui.set_chat_rows(slint::ModelRc::new(slint::VecModel::from(rows)));
        ui.set_page(4);
    }
    if matches!(
        screen.as_deref(),
        Some("wizard" | "world" | "character" | "addon")
    ) {
        ui.set_page(1);
        ui.set_picker_kind(match screen.as_deref() {
            Some("world") => 0,
            Some("character") => 1,
            Some("addon") => 2,
            _ => -1,
        });
        let rows = args
            .enumerate()
            .map(|(index, name)| PickerItem {
                key: format!("card-{}.json", index + 1).into(),
                title: name.into(),
                selected: index == 0,
            })
            .collect::<Vec<_>>();
        ui.set_picker_count(i32::from(!rows.is_empty()));
        ui.set_picker_items(slint::ModelRc::new(slint::VecModel::from(rows)));
    }
    ui.window().set_size(LogicalSize::new(width, height));
    let weak = ui.as_weak();
    Timer::single_shot(Duration::from_millis(650), move || {
        let pixels = weak
            .unwrap()
            .window()
            .take_snapshot()
            .expect("render preview");
        let mut encoder = png::Encoder::new(
            BufWriter::new(File::create(filename).unwrap()),
            pixels.width(),
            pixels.height(),
        );
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder
            .write_header()
            .unwrap()
            .write_image_data(pixels.as_bytes())
            .unwrap();
        slint::quit_event_loop().unwrap();
    });
    ui.run()?;
    Ok(())
}

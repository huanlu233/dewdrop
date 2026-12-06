use crate::{MainWindow, SettingsState};
use semver::Version;
use serde::Deserialize;
use slint::ComponentHandle;
use std::process::Stdio;
use url::Url;

const SOURCE: &str = "https://raw.githubusercontent.com/huanlu233/dewdrop/main/update.json";
// Increment this integer for each release. It is independent of the display version.
const CURRENT_UPDATE_ID: u64 = 200;

#[derive(Deserialize)]
struct Update {
    id: u64,
    version: String,
}

fn update_status(body: &[u8], current_id: u64) -> Result<String, &'static str> {
    let update: Update = serde_json::from_slice(body).map_err(|_| "更新信息格式无效")?;
    let version = Version::parse(&update.version).map_err(|_| "更新信息中的版本号无效")?;
    if update.id == 0 {
        return Err("更新检测 ID 必须是正整数");
    }
    Ok(if update.id > current_id {
        format!("发现新版本 {version}")
    } else {
        "当前已是最新版本".to_owned()
    })
}

fn check(address: &str) -> Result<String, &'static str> {
    let url = Url::parse(address).map_err(|_| "更新服务地址无效")?;
    if url.scheme() != "https"
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("更新服务需要有效的 HTTPS 地址");
    }
    let reply = super::system_curl()?
        .args([
            "-q",
            "--silent",
            "--globoff",
            "--proto",
            "=https",
            "--connect-timeout",
            "5",
            "--max-time",
            "12",
            "--max-filesize",
            "65536",
            "--header",
            "Cache-Control: no-cache",
            "--write-out",
            "\n%{http_code}",
            "--url",
            url.as_str(),
        ])
        .stdin(Stdio::null())
        .output()
        .map_err(|_| "无法启动更新检查")?;
    if !reply.status.success() {
        return Err("无法连接更新服务，请稍后重试");
    }
    let end = reply
        .stdout
        .strip_suffix(b"\n200")
        .ok_or("更新服务未返回成功响应")?;
    update_status(end, CURRENT_UPDATE_ID)
}

pub(super) fn connect(window: &MainWindow) {
    let weak = window.as_weak();
    window.global::<SettingsState>().on_check_update(move || {
        let Some(window) = weak.upgrade() else { return };
        let state = window.global::<SettingsState>();
        if state.get_update_busy() {
            return;
        }
        state.set_update_busy(true);
        state.set_update_status("正在获取版本信息…".into());
        let weak = window.as_weak();
        std::thread::spawn(move || {
            let result = check(SOURCE).unwrap_or_else(str::to_owned);
            let _ = weak.upgrade_in_event_loop(move |window| {
                let state = window.global::<SettingsState>();
                state.set_update_busy(false);
                state.set_update_status(result.into());
            });
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn integer_update_ids_control_version_comparison() {
        assert_eq!(
            update_status(br#"{"id":201,"version":"0.2.1"}"#, 200),
            Ok("发现新版本 0.2.1".into())
        );
        assert_eq!(
            update_status(br#"{"id":200,"version":"0.2.0"}"#, 200),
            Ok("当前已是最新版本".into())
        );
        assert_eq!(
            update_status(br#"{"id":199,"version":"0.3.0"}"#, 200),
            Ok("当前已是最新版本".into())
        );
        for body in [
            br#"{"id":"201","version":"0.2.1"}"#.as_slice(),
            br#"{"id":0,"version":"0.2.1"}"#,
            br#"{"id":201,"version":"invalid"}"#,
            b"{}",
        ] {
            assert!(update_status(body, 200).is_err());
        }
    }
}

use crate::{MainWindow, SettingsState};
use semver::Version;
use serde::Deserialize;
use slint::ComponentHandle;
use std::process::Stdio;
use url::Url;

const SOURCE: Option<&str> = option_env!("DEWDROP_UPDATE_URL");

#[derive(Deserialize)]
struct Release { version: String }

fn release_status(body: &[u8], current: &Version) -> Result<String, &'static str> {
    let release: Release = serde_json::from_slice(body).map_err(|_| "更新信息格式无效")?;
    let available = Version::parse(&release.version).map_err(|_| "更新信息中的版本号无效")?;
    Ok(if available.cmp_precedence(current).is_gt() {
        format!("发现新版本 {available}")
    } else {
        "当前已是最新版本".to_owned()
    })
}

fn check(address: &str) -> Result<String, &'static str> {
    let url = Url::parse(address).map_err(|_| "更新服务地址无效")?;
    if url.scheme() != "https" || url.host().is_none() || !url.username().is_empty() || url.password().is_some() {
        return Err("更新服务需要有效的 HTTPS 地址");
    }
    let reply = super::system_curl()?.args(["-q", "--silent", "--globoff", "--proto", "=https",
        "--connect-timeout", "5", "--max-time", "12", "--max-filesize", "65536",
        "--write-out", "\n%{http_code}", "--url", url.as_str()])
        .stdin(Stdio::null()).output().map_err(|_| "无法启动更新检查")?;
    if !reply.status.success() { return Err("无法连接更新服务，请稍后重试"); }
    let end = reply.stdout.strip_suffix(b"\n200").ok_or("更新服务未返回成功响应")?;
    release_status(end, &Version::parse(env!("CARGO_PKG_VERSION")).expect("Cargo package version"))
}

pub(super) fn connect(window: &MainWindow) {
    let weak = window.as_weak();
    window.global::<SettingsState>().on_check_update(move || {
        let Some(window) = weak.upgrade() else { return };
        let state = window.global::<SettingsState>();
        if state.get_update_busy() { return; }
        let Some(address) = SOURCE.filter(|s| !s.is_empty()) else {
            state.set_update_status("更新服务尚未配置".into());
            window.invoke_notify("更新服务尚未配置，暂时无法检查新版本".into());
            return;
        };
        state.set_update_busy(true);
        state.set_update_status("正在获取版本信息…".into());
        let weak = window.as_weak();
        std::thread::spawn(move || {
            let result = check(address).unwrap_or_else(str::to_owned);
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
    fn version_results_require_a_valid_release() {
        let current = Version::parse("0.9.0").unwrap();
        for (body, expected) in [
            (r#"{"version":"0.10.0"}"#, "发现新版本 0.10.0"),
            (r#"{"version":"0.9.0+build.5"}"#, "当前已是最新版本"),
            (r#"{"version":"0.9.0-beta.1"}"#, "当前已是最新版本"),
        ] { assert_eq!(release_status(body.as_bytes(), &current), Ok(expected.to_owned())); }
        for body in ["{}", r#"{"version":"invalid"}"#, "<html>"] {
            assert!(release_status(body.as_bytes(), &current).is_err());
        }
    }
}

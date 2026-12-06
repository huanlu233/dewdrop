use crate::settings::system_curl;
use std::{
    io::Write,
    process::{Child, Stdio},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
};
use url::Url;

pub(crate) struct Reply {
    pub status: u16,
    pub body: Vec<u8>,
}

pub(crate) fn revocation_unavailable(diag: &str) -> bool {
    [
        "crypt_e_revocation_offline",
        "0x80092013",
        "crypt_e_no_revocation_check",
        "0x80092012",
    ]
    .iter()
    .any(|s| diag.contains(s))
}

pub(crate) fn tls_error(code: i32, diag: &str) -> String {
    // Only show known reasons. Raw curl output can contain private endpoint details.
    let has = |codes: &[&str]| codes.iter().any(|s| diag.contains(s));
    let reason = if has(&[
        "cert_e_revoked",
        "crypt_e_revoked",
        "0x800b010c",
        "0x80092010",
        "certificate revoked",
    ]) {
        "服务端证书已被吊销"
    } else if has(&[
        "cert_e_cn_no_match",
        "sec_e_wrong_principal",
        "0x800b010f",
        "0x80090322",
        "subject name does not match",
        "subject alternative certificate",
    ]) {
        "证书与端点域名不匹配，请核对地址"
    } else if has(&[
        "cert_e_expired",
        "sec_e_cert_expired",
        "0x800b0101",
        "0x80090328",
        "certificate has expired",
        "not yet valid",
    ]) {
        "证书不在有效期内，请核对系统时间"
    } else if has(&[
        "cert_e_untrustedroot",
        "sec_e_untrusted_root",
        "cert_e_chaining",
        "0x800b0109",
        "0x80090325",
        "0x800b010a",
        "self-signed",
        "unable to get local issuer",
    ]) {
        "无法建立受信任的证书链，请检查服务端证书链或本机受信任根证书"
    } else if revocation_unavailable(diag) {
        "无法获取证书吊销状态"
    } else if code == 77 {
        "无法读取本机 CA 证书"
    } else if code == 60 {
        "服务端证书未通过验证"
    } else {
        "TLS 握手失败，请检查中转端点和代理的 TLS 配置"
    };
    format!("{reason}（curl {code}）")
}

pub(crate) fn get(url: &Url, provider: i32, secret: &str) -> Result<Reply, String> {
    request(url, provider, secret, None)
}

pub(crate) fn request(
    url: &Url,
    provider: i32,
    secret: &str,
    body: Option<&str>,
) -> Result<Reply, String> {
    let config = request_config(provider, secret, body)?;
    let timeout = if body.is_some() { "120" } else { "15" };
    let out = send_request(url, &config, timeout, &[])?;
    #[cfg(windows)]
    let out = if url.scheme() == "https"
        && matches!(out.status.code(), Some(35 | 60))
        && revocation_unavailable(&String::from_utf8_lossy(&out.stderr).to_ascii_lowercase())
    {
        send_request(url, &config, timeout, &["--ssl-revoke-best-effort"])?
    } else {
        out
    };
    read_reply(out)
}

fn request_config(provider: i32, secret: &str, body: Option<&str>) -> Result<String, String> {
    let secret = secret.trim();
    if !secret.bytes().all(|b| (0x21..0x7f).contains(&b)) {
        return Err("密钥包含空格或无效字符".into());
    }
    let mut headers = String::from(if body.is_some() {
        "Accept: text/event-stream, application/json\n"
    } else {
        "Accept: application/json\n"
    });
    if provider == 1 {
        headers.push_str("anthropic-version: 2023-06-01\n");
    }
    if !secret.is_empty() {
        headers += &match provider {
            1 => format!("x-api-key: {secret}\n"),
            2 => format!("x-goog-api-key: {secret}\n"),
            _ => format!("Authorization: Bearer {secret}\n"),
        };
    }
    // Keep credentials and conversation text off the process command line.
    let mut config = String::new();
    for header in headers.lines() {
        config_option(&mut config, "header", header);
    }
    if let Some(json) = body {
        config_option(&mut config, "header", "Content-Type: application/json");
        config_option(&mut config, "data-binary", json);
    }
    Ok(config)
}

fn config_option(config: &mut String, name: &str, value: &str) {
    config.push_str(name);
    config.push_str(" = \"");
    for c in value.chars() {
        match c {
            '\\' => config.push_str("\\\\"),
            '"' => config.push_str("\\\""),
            '\n' => config.push_str("\\n"),
            '\r' => config.push_str("\\r"),
            '\t' => config.push_str("\\t"),
            _ => config.push(c),
        }
    }
    config.push_str("\"\n");
}

fn command(url: &Url, timeout: &str) -> Result<std::process::Command, String> {
    let mut cmd = system_curl()?;
    if url.host_str().is_some_and(|h| {
        h.eq_ignore_ascii_case("localhost")
            || h.trim_matches(['[', ']'])
                .parse::<std::net::IpAddr>()
                .is_ok_and(|ip| ip.is_loopback())
    }) {
        cmd.args(["--disable", "--noproxy", "*"]);
    } else {
        cmd.arg("--disable");
    }
    cmd.args([
        "--silent",
        "--show-error",
        "--globoff",
        "--proto",
        "=http,https",
        "--compressed",
        "--connect-timeout",
        "6",
        "--max-time",
        timeout,
        "--config",
        "-",
        "--url",
        url.as_str(),
    ]);
    Ok(cmd)
}

fn send_request(
    url: &Url,
    config: &str,
    timeout: &str,
    extra: &[&str],
) -> Result<std::process::Output, String> {
    let mut cmd = command(url, timeout)?;
    cmd.args(extra)
        .args(["--max-filesize", "4194304", "--write-out", "\n%{http_code}"]);
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|_| "无法启动系统 curl，请检查是否已安装")?;
    let sent = child.stdin.take().unwrap().write_all(config.as_bytes());
    let out = child.wait_with_output().map_err(|_| "未能读取端点响应")?;
    if out.status.success() {
        sent.map_err(|_| "未能发送请求")?;
    }
    Ok(out)
}

#[derive(Default)]
pub struct Cancellation {
    stopped: AtomicBool,
    child: Mutex<Option<Child>>,
}

impl Cancellation {
    pub fn stopped(&self) -> bool {
        self.stopped.load(Ordering::Acquire)
    }

    pub fn stop(&self) {
        self.stopped.store(true, Ordering::Release);
        if let Some(child) = self.child.lock().unwrap().as_mut() {
            let _ = child.kill();
        }
    }
}

// Read stdout while curl is running; only retry an offline revocation check before any response.
pub fn stream<T>(
    url: &Url,
    provider: i32,
    key: &str,
    body: &str,
    cancel: &Cancellation,
    mut consume: impl FnMut(&mut dyn std::io::BufRead) -> Result<T, String>,
) -> Result<T, String> {
    use std::io::{BufRead, BufReader, Read};
    let config = request_config(provider, key, Some(body))?;
    for attempt in 0..2 {
        let mut active = cancel.child.lock().unwrap();
        if cancel.stopped() {
            return Err("已停止回复".into());
        }
        let mut cmd = command(url, "300")?;
        if attempt == 1 {
            cmd.arg("--ssl-revoke-best-effort");
        }
        let mut child = cmd
            .args([
                "--max-filesize",
                "16777216",
                "--no-buffer",
                "--include",
                "--suppress-connect-headers",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| "无法启动系统 curl")?;
        let mut stdin = child.stdin.take().unwrap();
        let mut input = BufReader::new(child.stdout.take().unwrap().take(16 * 1024 * 1024 + 1));
        let mut stderr = child.stderr.take().unwrap();
        *active = Some(child);
        drop(active);
        let sent = stdin.write_all(config.as_bytes());
        drop(stdin);
        let mut started = false;
        let result = (|| {
            loop {
                let mut line = String::new();
                input.read_line(&mut line).map_err(|_| "无法读取响应头")?;
                if line.is_empty() {
                    return Err("未收到服务端响应".into());
                }
                started = true;
                let code = line
                    .split_whitespace()
                    .nth(1)
                    .and_then(|s| s.parse::<u16>().ok())
                    .ok_or("HTTP 状态无效")?;
                loop {
                    let mut bytes = Vec::new();
                    if input
                        .read_until(b'\n', &mut bytes)
                        .map_err(|_| "响应头不完整")?
                        == 0
                    {
                        return Err("响应头不完整".into());
                    }
                    if bytes == b"\r\n" || bytes == b"\n" {
                        break;
                    }
                }
                if (100..200).contains(&code) {
                    continue;
                }
                check_status(
                    &Reply {
                        status: code,
                        body: vec![],
                    },
                    url.path(),
                )?;
                break;
            }
            consume(&mut input)
        })();
        let too_large = input.get_ref().limit() == 0;
        drop(input);
        if started && (result.is_err() || too_large) {
            if let Some(child) = cancel.child.lock().unwrap().as_mut() {
                let _ = child.kill();
            }
        }
        let mut diagnostic = Vec::new();
        let read = stderr.read_to_end(&mut diagnostic);
        let mut child = cancel.child.lock().unwrap().take().unwrap();
        let status = child.wait().map_err(|_| "未能结束流式请求")?;
        if cancel.stopped() {
            return Err("已停止回复".into());
        }
        read.map_err(|_| "未能读取端点响应")?;
        let out = std::process::Output {
            status,
            stderr: diagnostic,
            stdout: Vec::new(),
        };
        if too_large {
            return Err("流式响应超过大小限制".into());
        }
        if started && result.is_err() {
            return result;
        }
        if !out.status.success() {
            if cfg!(windows)
                && !started
                && attempt == 0
                && url.scheme() == "https"
                && matches!(out.status.code(), Some(35 | 60))
                && revocation_unavailable(
                    &String::from_utf8_lossy(&out.stderr).to_ascii_lowercase(),
                )
            {
                continue;
            }
            return Err(read_reply(out)
                .err()
                .unwrap_or_else(|| "网络请求失败".into()));
        }
        sent.map_err(|_| "未能发送请求")?;
        return result;
    }
    Err("未能建立连接".into())
}

fn read_reply(out: std::process::Output) -> Result<Reply, String> {
    if !out.status.success() {
        return Err(match out.status.code() {
            Some(5) => "无法解析代理服务器，请检查代理设置",
            Some(6) => "无法解析端点域名，请检查地址或 DNS",
            Some(7) => "无法连接服务，请检查地址、端口和服务是否启动",
            Some(28) => "请求超时，请检查网络、代理或服务状态",
            Some(code @ (35 | 60 | 77)) => {
                return Err(tls_error(
                    code,
                    &String::from_utf8_lossy(&out.stderr).to_ascii_lowercase(),
                ));
            }
            Some(63) => "端点返回的数据超过大小限制",
            Some(code) => return Err(format!("网络请求失败（curl {code}）")),
            None => "请求进程已中断",
        }
        .into());
    }
    let mut body = out.stdout;
    let end = body
        .iter()
        .rposition(|&b| b == b'\n')
        .ok_or("缺少 HTTP 状态码")?;
    let status = std::str::from_utf8(&body[end + 1..])
        .ok()
        .and_then(|s| s.trim().parse().ok())
        .ok_or("HTTP 状态码无效")?;
    body.truncate(end);
    Ok(Reply { status, body })
}

pub(crate) fn check_status(reply: &Reply, path: &str) -> Result<(), String> {
    let reason = match reply.status {
        200..=299 => return Ok(()),
        301..=399 => "服务返回重定向，请填写最终 API 地址",
        401 => "认证失败，请检查或重新输入密钥",
        403 => "访问被拒绝，请检查密钥权限或服务访问限制",
        404 => return Err(format!("HTTP 404：未找到 {path}，请核对 API 地址")),
        429 => "请求受限，请检查配额或稍后重试",
        500..=599 => "服务端出错，请稍后重试",
        _ => "请求未成功，请核对地址和协议",
    };
    Err(format!("HTTP {}：{reason}", reply.status))
}

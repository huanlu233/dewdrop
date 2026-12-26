#![windows_subsystem = "windows"]
use nsh_platform_windows::{AppOptions, AppSource, AssetBase, Bundle, Limits};
use std::process::ExitCode;

fn launch() -> Result<ExitCode, Box<dyn std::error::Error>> {
    let exe = std::env::current_exe()?;
    let root = exe.parent().ok_or("Missing application directory")?;
    let assets = root.join("nsh");
    let info: serde_json::Value = serde_json::from_slice(&std::fs::read(assets.join("app.json"))?)?;
    // SAFETY: Load only the trusted bytecode shipped in this application's package.
    let mut bundle = unsafe { Bundle::read_trusted(&assets.join("bundle.nshc"))? };
    // NSH defaults to the bytecode folder. Relative FS grants should follow the EXE.
    bundle.system_paths.plugin_dir = Some(root.to_owned());
    let options = AppOptions {
        app_id: info["id"]
            .as_str()
            .ok_or("Missing application ID")?
            .to_owned(),
        title: "Dewdrop".into(),
        asset_base: Some(AssetBase::Directory(assets.join("assets"))),
        icon: Some(assets.join("icon.ico")),
        limits: Limits::standalone(),
        single_instance: true,
        ..AppOptions::default()
    };
    use nsh_base::parts::{Part, core, overlays, select};
    nsh_platform_windows::set_ui_sets(vec![
        nsh_base::registry_of([core as Part, overlays as Part, select as Part]),
        dewdrop_storage::registry(),
    ]);
    Ok(nsh_platform_windows::run_app(
        AppSource::Bundle(bundle),
        options,
    ))
}

fn main() -> ExitCode {
    launch().unwrap_or_else(|error| {
        nsh_platform_windows::fatal_error(&format!("Dewdrop 启动失败：{error}"));
        ExitCode::FAILURE
    })
}

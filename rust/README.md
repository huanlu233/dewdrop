# Rust 与存储测试

`storage/` 直接依赖 `rusqlite` 的 `bundled` 功能。NSH 模块只接受限定的目录、操作名和绑定参数。每个批次在独立的工作线程任务内打开连接、执行事务、提交或回滚、关闭连接。Android 另存为通过系统的 CREATE_DOCUMENT 获取指定文档的写入权限。Windows 使用 NSH 的 FileDialog，读取文档使用 Picker。

`windows/` 是便携版启动程序。它将相对文件权限锚定在 EXE 旁，注册应用使用的 NSH UI 组件和存储模块。Windows 每个应用 ID 只运行一个实例。再次启动时，主窗口通过 `reopen` 恢复并获得焦点。NSH 0.11.0 在最后一个窗口关闭时需要 `capabilities.application` 才能退出进程并释放单实例占用。Android 的原生宿主由 `typescript/nsh.json` 中的路径依赖生成。

## 自动测试

在仓库根目录执行，使用与 Cargo 依赖一致的 NSH 0.11.0。若先前已将此版本解压到项目暂存目录，可在 PowerShell 当前会话执行 `$env:Path = "$PWD\typescript\target\tooling\nsh\nsh\bin;$env:Path"`。不需要覆盖系统其他版本。

```powershell
foreach ($crate in 'storage','windows') {
    $manifest = "rust/$crate/Cargo.toml"
    cargo fmt --manifest-path $manifest --check
    cargo clippy --locked --manifest-path $manifest --all-targets -- -D warnings
    cargo test --locked --manifest-path $manifest
}
Set-Location typescript
nsh check
nsh test
```

原 JSON 格式测试继续检查 NSH Storage 的键和值。`tests/PersistenceHarness.tsx` 使用同一组页面业务函数运行两种后端，SQLite 用独立的测试目录。迁移测试额外模拟了临时库内容变化、中断和显式恢复。Rust 测试使用临时目录、真实外键和 SQLite 页数上限。

## Windows

在 `typescript/` 执行。使用干净的演练目录，不要将测试程序拷贝到真实数据旁。

```powershell
.\package-windows.ps1 -Rehearsal
.\tests\verify-packages.ps1
nsh package tests/DeviceProbe.tsx --target windows --id com.example.dewdrop.storageprobe --out "$PWD/target/probe-windows"
.\tests\verify-probe.ps1
.\package-windows.ps1 -ReuseHost
.\tests\verify-packages.ps1 -Standard
```

验证脚本需要可交互的 Windows 桌面。普通包和演练包都要检查 ZIP 内容、应用 ID 和宿主哈希。脚本给新解压的测试副本设置独立 ID，保留演练包的 `.rehearsal` 后缀，从另一工作目录启动。它会最小化主窗口，再次启动并确认原窗口恢复，依次验证自绘关闭按钮和系统关闭请求。每次关闭后进程都必须自行退出并返回 0。

普通包重启后应保留测试 JSON。演练包会对比原文件和迁移副本，随后故意损坏测试 JSON 并移开切换标记，验证重启时能从 SQLite 补全标记且数据库内容不变。设备探针会从隔离目录多次启动并在系统对话框中选择生成的样本文件。NSH 在同一项目中共用临时图标和宿主构建目录，打包命令需依次执行。

## Android

使用装有 x86_64 镜像的测试模拟器和独立包 ID。安装对应 Rust 目标，准备 SDK、NDK、JDK 及 libclang。Windows 的 NDK 可按下例为 bindgen 指定头文件位置，版本号应匹配实际 NDK。

```powershell
$llvm = "$env:ANDROID_NDK_HOME\toolchains\llvm\prebuilt\windows-x86_64"
$env:BINDGEN_EXTRA_CLANG_ARGS_x86_64_linux_android = "--target=x86_64-linux-android26 --sysroot=`"$llvm\sysroot`" -isystem `"$llvm\lib\clang\19\include`""
nsh package tests/DeviceProbe.tsx --target android --abi x86_64 --id com.example.dewdrop.storageprobe --out "$PWD/target/probe-android"
nsh package App.tsx --target android --abi x86_64 --id com.example.dewdrop.rehearsal --out "$PWD/target/android-rehearsal"
```

在全新的测试模拟器安装探针 APK，连续三次冷启动，依次应看到 `ROLLBACK_OK`、`REOPEN_OK`、`TURN_OK`。每次启动会核对应用私有目录和新库状态。选择 Save，在系统文档界面保存测试文件，返回后选择 Read 并选取同一文件，检查 `SAVE_OK`、`READ_OK`。另行安装演练 APK 验证 Android 入口。Windows 手机预览包仅验证手机界面。

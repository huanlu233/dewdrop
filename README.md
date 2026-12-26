# Dewdrop

桌面端与移动端界面使用 TypeScript 和 NSH 0.11.0 构建。Windows 便携版通过 Rust 启动。参见[设计实现核对表](Dewdrop-实现核对.md)。

## 目录

- `typescript/` 是 TypeScript 应用边界，独立保存入口、NSH 配置、测试和构建输出。
- `typescript/shared/` 保存跨端数据类型、存储、模型/API、设置注册表、通用界面与主题。
- `typescript/desktop/` 保存桌面窗口、导航、设置、仓库和对话页面。
- `typescript/mobile/` 保存手机导航、设置、仓库和对话页面，界面与桌面实现分离。
- `typescript/assets/` 保存 SVG 图标等应用资源。
- `typescript/tests/` 保存存储、模型 API、设置、仓库、新建对话及桌面/手机回归测试。
- `rust/storage/` 使用 `rusqlite` 和随包编译的 SQLite，提供跨端事务、迁移及恢复。
- `rust/windows/` 保存 Windows 启动程序，用 EXE 所在目录定位便携数据，不受启动工作目录影响。

## 功能模块

- 卡片仓库可导入 JSON、角色卡 PNG、Markdown 和 TXT，按分类检索、查看、复制 JSON 导出并确认删除。
- 新建对话使用仓库卡片或数据包卡片创建快照，仓库后续变更不会改写已有对话。
- 对话、模型选择、消息与未发送草稿持久化。第 5 阶段回归通过前，普通包沿用 Windows 便携 JSON 或手机平台存储。独立演练包在首次启动时迁移到 SQLite。遇到已切换的数据库或标记时，发行版只使用 SQLite。聊天上下文按官方提示词、角色卡、世界书、补充卡的顺序组装。
- 设置包含“模型与 API”“对话与输出”“本机数据”和“关于 Dewdrop”，电脑与手机分别渲染，并按 Stitch 的桌面和手机稿布局。
- “模型与 API”支持多项 OpenAI 兼容配置、上游模型发现、模型筛选与多选、手动填写模型 ID、测试连接、编辑、切换默认配置和删除。仅显示服务响应提供的上下文及输出上限。
- API Key 以本机 AES-GCM 加密存储。加密密钥也保存在同一应用存储中，因此能读取应用数据或运行进程的人仍可能取得 API Key。
- “对话与输出”持久化流式响应及自动标题偏好。“本机数据”清空全部活动和归档对话、草稿，同时保留仓库卡片、偏好和模型配置。
- 设置菜单通过 `registerSettingsMenu` 与 `registerSettingsPage` 动态注册，可为已有菜单增加子页面。
- 聊天输入区的「＋」通过 `registerConversationExtension` 加载扩展。未注册工具时该按钮不可用。
- 点击输入区右下角的模型与强度按钮，在桌面浮层或手机底部面板调整思考强度。点击面板中的模型名切换配置，未配置时可以进入设置。
- 思考强度提供关、低、中、高，默认高。请求的 `reasoning_effort` 分别为 `none`、`low`、`medium`、`high`，上游服务需要支持相应档位。

## 构建

使用与 Cargo 锁文件一致的 NSH CLI 0.11.0。先用 `nsh --version` 核对版本。在 `typescript/` 目录中运行 `nsh check` 检查类型，运行 `nsh test` 执行全部自动化测试。

```powershell
.\package-windows.ps1
.\package-windows.ps1 -Rehearsal
nsh package App.tsx --target android --abi arm64-v8a --out "$PWD/target/android"
nsh package App.tsx --target android --abi x86_64 --id com.example.dewdrop.rehearsal --out "$PWD/target/android-rehearsal"
```

Windows 打包需要 Rust、MSVC 和 Windows SDK。脚本负责嵌入图标和替换 NSH 默认启动程序。桌面和手机 Windows 预览包分别在 `typescript/target/pkg-desktop/dewdrop.zip` 和 `typescript/target/pkg-mobile-preview/dewdrop.zip`。Android 原生构建需要 JDK、Android SDK 和 NDK、对应的 Rust 目标及 libclang，设置 `ANDROID_HOME`、`ANDROID_NDK_HOME`、`LIBCLANG_PATH`。使用 `App.tsx` 进入 Android 手机界面。

仅更改 TypeScript 界面时，可在已有完整构建的基础上运行 `.\package-windows.ps1 -ReuseHost`。它复用本机上次编译的 Windows 启动程序并重新打包应用资源。已运行的窗口需要重启才能加载新资源。修改 Rust 或图标后应重新执行完整构建。

解压到有写入权限的目录，保留 EXE 和 nsh 文件夹。请在清理 target 前退出应用，备份 EXE 同级的 `dewdrop-data.json`、`dewdrop.sqlite3*`、`dewdrop.active` 和 `dewdrop.recovery*`。本地数据文件包含敏感信息，分发时只分享脚本生成的干净 ZIP。

## 存储演练与恢复

演练包使用独立的应用 ID 和输出目录（Windows 为 `pkg-desktop-rehearsal`、`pkg-mobile-preview-rehearsal`）。只在新目录或测试模拟器使用虚构数据和测试副本。Windows 优先从 EXE 旁的 `dewdrop-data.json` 读取，否则从本应用的 NSH Storage 读取。Android 使用应用私有目录。初始化前保留旧键值副本，优先校验 `dewdrop.storage.v1`，缺失时识别 `dewdrop.data.v1`。

切换前中断可以重新启动。存在错误时先检查提示和保留的来源，只有校验完整的旧数据才允许继续使用。切换后同时使用 `dewdrop.sqlite3` 和 `dewdrop.active` 识别已完成的迁移。不要单独删除数据库或标记。新库不可用时可重试，若存在迁移副本，可核对时间、确认恢复。恢复保留故障库及其日志到独立的 `dewdrop.recovery-*` 目录。迁移副本不含后续更改。空来源不创建可恢复副本。

清空聊天会清理活动和归档对话、消息、草稿、快照和迁移副本。只清理与迁移副本仍然匹配的便携文件或平台键值中的可识别对话。后来更改的文件、隔离的故障库、无法解析的损坏文件和用户另存的文档由用户保管，不会自动导入。恢复副本和数据库均含本机解密材料，应按敏感数据保管。回退代码不会回退用户数据，旧程序无法读取 SQLite 中的新写入。

测试命令与设备演练见 [Rust 与存储测试](rust/README.md)。

## 设置页扩展

设置模块在 `typescript/shared/settingsModules.ts` 注册。注册表和动态页面加载定义位于同目录的 `settingsRegistry.ts`。电脑和手机共用菜单定义，各自渲染平台页面。

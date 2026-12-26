# Dewdrop

桌面端与移动端界面使用 TypeScript 和 NSH 构建。Windows 便携版通过 Rust 启动。参见[设计实现核对表](Dewdrop-实现核对.md)。

## 目录

- `typescript/` 是 TypeScript 应用边界，独立保存入口、NSH 配置、测试和构建输出。
- `typescript/shared/` 保存跨端数据类型、存储、模型/API、设置注册表、通用界面与主题。
- `typescript/desktop/` 保存桌面窗口、导航、设置、仓库和对话页面。
- `typescript/mobile/` 保存手机导航、设置、仓库和对话页面，界面与桌面实现分离。
- `typescript/assets/` 保存 SVG 图标等应用资源。
- `typescript/tests/` 保存存储、模型 API、设置、仓库、新建对话及桌面/手机回归测试。
- `rust/windows/` 保存 Windows 启动程序，用 EXE 所在目录定位便携数据，不受启动工作目录影响。

## 功能模块

- 卡片仓库可导入 JSON、角色卡 PNG、Markdown 和 TXT，按分类检索、查看、复制 JSON 导出并确认删除。
- 新建对话使用仓库卡片或数据包卡片创建快照，仓库后续变更不会改写已有对话。
- 对话、模型选择、消息与未发送草稿持久化。Windows 发布版首次启动会把已有 NSH Storage 内容迁移到 `dewdrop-data.json`，文件位于 EXE 同目录，之后由该文件保存所有卡片、对话、模型与应用设置。开发版和手机继续使用平台本机存储。聊天上下文按官方提示词、角色卡、世界书、补充卡的顺序组装。
- 设置包含“模型与 API”“对话与输出”“本机数据”和“关于 Dewdrop”，电脑与手机分别渲染，并按 Stitch 的桌面和手机稿布局。
- “模型与 API”支持多项 OpenAI 兼容配置、上游模型发现、模型筛选与多选、手动填写模型 ID、测试连接、编辑、切换默认配置和删除。仅显示服务响应提供的上下文及输出上限。
- API Key 以本机 AES-GCM 加密存储。加密密钥也保存在同一应用存储中，因此能读取应用数据或运行进程的人仍可能取得 API Key。
- “对话与输出”持久化流式响应及自动标题偏好。“本机数据”清空全部活动和归档对话、草稿，同时保留仓库卡片、偏好和模型配置。
- 设置菜单通过 `registerSettingsMenu` 与 `registerSettingsPage` 动态注册，可为已有菜单增加子页面。
- 聊天输入区的「＋」通过 `registerConversationExtension` 加载扩展。未注册工具时该按钮不可用。
- 点击输入区右下角的模型与强度按钮，在桌面浮层或手机底部面板调整思考强度。点击面板中的模型名切换配置，未配置时可以进入设置。
- 思考强度提供关、低、中、高，默认高。请求的 `reasoning_effort` 分别为 `none`、`low`、`medium`、`high`，上游服务需要支持相应档位。

## 构建

在 `typescript/` 目录中运行 `nsh check` 检查类型，运行 `nsh test` 执行全部自动化测试。

```powershell
.\package-windows.ps1
nsh package MobilePreview.tsx --target android --out "$PWD/target/android"
```

Windows 打包需要 Rust、MSVC 和 Windows SDK。脚本负责嵌入图标和替换 NSH 默认启动程序。桌面和手机 Windows 预览包分别在 `typescript/target/pkg-desktop/dewdrop.zip` 和 `typescript/target/pkg-mobile-preview/dewdrop.zip`。Android APK 构建需要先安装 Android SDK 并设置 `ANDROID_HOME`。

仅更改 TypeScript 界面时，可在已有完整构建的基础上运行 `.\package-windows.ps1 -ReuseHost`。它复用本机上次编译的 Windows 启动程序并重新打包应用资源。已运行的窗口需要重启才能加载新资源。修改 Rust 或图标后应重新执行完整构建。

解压到有写入权限的目录，保留 EXE 和 nsh 文件夹。请在清理 target 前备份 EXE 同级的 `dewdrop-data.json`。本地数据文件包含敏感信息，分发时只分享脚本生成的干净 ZIP。

## 设置页扩展

设置模块在 `typescript/shared/settingsModules.ts` 注册。注册表和动态页面加载定义位于同目录的 `settingsRegistry.ts`。电脑和手机共用菜单定义，各自渲染平台页面。

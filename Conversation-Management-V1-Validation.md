# DewDrop 0.3 对话管理 V1 验收记录

目标：Android `arm64-v8a`。测试只使用构造数据、临时数据库、隔离的 `trial-` 作用域与网络桩，未连接用户聊天库或外部模型服务。

## 使用与数据边界

- 手机长按已保存的气泡打开操作面板。普通编辑保留后续剧情。重发与重生成在模型完整返回并成功写库后创建分支。长按分叉消息查看该位置的版本，长按任意保存的消息进入「对话分支」。
- 草稿、修订与有效摘要按分支保存；标题、卡片快照、模型绑定由会话共享。版本下有多个末端时优先进入最近使用的路径。阅读位置缓存在本次会话页面内。
- 指导和参考材料仅用于当次请求。失败时保留在页面内存中，放弃或退出时清除。旧数据库无法区分手工和自动摘要，编辑导致失效时统一保留备份，可在「上下文详情 → 对话摘要 → 查看失效摘要」查阅、复制。
- 单删会话级联移除活动数据库中该会话的所有分支与关联记录。沿用既有整库恢复策略，单删不改迁移时的原始副本；显式恢复旧副本可能带回先前删除的数据。清空全部会话时清理迁移副本及参与迁移的旧聊天来源。
- 未开放消息删除、续写、撤销修订和自动恢复过期摘要。

## 本机验证

环境为手机上的 ARM64 Linux PRoot、NSH 0.12.0、Rust 1.101.0。NSH 使用 `/workspace/dewdrop-v4` 构建副本，按清单生成 `tests/expectedVersion.ts`，将 `tsconfig.json` 的 `.nsh` 引用指向副本。无界面测试中的平台参数只模拟布局，未构建桌面应用。

| 检查 | 实测结果 |
| --- | --- |
| `cargo fmt --manifest-path rust/storage/Cargo.toml -- --check` | 通过 |
| `cargo clippy --manifest-path rust/storage/Cargo.toml --offline --locked --all-targets -- -D warnings` | 通过 |
| `cargo test --manifest-path rust/storage/Cargo.toml --offline --locked` | 13 项通过，包括 DB01–02、迁移回滚、磁盘空间不足、清空、千轮分支写入 |
| `nsh check --offline --tsc …` | 通过，使用本机 TypeScript 编译器与 NSH 生成的原生类型 |
| `nsh test --offline --coverage -j 2 -v` | 最终一次完整运行 17 个测试文件，161/161 通过，耗时 2 分 6 秒，行覆盖率 92.8%。未设置过滤、跳过或失败重试参数。 |
| Node + 内存 SQLite 联调 | 通过：嵌套分支与级联清理、重复提交、延迟返回、取消、指导生成、草稿、退出和清空 |
| 版本一致性脚本 | 隔离副本通过版本映射、升级、同步、回滚和重试。遵守本机限制，略过脚本中 4 次涉及禁用任务名的参数拒绝检查。未执行仅限 Windows 的文件锁检查。 |

### 分阶段验证

| 阶段 | 用例与实测结果 | 可重复检查的位置 |
| --- | --- | --- |
| 1. 持久化 | DB01–03：旧版空会话、开场白、独立消息和多段摘要迁移后可重开。错误摘要、写入冲突和活动分支条件不匹配会回滚。旧 JSON 导入后单删不影响其他会话，清空后未重新导入。 | `rust/storage/src/tests.rs`、`Persistence.test.ts`、`PersistenceHarness.tsx` |
| 2. 上下文与生成 | GE01–06：核对目标前缀、指导与参考开关、超限后重试、普通发送与重发。流式和非流式分别模拟停止、断网、空回答、截断和写库失败。连续提交仅一次请求，退出和清空后迟到结果未写入。提交后首次读失败会重读，连续两次失败则要求重开，实际仅有两个版本。 | `Compression.test.ts`、`MessageActions.test.ts`、`Storage.test.ts` |
| 3. 手机操作 | UI01–04（无界面模拟）：320×568、1.2 倍字体、长文、长模型名、键盘高度 210、返回、下滑、遮罩、放弃确认、原位预览、减少动态效果和版本无障碍标签。读屏动作和真实系统输入法待设备验证。 | `ConversationUi.test.ts`、`MessageActions.test.ts` |
| 4. 剧情切换 | BR01–04：从 A 第 12 轮生成 B，B 追加第 13 轮再生成 C，切回 A 后仍有 30 轮和 3 段摘要。A 修改共享第 8 轮后另建 D，D 继承修改，B 仍为旧文。重启和迟到草稿写入后各分支内容正确。UI03 另测长短版本定位与停止后的阅读偏移。 | `PersistenceHarness.tsx`、`MessageActions.test.ts` |
| 5. 压缩 | ME01–02：编辑第 15 轮后原三段摘要只保留首段有效，另外两段进入历史。手工摘要可查阅，下一轮仅发送修订后的原文。压缩期间编辑、换分支、删除会话均不会写入过期结果，纯追加可完成已有前缀。 | `MessageActions.test.ts`、`PersistenceHarness.tsx`、`Compression.test.ts` |
| 6. 压力 | PF01（无界面模拟）：手机布局加载 1,000 轮，逐次长按、重生成 10 次，核对每次的请求条数、最后问题、上一轮回答。第 11 个分支保留 991 轮；切回原始剧情恢复 2,000 条消息与原草稿，切换没有额外请求。 | `MessageActions.test.ts`，另见下方独立存储测量 |

首次完整 NSH 运行 151/152 通过。偏好测试和后续千轮发送测试都曾在预览阶段读取结果。现在分别等待切换可用、发送按钮恢复，再断言 SQLite 内的完整问答。应用中断后，恢复的首次全量运行 160/161 通过，删除压缩中会话的用例超时。保留原 30 秒时限，重新执行全套，删除用例耗时 4.9 秒，全部通过。日志中有 6 条来自 NSH 0.12.0 `sheet.rs` / `popup.rs` 的响应式写入警告，尚需在设备上观察面板动效。

本机 `build/output/android/validation/` 保留 `full4.log`、`lcov.info`、`rust-final3.log`、`check3.log` 和 `version4.log`。遵守手机构建范围，未执行两个依赖 Win32 桌面包与 UI Automation 的脚本 `verify-packages.ps1`、`verify-probe.ps1`。

### PF01：存储层测量

`rust/storage/src/tests.rs` 的 `thousand_turns_ten_forks_share_history` 使用真实临时 SQLite 文件，构造 1,000 轮，每条回答含 256 个汉字。依次从第 1,000 至第 991 轮分叉，每次检查当前路径及替代节点，再切回初始分支。共 11 条分支，消息行由 2,000 增至 2,010，文件从 1,310,720 增至 1,323,008 字节（+12 KiB）。

单独运行该测试时，读出全路径约 125 ms，切回原分支并读出约 147 ms，测试进程峰值 RSS 10,096 KiB。全套 Rust 测试中的一次读出和切回分别约 55 ms、63 ms。该测量包含 Rust 查询和 JSON 行转换，不包含 Android 界面渲染、JS 桥接或线上模型延迟，不能作为安装包的性能结论。

### Android 构建与包校验

`nsh package App.tsx --target android --abi arm64-v8a --id com.example.dewdrop --offline` 构建成功。版本 0.3（6），最低 API 26，目标 API 36。应用包源码映射中的 53 个 TS/TSX 文件与仓库一致，35 个 SVG 资源齐全。另在构建副本中创建独立验收入口，使用不同包名和 `trial-v1-mobile` 数据库，未改变项目的 `App.tsx`。

| `build/output/android/` 产物 | 包名 | SHA-256 |
| --- | --- | --- |
| `dewdrop-arm64-v8a.apk` | `com.example.dewdrop` | `8e10f79df809576c2aa214fc288a7e213aa96e3073ede6784d3834d1d39762c5` |
| `dewdrop-v1trial-arm64-v8a.apk` | `com.example.dewdrop.v1trial` | `7ce694771b6d091c83bf2a75647c831af995c6725a1621da257fcd366110e495` |

两包已分别通过 ZIP CRC、资源、DEX、包名与版本、单一 ABI、AArch64 ELF、SQLite v4 建表与修订继承 SQL、JS 操作名、`zipalign -c -P 16 4`、ELF 加载段 16 KiB 对齐和 `apksigner verify`（v2、v3）检查。两包原生库与 DEX 逐字节相同。使用 Android 调试签名，和原目录 `Dewdrop-0.3-Android-arm64-v8a-unsigned_sign.apk` 的签名不同。不能直接覆盖该旧包；不要为测试卸载有聊天数据的旧应用。未使用发布密钥。

独立验收入口 `Trial.tsx` 和 `Trial.test.ts` 保存在 `build/output/android/validation/`。该入口提供 30 轮含三段摘要和 1,000 轮两个样例，模型响应由本地桩延迟返回。另跑入口专项测试 1/1 通过：检查三段摘要、重生成新分支、恢复原草稿、千轮打开，捕获外部请求 0 次。两包验证日志为 `apk-check.log` 与 `trial-check.log`。

### 待设备或服务验证

本次检查时 AndCode 的无线调试连接未建立，独立显示屏关闭，无障碍服务未连接。未在主屏操作，未安装或启动用户原应用。UI01–04 的真机触摸、返回、系统键盘、读屏、减少动态效果，以及 PF01 的 Android 应用打开/切换时间、峰值内存和实际文件增长尚未测量。网络桩能检查请求边界与故障行为；尚未实测真实模型的兼容性和角色扮演效果。

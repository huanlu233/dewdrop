# Dewdrop 卡片与对话设计修正版 · 实现核对版

> 按原稿 7 个模块、37 个列表条目核查。**已实现 33 项，部分实现 3 项，未实现 1 项。** 段落与示例解释相应条目，不重复计数。
>
> 核查范围包括桌面与手机界面、共享代码、Windows 启动程序、打包脚本和自动化测试。63 项测试通过。网络请求使用模拟响应。聊天页已按 Stitch 桌面 1280×1024、手机 390×884 两份 HTML 核对布局，在 Windows 上分别截图，并在 Android 模拟环境中进行无界面测试。未覆盖 Android 真机。

| 模块 | 已实现 | 部分实现 | 未实现 |
|---|---:|---:|---:|
| 仓库 | 5 | 0 | 0 |
| 对话 | 5 | 2 | 0 |
| API 请求中的系统提示词 | 5 | 0 | 1 |
| 页面结构 | 3 | 0 | 0 |
| 首次使用 | 4 | 1 | 0 |
| 模型配置 | 6 | 0 | 0 |
| 标题规则 | 5 | 0 | 0 |

**优先核对第 11、12、24 项。** 这三项已具备主要流程，模型配置的保存范围和两个页面的跳转行为还需要确认。第 18 项是原稿明确延期的功能。

仓库导出按能取出完整 JSON 判定。首轮标题按使用问答两方内容生成判定。若要求直接保存文件或额外调用模型生成标题，这两项仍需补充。

## 仓库

- **01 · 已实现**　仓库是独立的卡片资源库。

  两端共用独立的仓库界面状态和卡片读写方法。 [repository.ts 第 7 行](typescript/shared/repository.ts#L7)

- **02 · 已实现**　仓库中统一保存全部卡片，包括角色卡、世界书和补充卡。

  三类卡片使用统一的 StoredCard 结构。 [storage.ts 第 3 行](typescript/shared/storage.ts#L3)

- **03 · 已实现**　仓库支持导入、查看、搜索、分类筛选、导出和删除。

  分类与搜索可组合使用，详情可查看正文并确认删除。导出会复制完整 JSON 到剪贴板，未提供文件另存为。 [repository.ts 第 37 行](typescript/shared/repository.ts#L37)

- **04 · 已实现**　卡片按导入时间倒序排列。

  列表按 createdAt 降序排列，相同时间优先显示后加入的卡片。 [storage.ts 第 217 行](typescript/shared/storage.ts#L217)

- **05 · 已实现**　仓库不保存对话，也不按角色组织聊天记录。

  cards 和 conversations 逻辑分离，共用本地数据文件。仓库列表只查询 cards。 [storage.ts 第 93 行](typescript/shared/storage.ts#L93)

## 对话

- **06 · 已实现**　每个对话是独立对象。

  每次创建分配独立 ID、消息数组和草稿。 [storage.ts 第 282 行](typescript/shared/storage.ts#L282)

- **07 · 已实现**　创建对话时，用户从仓库中选择本次要使用的卡片。

  选择面板读取仓库，确认后把所选 ID 传给创建方法。 [newChat.ts 第 43 行](typescript/shared/newChat.ts#L43)

- **08 · 已实现**　一个对话可以选择任意数量的角色卡、世界书和补充卡。

  普通选择允许零张或多张。导入数据包时，角色卡和世界书由包接管，仍可追加补充卡。 [newChat.ts 第 29 行](typescript/shared/newChat.ts#L29)

- **09 · 已实现**　卡片选择只属于当前对话，不会改变仓库中的原卡片。

  按 ID 读取卡片，创建时只向 conversations 添加记录。 [storage.ts 第 287 行](typescript/shared/storage.ts#L287)

- **10 · 已实现**　对话保存所选卡片的版本快照。

  快照包含正文、名称、类别、源更新时间与顺序，删除原卡不会影响快照。 [storage.ts 第 300 行](typescript/shared/storage.ts#L300)

- **11 · 部分实现**　对话保存标题、消息记录、模型配置和卡片组合。

  标题、消息和卡片快照已保存。模型仅保存配置 ID 和模型 ID，具体参数仍从全局配置读取，删除配置后需重选。 [storage.ts 第 304 行](typescript/shared/storage.ts#L304)

- **12 · 部分实现**　进入对话后只显示当前对话，退出后返回最近聊天页面。

  聊天页只展示当前对话。两端返回 home 并刷新列表，手机抽屉不会自动重开，桌面侧栏也可能保持收起。 [mobile/Mobile.tsx 第 162 行](typescript/mobile/Mobile.tsx#L162)

## API 请求中的系统提示词

每次调用 API，都要把当前对话选择的卡片写入系统提示词。

顺序固定如下：

```text
[官方系统提示词]

[角色卡]
角色卡 1
角色卡 2
角色卡 3

[世界书]
世界书 1
世界书 2
世界书 3

[补充卡]
补充卡 1
补充卡 2
补充卡 3
```

实际发送时使用稳定的结构化标记，避免不同卡片的内容混在一起。

```text
<official_system_prompt>
官方系统提示词内容
</official_system_prompt>

<role_cards>
<role_card index="1" name="卡片名称">
角色卡内容
</role_card>

<role_card index="2" name="卡片名称">
角色卡内容
</role_card>
</role_cards>

<world_books>
<world_book index="1" name="卡片名称">
世界书内容
</world_book>
</world_books>

<supplement_cards>
<supplement_card index="1" name="卡片名称">
补充卡内容
</supplement_card>
</supplement_cards>
```

- **13 · 已实现**　官方系统提示词永远位于最前面。

  首段始终创建 official_system_prompt。 [storage.ts 第 431 行](typescript/shared/storage.ts#L431)

- **14 · 已实现**　角色卡、世界书和补充卡分别使用独立分区。

  固定按角色卡、世界书、补充卡生成分区，空分区也保留。 [storage.ts 第 425 行](typescript/shared/storage.ts#L425)

- **15 · 已实现**　每张卡片单独包裹，保留名称和顺序。

  分区内按 order 排序并编号，名称和内容经过 XML 转义。 [storage.ts 第 434 行](typescript/shared/storage.ts#L434)

- **16 · 已实现**　当前对话选择的所有卡片都会参与请求。

  每次聊天请求把全部快照组装为首条 system 消息，再放历史记录与当前输入。模型发现等非聊天请求无需卡片。 [conversation.ts 第 129 行](typescript/shared/conversation.ts#L129)

- **17 · 已实现**　卡片的数量不设置上下限。

  同一 ID 去重，无卡片张数阈值。仍受文件大小、存储和接口上下文上限约束。 [storage.ts 第 288 行](typescript/shared/storage.ts#L288)

- **18 · 未实现**　上下文超出模型限制的裁剪和压缩规则暂时独立设计。

  保存了上下文长度，发送时仍提交全部历史。max_tokens 只限制输出，未做输入计数、截断或摘要压缩。原稿已明确留待独立设计。 [modelApi.ts 第 367 行](typescript/shared/modelApi.ts#L367)

## 页面结构

- **19 · 已实现**　最近聊天

  桌面侧栏、手机抽屉共用查询、归档、多选和改名逻辑。 [chatUI.ts 第 6 行](typescript/shared/chatUI.ts#L6)

- **20 · 已实现**　仓库

  桌面与手机有独立仓库页，均不提供直接创建聊天的操作。 [desktop/DesktopRepository.tsx 第 10 行](typescript/desktop/DesktopRepository.tsx#L10)

- **21 · 已实现**　设置

  已注册模型与 API、对话与输出、本机数据和关于页面。 [settingsModules.ts 第 8 行](typescript/shared/settingsModules.ts#L8)

仓库负责管理全部卡片。新建对话负责从仓库选择卡片，不在仓库中直接创建聊天。

## 首次使用

- **22 · 已实现**　多页轮播从欢迎页面开始。

  首次展示四步引导，支持上一步和下一步。 [Welcome.tsx 第 6 行](typescript/shared/Welcome.tsx#L6)

- **23 · 已实现**　后续介绍仓库、卡片组合和对话。

  引导介绍卡片仓库、组合快照与对话隔离。 [Welcome.tsx 第 8 行](typescript/shared/Welcome.tsx#L8)

- **24 · 部分实现**　轮播结束后进入 API 配置页面。

  引导末页提供“配置模型”按钮，点击后进入设置中的模型列表，仍需点击添加才会出现 API 表单。 [Welcome.tsx 第 60 行](typescript/shared/Welcome.tsx#L60)

- **25 · 已实现**　API 配置可以跳过。

  选择稍后配置可进入首页，并持久化引导完成状态。 [Welcome.tsx 第 20 行](typescript/shared/Welcome.tsx#L20)

- **26 · 已实现**　没有 API 配置时仍然可以创建对话，但发送消息前需要配置模型。

  允许空模型创建对话，发送前检查模型并保留输入。 [conversation.ts 第 115 行](typescript/shared/conversation.ts#L115)

## 模型配置

- **27 · 已实现**　支持保存多个自定义 API 配置。

  支持批量保存多个模型配置，保存后可编辑、删除和设置默认项。 [modelSettings.ts 第 160 行](typescript/shared/modelSettings.ts#L160)

- **28 · 已实现**　创建对话时选择本次使用的模型。

  有可用配置时显示模型选择器，新建对话时保存选择。 [ChatFields.tsx 第 81 行](typescript/shared/ChatFields.tsx#L81)

- **29 · 已实现**　聊天过程中可以切换已经配置的模型。

  输入区提供选择器，切换后更新当前对话的模型引用。发送期间禁止切换。 [conversation.ts 第 70 行](typescript/shared/conversation.ts#L70)

- **30 · 已实现**　API Key 使用简单的本机加密保存，目标是避免明文直接读取。

  使用 AES-GCM 加密。密文与解密材料同存，防止直接读到明文。请勿分享数据文件。 [modelApi.ts 第 52 行](typescript/shared/modelApi.ts#L52)

- **31 · 已实现**　请求支持流式输出和完整响应。

  支持流式 SSE 和普通 JSON 响应，可在设置中关闭流式输出。 [modelApi.ts 第 367 行](typescript/shared/modelApi.ts#L367)

- **32 · 已实现**　请求失败时保留会话和输入草稿。

  先存草稿，完整响应成功后再写入问答并清空草稿。请求失败时保留输入并显示错误。 [conversation.ts 第 123 行](typescript/shared/conversation.ts#L123)

## 标题规则

- **33 · 已实现**　创建时可以填写标题。

  两端的新建页面都有可选的标题输入框。 [ChatFields.tsx 第 21 行](typescript/shared/ChatFields.tsx#L21)

- **34 · 已实现**　创建时不填写标题，默认显示「世界」。

  空值和纯空白标题均回退为“世界”。 [storage.ts 第 302 行](typescript/shared/storage.ts#L302)

- **35 · 已实现**　首次完整对话结束后，使用用户第一句话和 AI 第一条回复生成标题。

  开启自动标题时，将首轮问答的首句各截取最多 10 个字符后拼接。使用本地规则，未另行调用模型总结。 [conversation.ts 第 8 行](typescript/shared/conversation.ts#L8)

- **36 · 已实现**　用户手动设置过标题后，AI 生成结果不能覆盖。

  创建时填写或之后手动改名均标记 manual，完成首轮时只允许覆盖 automatic。 [storage.ts 第 338 行](typescript/shared/storage.ts#L338)

- **37 · 已实现**　用户可以在最近聊天页面修改标题。

  在最近聊天开启多选并只选一个对话，点击改名后保存。聊天页也能单独改名。 [chatUI.ts 第 65 行](typescript/shared/chatUI.ts#L65)

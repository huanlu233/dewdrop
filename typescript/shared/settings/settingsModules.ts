import { registerSettingsMenu, registerSettingsPage } from "./settingsRegistry";
import { ModelSettingsPage } from "./ModelSettingsPage";
import { loadModelProviders } from "../modelApi";
import { AboutSettingsPage, version } from "./AboutSettingsPage";
import { ChatSettingsPage, DataSettingsPage } from "./PreferencePages";
export { registerSettingsMenu, registerSettingsPage };

registerSettingsMenu({ id: "models-api", title: "模型与 API", icon: "tune", fullPage: true,
  summary: async () => {
    const { providers } = await loadModelProviders();
    return "已配置 " + providers.reduce((sum, provider) => sum + provider.modelIds.length, 0) + " 个模型";
  },
  load: () => ModelSettingsPage });
registerSettingsMenu({ id: "chat", title: "对话与输出", icon: "forum", summary: "流式输出、自动标题",
  description: "调整模型回复的呈现方式与对话标题生成规则。",
  mobileDescription: "调整模型回复的呈现方式与标题生成规则。",
  load: () => ChatSettingsPage });
registerSettingsMenu({ id: "data", title: "本机数据", icon: "storage", summary: "加密存储与聊天清理",
  description: "管理本地密钥安全与历史对话记录。", load: () => DataSettingsPage });
registerSettingsMenu({ id: "about", title: "关于 Dewdrop", icon: "info", summary: version,
  description: "极简卡片式角色与世界观对话工作台。", load: () => AboutSettingsPage });

// 菜单可附带 children，子页面也可用 registerSettingsPage 注册到已有 ID。
// load 支持直接返回组件或异步返回带默认组件的模块。注册函数返回注销回调。

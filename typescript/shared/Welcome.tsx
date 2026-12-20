import { signal, Text, View } from "nsh";
import { Storage } from "./appStorage";
import { Button } from "nsh/base";
import { C, body, center, focus, row } from "./theme";

const pages = [
  { title: "欢迎使用 Dewdrop", detail: "用角色卡和世界书构建独立对话。你的卡片、对话和模型配置保存在本机。" },
  { title: "从仓库管理卡片", detail: "导入角色卡、世界书或补充卡。每个新对话会保存所选卡片的独立快照。" },
  { title: "对话彼此独立", detail: "消息、标题、草稿和模型选择单独保存。没有模型配置时仍可先创建对话。" },
  { title: "连接模型服务", detail: "你可以现在设置兼容 OpenAI 的服务，也可以跳过，稍后从设置中添加。" },
] as const;

export function createWelcome(onConfigure: () => void) {
  const key = "dewdrop.welcome.v1";
  const status = signal<"loading" | "welcome" | "done">("loading");
  const error = signal("");
  let saving = false;
  void Storage.getItem(key).then(value => status.set(value === "done" ? "done" : "welcome"))
    .catch(() => status.set("welcome"));
  async function finish(configure: boolean) {
    if (saving) return;
    saving = true;
    try {
      await Storage.setItem(key, "done");
      if (configure) onConfigure();
      status.set("done");
    } catch {
      error.set("无法保存引导状态，请检查本机存储后重试。");
      saving = false;
    }
  }
  return { status, finish, error };
}

export function Welcome(p: { state: ReturnType<typeof createWelcome> }) {
  const page = signal(0);
  const current = () => pages[page()];
  return <View style={{ flex: 1, justifyContent: "center", alignItems: "center", padding: 24, backgroundColor: C.paper }}>
    <View style={{ width: "100%", maxWidth: 520, gap: 28 }}>
      <View style={{ gap: 8 }}>
        <Text role="header" style={{ color: C.ink, fontSize: 24, lineHeight: 32, fontWeight: 600 }}>{current().title}</Text>
        <Text style={{ ...body, fontSize: 15, lineHeight: 24 }}>{current().detail}</Text>
      </View>
      <View style={{ ...row, gap: 6, justifyContent: "center" }}>
        {pages.map((_, index) => <View style={{ width: index === page() ? 18 : 6, height: 6, borderRadius: 4,
          backgroundColor: index === page() ? C.ink : C.line }} />)}
      </View>
      {!!p.state.error() && <Text style={body}>{p.state.error()}</Text>}
      <View style={{ ...row, gap: 8 }}>
        {page() > 0 && <Button accessibilityLabel="上一步" onPress={() => page.set(page() - 1)}
          style={{ ...center, flex: 1, minHeight: 44, borderWidth: 1, borderColor: C.line, borderRadius: 9 }}
          focusVisibleStyle={focus}><Text style={body}>上一步</Text></Button>}
        {page() < pages.length - 1 ? <Button accessibilityLabel="下一步" onPress={() => page.set(page() + 1)}
          style={{ ...center, flex: 1, minHeight: 44, borderRadius: 9, backgroundColor: C.ink }}
          focusVisibleStyle={focus}><Text style={{ ...body, color: C.paper }}>下一步</Text></Button> :
          <View style={{ ...row, flex: 1, gap: 8 }}>
            <Button accessibilityLabel="跳过模型配置" onPress={() => p.state.finish(false)}
              style={{ ...center, flex: 1, minHeight: 44, borderWidth: 1, borderColor: C.line, borderRadius: 9 }}
              focusVisibleStyle={focus}><Text style={body}>稍后配置</Text></Button>
            <Button accessibilityLabel="现在配置模型" onPress={() => p.state.finish(true)}
              style={{ ...center, flex: 1, minHeight: 44, borderRadius: 9, backgroundColor: C.ink }}
              focusVisibleStyle={focus}><Text style={{ ...body, color: C.paper }}>配置模型</Text></Button>
          </View>}
      </View>
    </View>
  </View>;
}

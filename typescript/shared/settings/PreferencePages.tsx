import { signal, Text, View, type JSX } from "nsh";
import { Button, Switch } from "nsh/base";
import { clearAllConversations, getChatPreferences, updateChatPreferences, type ChatPreferences } from "../storage";
import { usesSqlite } from "../persistence/session";
import { divider, labelStyle, settingCard } from "./SettingsParts";
import { C, body, center, focus, row } from "../theme";

function PreferenceRow(p: { title: string; detail: string; divided?: boolean; children: JSX.Element }) {
  return <View style={{ ...row, padding: 16, gap: 16, ...(p.divided ? divider : {}) }}>
    <View style={{ flex: 1, gap: 4 }}>
      <Text style={labelStyle}>{p.title}</Text>
      <Text style={body}>{p.detail}</Text>
    </View>
    {p.children}
  </View>;
}

function Toggle(p: { label: string; value: boolean; disabled: boolean; onChange: (next: boolean) => void }) {
  return <Switch accessibilityLabel={p.label} checked={p.value} disabled={p.disabled} hitSlop={10}
    onChange={event => p.onChange(event.checked)} focusVisibleStyle={focus}
    trackStyle={{ width: 44, height: 24, padding: 2, borderRadius: 12, backgroundColor: p.value ? C.ink : C.line }}
    thumbStyle={{ width: 20, height: 20, marginLeft: p.value ? 20 : 0, borderRadius: 10, backgroundColor: C.paper }} />;
}

export function ChatSettingsPage(p: { mobile?: boolean }) {
  const prefs = signal<ChatPreferences | null>(null);
  const busy = signal(false);
  const error = signal("");
  async function apply(patch?: Partial<ChatPreferences>) {
    if (busy()) return;
    busy.set(true);
    error.set("");
    try {
      prefs.set(await (patch ? updateChatPreferences(patch) : getChatPreferences()));
    } catch (e) {
      error.set(e instanceof Error ? e.message : "无法读写对话设置");
    } finally { busy.set(false); }
  }
  void apply();
  return <View style={{ gap: 8 }}>
    {prefs() && <View style={settingCard}>
      <PreferenceRow title="流式输出" detail={p.mobile ? "开启后实时逐字显示回复，关闭则等待完整响应。" :
        "开启后逐字实时显示模型回复；关闭则等待完整响应后一次呈现。"}>
        <Toggle label="流式输出" value={!!prefs()?.stream} disabled={busy()} onChange={stream => apply({ stream })} />
      </PreferenceRow>
      <PreferenceRow divided title="自动生成对话标题" detail={p.mobile ? "首轮对话结束后总结标题，不覆盖手动命名。" :
        "首轮完整对话结束后自动总结标题，不会覆盖你手动设置的名称。"}>
        <Toggle label="自动生成对话标题" value={!!prefs()?.autoTitle} disabled={busy()} onChange={autoTitle => apply({ autoTitle })} />
      </PreferenceRow>
    </View>}
    {!!error() && <Text style={body}>{error()}</Text>}
    {!prefs() && !!error() && <Button accessibilityLabel="重试" onPress={() => apply()}><Text style={labelStyle}>重试</Text></Button>}
  </View>;
}

const small = { ...body, fontSize: 12, lineHeight: 16, fontWeight: 500 };
const action = { ...center, ...settingCard, borderRadius: 8, paddingHorizontal: 16, paddingVertical: 6 };

export function DataSettingsPage(p: { mobile?: boolean }) {
  const confirming = signal(false);
  const busy = signal(false);
  const message = signal("");
  async function clear() {
    if (!confirming() || busy()) return;
    busy.set(true);
    try {
      const count = await clearAllConversations();
      message.set(count ? "已清空 " + count + " 条对话。" : "没有需要清空的对话。");
    } catch (e) {
      message.set(e instanceof Error ? e.message : "清空失败，请重试。");
    } finally {
      busy.set(false);
      confirming.set(false);
    }
  }
  return <View style={{ gap: 16 }}>
    <View style={settingCard}>
      <PreferenceRow title="本机密钥加密" detail={p.mobile ? "API Key 均在本机加密存储。" :
        "所有 API Key 均在本机加密存储，避免明文直接读取。"}>
        <Text style={{ ...small, ...settingCard, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, backgroundColor: C.subtle }}>已开启</Text>
      </PreferenceRow>
      <PreferenceRow divided title="清空最近聊天" detail={p.mobile ? "清除对话与草稿，仓库卡片不受影响。" :
        "仅清除对话记录与输入草稿，仓库中的卡片不受影响。"}>
        <Button accessibilityLabel="清空记录" style={action} hoverStyle={{ backgroundColor: C.hover }}
          focusVisibleStyle={focus} disabled={confirming()} onPress={() => { message.set(""); confirming.set(true); }}>
          <Text style={small}>清空记录</Text>
        </Button>
      </PreferenceRow>
    </View>
    {confirming() && <View style={{ gap: 12 }}>
      <Text style={body}>将永久删除全部对话，包括已归档对话和未发送的草稿。此操作无法撤销。</Text>
      {usesSqlite() && <Text style={body}>同时清除迁移副本和原来源中仍匹配的聊天。已更改的旧文件、手动导出文件及恢复时隔离的故障库会保留。</Text>}
      <View style={{ ...row, gap: 8, justifyContent: "flex-end" }}>
        <Button accessibilityLabel="取消" disabled={busy()} style={action} focusVisibleStyle={focus} onPress={() => confirming.set(false)}>
          <Text style={small}>取消</Text>
        </Button>
        <Button accessibilityLabel="确认清空" disabled={busy()} style={{ ...action, backgroundColor: C.ink }} focusVisibleStyle={focus} onPress={clear}>
          <Text style={{ ...small, color: C.paper }}>{busy() ? "清空中…" : "确认清空"}</Text>
        </Button>
      </View>
    </View>}
    {!!message() && <Text style={body}>{message()}</Text>}
  </View>;
}

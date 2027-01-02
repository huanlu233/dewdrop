import { Clipboard, List, signal, Text, View, windowSize, type JSX } from "nsh";
import { ContextPanel } from "./ContextPanel";
import { Button, Dialog, Input } from "nsh/base";
import { box, caption, label, title } from "./ChatFields";
import type { ConversationUI } from "./conversation";
import type { ConversationMessage } from "../storage";
import { Icon } from "../Icon";
import { C, row, center, focus, body, mono } from "../theme";

export type ChatProps = { ui: ConversationUI; mobile?: boolean };
export const small = { ...caption, fontWeight: 500, color: C.secondary } as const;
const single = { minWidth: 0, flexShrink: 1, numberOfLines: 1, textOverflow: "ellipsis" } as const;
export const column = { width: "100%", maxWidth: 896, alignSelf: "center" } as const;

export function ConversationTitle(p: ChatProps) {
  const editing = signal(false);
  const draft = signal("");
  const width = () => Math.min(384, windowSize().width - 32);
  function edit() { draft.set(p.ui.chat().title); editing.set(true); }
  async function save() { if (await p.ui.rename(draft())) editing.set(false); }
  return <View style={{ ...row, gap: 4, minWidth: 0, flexShrink: 1 }}>
    <Text role="header" style={{ ...title, ...single, fontSize: p.mobile ? 15 : 18,
      lineHeight: p.mobile ? 22 : 26, letterSpacing: p.mobile ? -0.15 : -0.36 }}>{p.ui.chat().title}</Text>
    <Button accessibilityLabel="修改对话标题" onPress={edit} disabled={p.ui.cleared()}
      style={{ ...center, width: 28, height: 28, borderRadius: 6 }} hoverStyle={{ backgroundColor: C.hover }}
      focusVisibleStyle={focus}><Icon name="edit" size={16} color={C.muted} /></Button>
    <Dialog open={editing()} animation="fade" accessibilityLabel="编辑标题"
      onOpenChange={e => { if (!p.ui.renaming()) editing.set(e.open); }}
      backdropStyle={{ backgroundColor: "#1111114d" }}
      style={{ ...box, padding: 24, gap: 16, position: "absolute", width: width(),
        left: (windowSize().width - width()) / 2, top: Math.max(8, (windowSize().height - 176) / 2) }}>
      <Text role="header" style={title}>修改对话标题</Text>
      <Input accessibilityLabel="修改对话标题" value={draft()} disabled={p.ui.renaming()} autoFocus
        onChange={event => draft.set(event.value)} onSubmit={save}
        style={{ ...box, ...body, color: C.ink, height: 38, paddingHorizontal: 16 }} focusStyle={{ borderColor: C.ink }} />
      <View style={{ ...row, gap: 8, justifyContent: "flex-end" }}>
        <Button accessibilityLabel="取消修改标题" onPress={() => editing.set(false)} disabled={p.ui.renaming()}
          style={{ ...center, ...box, height: 34, paddingHorizontal: 16, borderRadius: 8 }} hoverStyle={{ backgroundColor: C.hover }}>
          <Text style={small}>取消</Text>
        </Button>
        <Button accessibilityLabel="保存对话标题" onPress={save} disabled={p.ui.renaming() || !draft().trim()}
          style={{ ...center, height: 32, paddingHorizontal: 16, borderRadius: 8, backgroundColor: C.ink }}>
          <Text style={{ ...small, color: C.paper }}>保存</Text>
        </Button>
      </View>
    </Dialog>
  </View>;
}

export function timeLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : [date.getHours(), date.getMinutes()].map(n => String(n).padStart(2, "0")).join(":");
}

export function ConversationNotice(p: ChatProps) {
  return <View style={{ position: "absolute", bottom: 24, left: 24, right: 24,
    alignItems: p.mobile ? "center" : "flex-end", pointerEvents: "none" }}>
    {!!p.ui.notice() && <View role="status" testID="聊天提示" style={{ ...box, borderRadius: 8, backgroundColor: C.ink,
      paddingHorizontal: 16, paddingVertical: 8, maxWidth: "100%" }}>
      <Text style={{ ...small, ...single, color: C.paper }}>{p.ui.notice()}</Text>
    </View>}
  </View>;
}

function CopyMessage(p: ChatProps & { content: string }) {
  async function copy() {
    try { p.ui.notify(await Clipboard.writeText(p.content) === "failed" ? "复制失败" : "已复制内容"); }
    catch { p.ui.notify("复制失败"); }
  }
  return <Button accessibilityLabel="复制" onPress={copy} hitSlop={4} focusVisibleStyle={focus}
    style={{ ...row, gap: 4, marginLeft: 4, padding: p.mobile ? 0 : 4, alignSelf: "flex-start", borderRadius: 6 }}
    hoverStyle={{ backgroundColor: p.mobile ? C.paper : C.hover }}>
    <Icon name="copy" size={14} color={C.muted} /><Text style={{ ...small, color: C.muted }}>复制</Text>
  </Button>;
}

function Message(p: ChatProps & { user?: boolean; content: string; speaker: string; createdAt?: string; saved?: ConversationMessage }) {
  const canOpen = () => !!p.mobile && !!p.saved;
  const version = () => p.saved?.versions ? p.saved.version + "/" + p.saved.versions : "";
  function open() {
    if (canOpen() && !p.ui.cleared() && !p.ui.changing()) {
      if (p.ui.retry()?.targetMessageId !== p.saved!.id) p.ui.error.set("");
      p.ui.action.set(p.saved!.id);
    }
  }
  return <View style={{ alignSelf: p.user ? "flex-end" : "flex-start",
    maxWidth: p.mobile ? (p.user ? "85%" : "92%") : (p.user ? "78%" : "82%"), gap: 4 }}>
    <View style={{ ...row, justifyContent: p.user ? "flex-end" : "flex-start", gap: 8, paddingHorizontal: 4 }}>
      {!p.user && <Text style={{ ...label, ...single }}>{p.speaker}</Text>}
      {!!p.createdAt && <Text style={mono}>{timeLabel(p.createdAt)}</Text>}
      {p.mobile && !!version() && <Text style={mono}>{version()}</Text>}
      {p.user && <Text style={label}>{p.speaker}</Text>}
    </View>
    <View testID={canOpen() ? "消息 " + p.saved!.id : undefined} onLongPress={canOpen() ? open : undefined}
      accessible={canOpen() ? true : undefined} accessibilityLabel={canOpen() ? p.speaker + " " + version() + " " + p.content : undefined}
      accessibilityActions={canOpen() ? [{ name: "actions", label: "消息操作" }] : undefined}
      onAccessibilityAction={e => { if (e.actionName === "actions") open(); }}
      activeStyle={canOpen() ? { opacity: 0.85 } : undefined}
      style={{ alignSelf: p.user ? "flex-end" : "stretch", maxWidth: "100%", paddingHorizontal: 16,
      paddingVertical: p.mobile ? 8 : 16, borderWidth: p.user ? 0 : 1, borderColor: C.line, borderRadius: 16,
      borderTopLeftRadius: p.user ? 16 : 4, borderTopRightRadius: p.user ? 4 : 16,
      backgroundColor: p.user ? C.ink : C.subtle }}>
      <Text style={{ color: p.user ? C.paper : C.ink, fontSize: 14, lineHeight: 24 }}>{p.content}</Text>
    </View>
    {!p.mobile && p.saved?.role === "assistant" && <CopyMessage ui={p.ui} content={p.content} />}
  </View>;
}

export function Transcript(p: ChatProps) {
  const ui = p.ui;
  const speaker = () => ui.chat().cardSnapshots.find(card => card.category === "角色卡")?.name ?? "助手";
  const gap = p.mobile ? 16 : 24;
  // Keep the pending pair in the list even when there are no saved rows yet.
  // The row observes streamed text directly, so new tokens do not rebuild the list.
  const rows = () => ui.inPlace() ? [...ui.inPlace()!.prefix, null] :
    ui.sending() && !ui.replacing() ? [...ui.chat().messages, null] : ui.chat().messages;
  return <View testID="消息内容" style={{ flex: 1, minHeight: 0, width: "100%", alignSelf: "center", maxWidth: p.mobile ? "100%" : 896 }}>
    <List testID="消息列表" ref={ui.setList} each={rows()} keyExtractor={m => m ? "saved:" + m.id : "pending"}
      style={{ flex: 1 }} contentStyle={{ padding: gap, gap }} estimatedItemSize={120} initialScrollAtEnd
      maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 64 }}>
      {message => <View style={{ gap }}>
        {message() ? <Message ui={ui} mobile={p.mobile} user={message()?.role === "user"}
          speaker={message()?.role === "user" ? "我" : speaker()} content={message()?.content ?? ""} createdAt={message()?.createdAt}
          saved={message() ?? undefined} /> :
          <View style={{ gap }}>
            <Message ui={ui} mobile={p.mobile} user speaker="我" content={ui.inPlace()?.text ?? ui.draft()} />
            <Message ui={ui} mobile={p.mobile} speaker={speaker()} content={ui.partial() || "正在回复…"} />
          </View>}
      </View>}
    </List>
  </View>;
}

export function Composer(p: ChatProps & { tools: JSX.Element; model: JSX.Element }) {
  const ui = p.ui;
  const compressing = () => !!ui.compression()?.controller;
  const status = () => compressing() ? ui.compression()?.status : ui.budgetHint() || ui.compression()?.status;
  return <View style={{ gap: 8 }}>
    {!!status() && status() !== ui.error() && <View style={{ ...row, gap: 8 }}>
      <Text role="status" style={{ ...small, flex: 1 }}>{status()}</Text>
      {compressing() && <Button accessibilityLabel="取消压缩" onPress={ui.cancelCompression}
        style={{ ...box, ...center, borderRadius: 8, paddingHorizontal: 12, minHeight: 30 }}
        hoverStyle={{ backgroundColor: C.hover }} focusVisibleStyle={focus}>
        <Text style={label}>取消压缩</Text>
      </Button>}
    </View>}
    {!!ui.error() && <Text role="status" style={{ ...body, color: "#a33126" }}>{ui.error()}</Text>}
    <View testID="聊天输入框" style={{ ...box, gap: 4, paddingHorizontal: 16, paddingVertical: 8, borderRadius: 16 }}
      focusWithinStyle={{ borderColor: C.ink }}>
      <Input accessibilityLabel="消息草稿" placeholder={p.mobile ? "输入消息..." : "输入你的行动或对话内容..."}
        multiline submitBehavior={p.mobile ? "newline" : "submit"} onSubmit={ui.send}
        value={ui.sending() ? "" : ui.draft()} disabled={ui.sending() || ui.cleared()} onChange={e => ui.changeDraft(e.value)}
        style={{ height: 32, paddingHorizontal: 0, paddingVertical: 4, fontSize: 14, lineHeight: 24,
          color: C.ink, placeholderColor: C.muted }} />
      <View style={{ ...row, gap: 8 }}>
        {p.tools}
        <ContextPanel ui={ui} mobile={p.mobile} />
        <View style={{ flex: 1, minWidth: 0, alignItems: "flex-end" }}>{p.model}</View>
        <Button accessibilityLabel={ui.sending() ? "停止" : "发送消息"} onPress={ui.sending() ? ui.stop : ui.send}
          disabled={ui.committing() || (!ui.sending() && (!ui.draft().trim() || ui.changing() || ui.cleared()))}
          style={{ ...center, width: 32, height: 32, borderRadius: 12, backgroundColor: C.ink }}
          hoverStyle={{ opacity: 0.9 }} focusVisibleStyle={focus}>
          <Icon name={ui.sending() ? "stop" : "send"} size={18} color={C.paper} />
        </Button>
      </View>
    </View>
  </View>;
}

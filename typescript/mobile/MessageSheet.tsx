import { Clipboard, keyboardFrame, reduceMotion, safeArea, Scroll, signal, Text, View, windowSize, type ViewRef } from "nsh";
import { Button, Input, Sheet } from "nsh/base";
import { Icon, type IconName } from "../shared/Icon";
import { body, C, center, focus, mono, row } from "../shared/theme";
import { box, caption, title } from "../shared/chat/ChatFields";
import { timeLabel, type ChatProps } from "../shared/chat/ConversationParts";
import { locate, samePath, type Redo } from "../shared/chat/branches";
import { listBranches, listVersions } from "../shared/storage";
import type { Branch, Version } from "../shared/persistence/types";

type Page = "消息操作" | "编辑消息" | "编辑并重发" | "指导重生成" | "消息版本" | "回答版本" | "对话分支";
const sources: Record<string, string> = { send: "原始消息", resend: "重新发送", "edit-resend": "编辑并重发",
  regenerate: "重新生成", guided: "指导重生成" };
const preview = { ...body, numberOfLines: 2, textOverflow: "ellipsis" } as const;
const line = { borderTopWidth: 1, borderTopColor: C.line };

function Action(p: { name: string; icon: IconName; press: () => void; detail?: string; disabled?: boolean }) {
  return <Button accessibilityLabel={p.name} onPress={p.press} focusVisibleStyle={focus} disabled={p.disabled}
    style={{ ...row, minHeight: 48, gap: 12, borderRadius: 8, paddingHorizontal: 6 }} activeStyle={{ backgroundColor: C.hover }}>
    <Icon name={p.icon} size={18} /><Text style={{ ...body, color: C.ink, fontSize: 14, flex: 1 }}>{p.name}</Text>
    {p.detail !== undefined && <Text style={mono}>{p.detail}</Text>}
  </Button>;
}

export function MessageSheet(p: ChatProps) {
  const ui = p.ui;
  const source = ui.chat();
  const targetMessageId = ui.action()!;
  const { target, message, turns, greeting } = locate(source, targetMessageId);
  const user = message.role === "user";
  const speaker = user ? "我" : source.cardSnapshots.find(card => card.category === "角色卡")?.name ?? "助手";
  const retry = ui.retry()?.targetMessageId === targetMessageId ? ui.retry() : undefined;
  const page = signal<Page>(retry?.mode === "guided" ? "指导重生成" : retry?.mode === "edit-resend" ? "编辑并重发" : "消息操作");
  const text = signal(retry?.mode === "guided" ? retry.guidance : retry?.mode === "edit-resend" ? retry.text : message.content);
  const reference = signal(retry?.mode === "guided" ? retry.referenceOriginal : true);
  const expanded = signal(false);
  const confirm = signal(false);
  const busy = signal(false);
  const choices = signal<(Branch | Version)[]>([]);
  const editor = () => page() === "编辑消息" || page() === "编辑并重发" || page() === "指导重生成";
  const guided = () => page() === "指导重生成";
  const dirty = () => editor() && text() !== (guided() ? "" : message.content);
  const blocked = () => busy() || ui.changing() || ui.sending();
  const affected = () => ui.chat().summaries.some(s => s.lastTurn >= (target?.turn ?? 0));
  const inset = () => keyboardFrame().height ? 0 : safeArea().bottom;
  const available = () => Math.max(130, windowSize().height - keyboardFrame().height - safeArea().top - inset() - 48);
  let panel: ViewRef | undefined;
  function show(next: Page) {
    if (!reduceMotion()) panel?.animateLayout({ type: "easeOut", duration: 180 });
    ui.error.set("");
    confirm.set(false);
    text.set(next === "指导重生成" ? "" : message.content);
    expanded.set(false);
    reference.set(true);
    page.set(next);
  }
  function back() {
    if (busy() || ui.changing()) return;
    if (confirm()) { confirm.set(false); return; }
    if (dirty()) { confirm.set(true); return; }
    if (page() !== "消息操作") show("消息操作");
    else ui.resetAction();
  }
  async function run(work: () => Promise<void>) {
    if (blocked()) return;
    busy.set(true);
    try { await work(); }
    catch (e) { ui.error.set(e instanceof Error ? e.message : "操作失败，请重试"); }
    finally { busy.set(false); }
  }
  function options(versions: boolean) {
    void run(async () => {
      if (!samePath(source, ui.chat())) throw new Error("对话已变更，请重新打开");
      choices.set(versions ? await listVersions(source.id, targetMessageId) : await listBranches(source.id));
      show(versions ? user ? "消息版本" : "回答版本" : "对话分支");
    });
  }
  async function copy() {
    ui.action.set(undefined);
    try { ui.notify(await Clipboard.writeText(message.content) === "failed" ? "复制失败" : "已复制内容"); }
    catch { ui.notify("复制失败"); }
  }
  function submit() {
    if (blocked() || !text().trim()) return;
    if (page() === "编辑消息") {
      void run(() => ui.changeHistory(source, { id: targetMessageId, content: text() }));
      return;
    }
    const request: Redo = guided() ? { mode: "guided", targetMessageId, guidance: text(), referenceOriginal: reference() } :
      { mode: "edit-resend", targetMessageId, text: text() };
    void ui.generate(request, source);
  }
  const primary = () => guided() ? "重新生成" : page() === "编辑消息" ? "保存" : "重新发送";
  return <Sheet side="bottom" open={!!ui.action()} accessibilityLabel="消息操作面板" closeOnEscape={false}
    closeOnBackdropPress={false} closeOnSwipe={page() === "消息操作" && !busy()} onCancel={back}
    backdropStyle={{ backgroundColor: "#1111114D" }} popupStyle={{ backgroundColor: C.paper, borderTopLeftRadius: 16,
      borderTopRightRadius: 16, paddingTop: 12, paddingBottom: 16 + inset(), paddingLeft: 16 + safeArea().left,
      paddingRight: 16 + safeArea().right }}>
    <View ref={node => { panel = node; }} style={{ maxHeight: available(), gap: 8 }}>
      <View style={{ ...row, gap: 8, minHeight: 40 }}>
        {page() !== "消息操作" && <Button accessibilityLabel="返回消息操作" onPress={back} focusVisibleStyle={focus}
          style={{ ...center, width: 36, height: 36 }}><Icon name="back" size={18} /></Button>}
        <Text role="header" style={{ ...title, flex: 1, numberOfLines: 1, textOverflow: "ellipsis" }}>
          {page() === "消息操作" ? speaker : page()}
        </Text>
        <Text style={mono}>{timeLabel(message.createdAt)}</Text>
        <Button accessibilityLabel="关闭消息操作" onPress={back} focusVisibleStyle={focus} hitSlop={4}
          style={{ ...center, width: 36, height: 36 }}><Icon name="close" size={18} /></Button>
      </View>
      {confirm() ? <View style={{ gap: 6 }}>
        <Text style={body}>放弃尚未提交的内容？</Text>
        <Action name="继续编辑" icon="edit" press={() => confirm.set(false)} />
        <Action name="放弃修改" icon="close" press={() => { ui.retry.set(undefined); show("消息操作"); }} />
      </View> : <Scroll testID="消息操作内容" style={{ flexShrink: 1, minHeight: 0 }} keyboardShouldPersistTaps="handled">
        {page() === "消息操作" ? <View>
          <Text style={{ ...preview, marginBottom: 12 }}>{message.content}</Text>
          <View style={line}><Action name="复制" icon="copy" press={copy} /></View>
          {!ui.sending() && <View>
            {(target || greeting) && <Action name="编辑" icon="edit" press={() => show("编辑消息")} />}
            {target && <View style={line}>
              <Action name={user ? "重新发送" : "重新生成"} icon={user ? "send" : "sync"} disabled={blocked()}
                press={() => void ui.generate({ mode: user ? "resend" : "regenerate", targetMessageId }, source)} />
              <Action name={user ? "编辑并重发" : "指导重生成"} icon="tune" press={() => show(user ? "编辑并重发" : "指导重生成")} />
            </View>}
            <View style={line}>
              {!!message.versions && <Action name={user ? "消息版本" : "回答版本"} icon="cards"
                detail={message.version + "/" + message.versions} press={() => options(true)} />}
              <Action name="对话分支" icon="forum" press={() => options(false)} />
            </View>
          </View>}
        </View> : editor() ? <View style={{ gap: 8 }}>
          {guided() && <View style={{ gap: 4 }}>
            <Text style={caption}>原回答</Text><Text style={expanded() ? body : preview}>{message.content}</Text>
            <Button accessibilityLabel={expanded() ? "收起原回答" : "展开原回答"} onPress={() => expanded.set(!expanded())}
              style={{ alignSelf: "flex-end", padding: 4 }}><Text style={body}>{expanded() ? "收起" : "展开"}</Text></Button>
            <Text style={caption}>生成要求</Text>
          </View>}
          <Input accessibilityLabel={guided() ? "生成要求" : "消息正文"} multiline value={text()} submitBehavior="newline"
            disabled={blocked()} onChange={e => { text.set(e.value); ui.error.set(""); }}
            style={{ ...box, ...body, color: C.ink, padding: 12, height: Math.min(220, Math.max(82, available() * 0.3)) }} />
          <Text style={{ ...mono, alignSelf: "flex-end" }}>{Array.from(text()).length} 字</Text>
          {guided() && <Action name="参考原回答" icon="eye" detail={reference() ? "开" : "关"} press={() => reference.set(!reference())} />}
          <Text style={body}>{guided() ? "生成要求仅发送给本次使用的模型服务，不加入聊天记录。" : page() === "编辑消息" ?
            "仅修改当前分支，保留后续对话。" : `将从第 ${target!.turn} 轮开始新分支，保留原有的 ${turns - target!.turn} 轮后续对话。`}</Text>
          {page() === "编辑消息" && affected() && <Text style={{ ...body, color: "#A33126" }}>
            保存后将恢复受影响的对话原文，原摘要可在「失效摘要」中查看。
          </Text>}
        </View> : <View>{choices().map((choice, index) => {
          const selected = choice.branchId === source.branchId;
          const name = "id" in choice ? `版本 ${index + 1}` : choice.branchId === 1 ? "原始剧情" : "分支 " + String(choice.branchId).padStart(2, "0");
          return <Button accessibilityLabel={name} selected={selected} onPress={() => void run(() => ui.changeHistory(source,
            { branch: choice.branchId, message: "id" in choice ? choice.id : undefined }))}
            style={{ ...line, minHeight: 56, paddingVertical: 12, gap: 4 }} focusVisibleStyle={focus} activeStyle={{ backgroundColor: C.hover }}>
            <View style={{ ...row, gap: 8 }}><Text style={{ ...body, flex: 1, color: C.ink }}>{name}</Text>
              {selected && <Icon name="check" size={16} />}</View>
            <Text style={caption}>{"id" in choice ? `${sources[choice.source] ?? "原始消息"} · ${timeLabel(choice.createdAt)} · 后续 ${choice.turns - choice.forkTurn} 轮` :
              (choice.forkTurn ? `第 ${choice.forkTurn} 轮分叉 · ` : "") + `共 ${choice.turns} 轮`}</Text>
            <Text style={preview}>{choice.preview}</Text>
          </Button>;
        })}</View>}
      </Scroll>}
      {!!ui.error() && <Text role="status" style={{ ...body, color: "#A33126" }}>{ui.error()}</Text>}
      {editor() && !confirm() && <Button accessibilityLabel={primary()} onPress={submit}
        disabled={blocked() || !text().trim() || (page() === "编辑消息" && !dirty())} disabledStyle={{ opacity: 0.4 }}
        style={{ ...center, minHeight: 48, borderRadius: 12, backgroundColor: C.ink }}>
        <Text style={{ ...title, color: C.paper }}>{primary()}</Text>
      </Button>}
    </View>
  </Sheet>;
}

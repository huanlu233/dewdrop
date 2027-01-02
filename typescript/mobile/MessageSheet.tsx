import { keyboardFrame, reduceMotion, safeArea, Scroll, Text, View, windowSize, type ViewRef } from "nsh";
import { Button, Input, Sheet } from "nsh/base";
import { Icon, type IconName } from "../shared/Icon";
import { body, C, center, focus, mono, row } from "../shared/theme";
import { box, caption, title } from "../shared/chat/ChatFields";
import { timeLabel, type ChatProps } from "../shared/chat/ConversationParts";
import { copyMessage, messageActions, type MessagePage } from "../shared/chat/messageActions";
import { MessageHistory } from "../shared/chat/MessageHistory";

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
  const actions = messageActions(ui);
  const { source, targetMessageId, target, message, greeting, user, speaker, page, text, reference, expanded, confirm,
    busy, editor, guided, dirty, blocked, affected, primary, options, submit } = actions;
  const inset = () => keyboardFrame().height ? 0 : safeArea().bottom;
  const available = () => Math.max(130, windowSize().height - keyboardFrame().height - safeArea().top - inset() - 48);
  let panel: ViewRef | undefined;
  function show(next: MessagePage) {
    if (!reduceMotion()) panel?.animateLayout({ type: "easeOut", duration: 180 });
    ui.error.set("");
    confirm.set(false);
    text.set(next === "指导重生成" ? "" : message.content);
    expanded.set(false);
    reference.set(true);
    page.set(next);
  }
  function back() {
    if (busy() || ui.changing() || (editor() && ui.sending())) return;
    if (confirm()) { confirm.set(false); return; }
    if (dirty()) { confirm.set(true); return; }
    if (page() !== "消息操作") { actions.discard(); show("消息操作"); }
    else actions.dismiss();
  }
  function copy() {
    ui.action.set(undefined);
    void copyMessage(ui, message.content);
  }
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
        <Action name="放弃修改" icon="close" press={() => { actions.discard(); show("消息操作"); }} />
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
          <Text style={body}>{actions.hint()}</Text>
          {page() === "编辑消息" && affected() && <Text style={{ ...body, color: "#A33126" }}>
            保存后将恢复受影响的对话原文，原摘要可在「失效摘要」中查看。
          </Text>}
        </View> : <MessageHistory actions={actions} mobile />}
      </Scroll>}
      {!!ui.error() && <Text role="status" style={{ ...body, color: "#A33126" }}>{ui.error()}</Text>}
      {editor() && !confirm() && <Button accessibilityLabel={primary()} onPress={submit}
        disabled={actions.disabled()} disabledStyle={{ opacity: 0.4 }}
        style={{ ...center, minHeight: 48, borderRadius: 12, backgroundColor: C.ink }}>
        <Text style={{ ...title, color: C.paper }}>{primary()}</Text>
      </Button>}
    </View>
  </Sheet>;
}

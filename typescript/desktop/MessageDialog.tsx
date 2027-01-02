import { reduceMotion, Scroll, Text, View, windowSize } from "nsh";
import { Button, Dialog, Input } from "nsh/base";
import { Icon } from "../shared/Icon";
import { body, C, center, focus, mono, row } from "../shared/theme";
import { box, caption, label, title } from "../shared/chat/ChatFields";
import { timeLabel, type ChatProps } from "../shared/chat/ConversationParts";
import { MessageHistory } from "../shared/chat/MessageHistory";
import { messageActions } from "../shared/chat/messageActions";

function Command(p: { name: string; press: () => void; primary?: boolean; disabled?: boolean }) {
  return <Button testID={p.primary ? "消息操作确认" : undefined} accessibilityLabel={p.name}
    onPress={p.press} disabled={p.disabled} focusVisibleStyle={focus}
    style={{ ...box, ...center, borderRadius: 8, minHeight: 36, paddingHorizontal: 16,
      backgroundColor: p.primary ? C.ink : C.paper, borderColor: p.primary ? C.ink : C.line }}
    hoverStyle={{ backgroundColor: p.primary ? C.secondary : C.hover }} disabledStyle={{ opacity: 0.4 }}>
    <Text style={{ ...label, color: p.primary ? C.paper : C.ink }}>{p.name}</Text>
  </Button>;
}

export function MessageDialog(p: ChatProps) {
  const ui = p.ui;
  const a = messageActions(ui);
  const width = () => Math.min(a.confirm() ? 380 : 560, windowSize().width - 48);
  const height = () => Math.min(a.confirm() ? 164 : a.guided() ? 520 : a.editor() ? 432 :
    Math.min(480, 108 + Math.max(1, a.choices().length) * 112), windowSize().height - 64);
  function cancel() {
    if (a.blocked()) return;
    if (a.confirm()) a.confirm.set(false);
    else if (a.dirty()) a.confirm.set(true);
    else a.dismiss();
  }
  return <Dialog open={!!ui.action()} animation={reduceMotion() ? "none" : "fade"} accessibilityLabel={a.confirm() ? "放弃修改确认" : a.page()}
    closeOnEscape={false} closeOnBackdropPress={false} onCancel={cancel} backdropTestID="消息操作遮罩"
    backdropStyle={{ backgroundColor: "#1111114d" }}
    style={{ ...box, position: "absolute", padding: 20, gap: 14, width: width(), height: height(),
      left: (windowSize().width - width()) / 2, top: (windowSize().height - height()) / 2 }}>
    <View style={{ ...row, gap: 12 }}>
      <Text role="header" style={{ ...title, flex: 1 }}>{a.confirm() ? "放弃尚未提交的内容？" : a.page()}</Text>
      {a.editor() && !a.confirm() && <Text style={{ ...caption, maxWidth: "50%", numberOfLines: 1, textOverflow: "ellipsis" }}>
        {a.speaker} · {timeLabel(a.message.createdAt)}
      </Text>}
      <Button accessibilityLabel="关闭消息操作" onPress={cancel} disabled={a.blocked()} focusVisibleStyle={focus}
        style={{ ...center, width: 28, height: 28, borderRadius: 6 }} hoverStyle={{ backgroundColor: C.hover }}>
        <Icon name="close" size={16} color={C.secondary} />
      </Button>
    </View>
    {a.confirm() ? <View style={{ flex: 1, justifyContent: "space-between" }}>
      <Text style={body}>关闭后将丢失本次输入。</Text>
      <View style={{ ...row, gap: 8, justifyContent: "flex-end" }}>
        <Command name="放弃修改" press={a.dismiss} />
        <Command name="继续编辑" primary press={() => a.confirm.set(false)} />
      </View>
    </View> : <View style={{ flex: 1, minHeight: 0, gap: 12 }}>
      <Scroll testID="消息操作内容" style={{ flex: 1, minHeight: 0 }} contentStyle={{ flexGrow: 1 }}>
        {a.editor() ? <View style={{ flexGrow: 1, gap: 10 }}>
          {a.guided() && <View style={{ gap: 6 }}>
            <View style={{ ...row, justifyContent: "space-between" }}>
              <Text style={label}>原回答</Text>
              <Button accessibilityLabel={a.expanded() ? "收起原回答" : "展开原回答"} onPress={() => a.expanded.set(!a.expanded())}
                style={{ ...center, paddingHorizontal: 8, minHeight: 24, borderRadius: 6, gap: 4 }}
                focusVisibleStyle={focus} hoverStyle={{ backgroundColor: C.hover }}>
                <Text style={body}>{a.expanded() ? "收起" : "展开"}</Text>
              </Button>
            </View>
            <Text style={a.expanded() ? body : { ...body, numberOfLines: 2, textOverflow: "ellipsis" }}>
              {a.expanded() ? a.message.content : a.message.content.replace(/\s+/g, " ").trim()}
            </Text>
          </View>}
          <View style={{ ...row, justifyContent: "space-between" }}>
            <Text style={label}>{a.guided() ? "生成要求" : "消息正文"}</Text>
            <Text style={mono}>{Array.from(a.text()).length} 字</Text>
          </View>
          <Input accessibilityLabel={a.guided() ? "生成要求" : "消息正文"} multiline autoFocus submitBehavior="newline"
            value={a.text()} disabled={a.blocked()} onChange={e => { a.text.set(e.value); ui.error.set(""); }}
            style={{ ...box, ...body, color: C.ink, fontSize: 14, lineHeight: 22, flexGrow: 1, height: a.guided() ? 108 : 160,
              padding: 12, borderRadius: 8 }} focusStyle={{ borderColor: C.ink }} />
          {a.guided() && <Button accessibilityLabel="参考原回答" selected={a.reference()} disabled={a.blocked()}
            onPress={() => { a.reference.set(!a.reference()); ui.error.set(""); }} focusVisibleStyle={focus}
            style={{ ...row, cursor: "pointer", alignSelf: "flex-start", minHeight: 28, gap: 8, borderRadius: 6 }}
            hoverStyle={{ backgroundColor: C.hover }}>
            <View style={{ ...center, width: 16, height: 16, borderWidth: 1, borderRadius: 4,
              backgroundColor: a.reference() ? C.ink : C.paper, borderColor: a.reference() ? C.ink : C.muted }}>
              {a.reference() && <Icon name="check" size={14} color={C.paper} />}
            </View>
            <Text style={label}>参考原回答</Text>
          </Button>}
          <Text style={body}>{a.hint()}</Text>
          {a.page() === "编辑消息" && a.affected() && <Text style={{ ...body, color: "#a33126" }}>
            保存后将恢复受影响的对话原文，原摘要可在「失效摘要」中查看。
          </Text>}
        </View> : a.busy() && !a.choices().length ? <Text style={body}>正在读取…</Text> : <MessageHistory actions={a} />}
      </Scroll>
      {!!ui.error() && <Text role="status" style={{ ...body, color: "#a33126", numberOfLines: 3, textOverflow: "ellipsis" }}>{ui.error()}</Text>}
      {a.editor() && <View style={{ ...row, gap: 8, justifyContent: "flex-end" }}>
        <Command name="取消" press={cancel} disabled={a.blocked()} />
        <Command name={a.primary()} primary press={a.submit} disabled={a.disabled()} />
      </View>}
    </View>}
  </Dialog>;
}

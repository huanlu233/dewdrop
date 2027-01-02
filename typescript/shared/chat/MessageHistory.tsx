import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../Icon";
import { body, C, focus, row } from "../theme";
import { caption } from "./ChatFields";
import { timeLabel } from "./ConversationParts";
import { branchName, type messageActions } from "./messageActions";

const sources: Record<string, string> = { send: "原始消息", resend: "重新发送", "edit-resend": "编辑并重发",
  regenerate: "重新生成", guided: "指导重生成" };

export function MessageHistory(p: { actions: ReturnType<typeof messageActions>; mobile?: boolean }) {
  const a = p.actions;
  return <View>{a.choices().map((choice, index) => {
    const selected = choice.branchId === (a.source.branchId ?? 1);
    const name = "id" in choice ? "版本 " + (index + 1) : branchName(choice.branchId);
    return <Button accessibilityLabel={name} selected={selected} disabled={a.blocked()} onPress={() => a.select(choice)}
      style={{ borderTopWidth: 1, borderTopColor: C.line, minHeight: 56, paddingVertical: 12, gap: 4,
        paddingHorizontal: p.mobile ? 0 : 12, cursor: "pointer", backgroundColor: selected && !p.mobile ? C.subtle : C.paper }}
      focusVisibleStyle={{ ...focus, outlineOffset: -2 }} hoverStyle={{ backgroundColor: C.hover }} activeStyle={{ backgroundColor: C.hover }}>
      <View style={{ ...row, gap: 8 }}><Text style={{ ...body, flex: 1, color: C.ink, fontWeight: 600 }}>{name}</Text>
        {selected && <Icon name="check" size={16} />}</View>
      <Text style={caption}>{"id" in choice ? `${sources[choice.source] ?? "原始消息"} · ${timeLabel(choice.createdAt)} · 后续 ${choice.turns - choice.forkTurn} 轮` :
        (choice.forkTurn ? `第 ${choice.forkTurn} 轮分叉 · ` : "") + `共 ${choice.turns} 轮`}</Text>
      <Text style={{ ...body, numberOfLines: 2, textOverflow: "ellipsis" }}>{choice.preview.replace(/\s+/g, " ").trim()}</Text>
    </Button>;
  })}</View>;
}

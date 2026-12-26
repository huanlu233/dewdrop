import { Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "./Icon";
import { box, caption, label, title } from "./chat/ChatFields";
import type { Card, NewChatUI } from "./chat/newChat";
import { body, C, center, focus, mono, row } from "./theme";

const icons = { 角色卡: "person", 世界书: "world", 补充卡: "tune" } as const;
type PickerProps = { ui: NewChatUI; inset: number; compact?: boolean };
const action = { ...center, ...box, borderRadius: 8, height: 36, paddingHorizontal: 16 };
const cardHeight = 129;
export const pickerGap = 8;
export const pickerBarsHeight = 71 + 52 + 69; // Header, search bar and footer.
export function listHeight(rows: number) {
  return 32 + rows * cardHeight + Math.max(0, rows - 1) * pickerGap;
}

export function PickerHeader(p: PickerProps & { subtitle: string }) {
  const ui = p.ui;
  return <View style={{ ...row, gap: 8, paddingHorizontal: p.inset, paddingVertical: p.compact ? 6 : 16,
    borderBottomWidth: 1, borderBottomColor: C.line }}>
    <View style={{ ...row, ...box, justifyContent: "center", width: 32, height: 32,
      backgroundColor: C.subtle, borderRadius: 8 }}>
      <Icon name={icons[ui.category()]} size={18} />
    </View>
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text role="header" style={title}>{"选择" + ui.category()}</Text>
      {!p.compact && <Text style={{ ...caption, numberOfLines: 1, textOverflow: "ellipsis" }}>{p.subtitle}</Text>}
    </View>
    <Button accessibilityLabel="关闭卡片选择" onPress={ui.close} hitSlop={6}
      style={{ ...center, width: 32, height: 32, borderRadius: 8 }}
      hoverStyle={{ backgroundColor: C.hover }} activeStyle={{ backgroundColor: C.line }} focusVisibleStyle={focus}>
      <Icon name="close" size={18} color={C.secondary} />
    </Button>
  </View>;
}

export function PickerSearch(p: PickerProps) {
  const ui = p.ui;
  return <View style={{ ...row, gap: 8, paddingTop: p.compact ? 6 : 16, paddingHorizontal: p.inset }}>
    <View style={{ ...box, ...row, flex: 1, minWidth: 0, borderRadius: 8, paddingHorizontal: 8,
      gap: 8, backgroundColor: C.subtle }} focusWithinStyle={{ borderColor: C.ink, backgroundColor: C.paper }}>
      <Icon name="search" size={16} color={C.muted} />
      <Input accessibilityLabel="搜索卡片" placeholder={"搜索" + ui.category() + "名称或简介..."} value={ui.query()}
        onChange={e => ui.query.set(e.value)} style={{ ...body, flex: 1, minWidth: 0, padding: 0,
          height: 34, color: C.ink, placeholderColor: C.muted }} />
    </View>
    <Button accessibilityLabel="清空已选" disabled={!ui.draft().length} onPress={() => ui.draft.set([])}
      style={{ ...action, paddingHorizontal: 10 }} disabledStyle={{ opacity: 0.4 }} hitSlop={4}
      hoverStyle={{ backgroundColor: C.hover }} activeStyle={{ backgroundColor: C.line }} focusVisibleStyle={focus}>
      <Text style={{ ...caption, color: C.secondary }}>清空已选</Text>
    </Button>
  </View>;
}

export function PickerCard(p: { ui: NewChatUI; card: Card }) {
  const checked = () => p.ui.draft().includes(p.card.id);
  return <Button accessibilityLabel={p.card.name} accessibilityHint={p.card.description}
    selected={checked()} onPress={() => p.ui.toggle(p.card.id)}
    style={{ ...box, padding: 16, gap: 8, cursor: "pointer", minHeight: cardHeight }}
    selectedStyle={{ borderColor: C.ink, backgroundColor: C.subtle, outlineWidth: 1, outlineColor: C.ink, outlineOffset: 0 }}
    hoverStyle={{ backgroundColor: C.hover, borderColor: checked() ? C.ink : C.muted }}
    activeStyle={{ backgroundColor: C.line }} focusVisibleStyle={focus}>
    <View style={{ ...row, gap: 8 }}>
      <Text style={{ ...label, flex: 1, fontWeight: 600 }}>{p.card.name}</Text>
      <View style={{ ...row, justifyContent: "center", borderRadius: 4, width: 16, height: 16,
        borderWidth: 1, backgroundColor: checked() ? C.ink : C.paper, borderColor: checked() ? C.ink : C.line }}>
        {checked() && <Icon name="check" size={12} color={C.paper} />}
      </View>
    </View>
    <Text style={{ ...body, numberOfLines: 2, textOverflow: "ellipsis" }}>{p.card.description}</Text>
    <View style={{ borderTopColor: "#e4e4e799", borderTopWidth: 1, paddingTop: 4, marginTop: "auto" }}>
      <Text style={mono}>{p.card.date}</Text>
    </View>
  </Button>;
}

export function NoMatches() {
  return <Text style={{ ...body, textAlign: "center", color: C.muted, paddingVertical: 24 }}>没有找到匹配的卡片</Text>;
}

export function PickerFooter(p: PickerProps & { bottom?: number }) {
  const ui = p.ui;
  return <View style={{ ...row, paddingHorizontal: p.inset, paddingTop: p.compact ? 6 : 16,
    paddingBottom: (p.compact ? 6 : 16) + (p.bottom ?? 0), gap: 8, borderTopWidth: 1,
    borderTopColor: C.line, backgroundColor: C.subtle }}>
    <Text style={{ ...body, flex: 1, color: ui.draft().length ? C.secondary : C.muted }}>
      {ui.draft().length ? "已选 " + ui.draft().length + " 项" : "暂未选择"}
    </Text>
    <Button accessibilityLabel="取消" onPress={ui.close} hitSlop={4} style={action}
      hoverStyle={{ backgroundColor: C.hover }} activeStyle={{ backgroundColor: C.line }} focusVisibleStyle={focus}>
      <Text style={{ ...label, color: C.secondary }}>取消</Text>
    </Button>
    <Button accessibilityLabel="确认选择" onPress={ui.confirm} hitSlop={4}
      style={{ ...action, backgroundColor: C.ink, borderColor: C.ink }}
      hoverStyle={{ opacity: 0.9 }} activeStyle={{ opacity: 0.75 }} focusVisibleStyle={focus}>
      <Text style={{ ...label, color: C.paper }}>确认选择</Text>
    </Button>
  </View>;
}

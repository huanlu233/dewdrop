import { signal, Text, View, windowSize, type JSX } from "nsh";
import { Button, ContextMenu, MenuItem, MenuSeparator, Tooltip } from "nsh/base";
import { Icon, type IconName } from "../shared/Icon";
import { C, center, focus, mono, row } from "../shared/theme";
import { isPair } from "../shared/chat/branches";
import { branchName, copyMessage } from "../shared/chat/messageActions";
import { box, caption, label } from "../shared/chat/ChatFields";
import type { ConversationUI } from "../shared/chat/conversation";
import type { ConversationMessage } from "../shared/storage";

export type DesktopMessageProps = { ui: ConversationUI; message: ConversationMessage; index: number };
type Tool = { label: string; icon: IconName; press: () => void; detail?: string; disabled?: boolean;
  group?: "generate" | "history" };

function tools({ ui, message, index }: DesktopMessageProps, surface: "menu" | "toolbar") {
  const { id, role, version, versions } = message;
  const source = ui.chat();
  const user = role === "user";
  const start = user ? index : index - 1;
  const paired = isPair(source.messages[start], source.messages[start + 1]);
  const disabled = ui.changing() || ui.sending() || ui.cleared();
  const items: Tool[] = [{ label: "复制", icon: "copy", press: () => void copyMessage(ui, message.content) }];
  if (paired || (!user && index === 0)) {
    items.push({ label: "编辑", icon: "edit", disabled, press: () => ui.openAction(id, "编辑消息") });
  }
  if (paired) {
    const advanced = user ? "编辑并重发" : "指导重生成";
    items.push({ group: "generate", label: user ? "重新发送" : "重新生成", icon: user ? "send" : "sync", disabled,
      press: () => void ui.generate({ mode: user ? "resend" : "regenerate", targetMessageId: id }, source) },
      { group: "generate", label: advanced, icon: "tune", disabled, press: () => ui.openAction(id, advanced) });
  }
  if (versions) {
    const page = user ? "消息版本" : "回答版本";
    items.push({ group: "history", label: page, icon: "cards", detail: version + "/" + versions, disabled,
      press: () => ui.openAction(id, page) });
  }
  if (surface === "menu") {
    items.push({ group: "history", label: "对话分支", icon: "forum", detail: branchName(source.branchId ?? 1), disabled,
      press: () => ui.openAction(id, "对话分支") });
  }
  return items;
}

function menuItems(p: DesktopMessageProps) {
  const items = tools(p, "menu");
  return items.flatMap((item, i) => {
    const entry = <MenuItem testID={"右键 " + item.label} accessibilityLabel={item.label} accessibilityDescription={item.detail}
      onSelect={item.press} disabled={item.disabled} disabledStyle={{ opacity: 0.4 }}
      style={{ ...row, minHeight: 36, paddingHorizontal: 10, gap: 10, borderRadius: 7, cursor: item.disabled ? "default" : "pointer" }}
      focusStyle={{ backgroundColor: C.hover }} activeStyle={{ backgroundColor: C.line }}>
      <Icon name={item.icon} size={16} color={C.secondary} />
      <Text style={{ ...label, flex: 1 }}>{item.label}</Text>
      {item.detail && <Text style={caption}>{item.detail}</Text>}
    </MenuItem>;
    return i && item.group !== items[i - 1].group
      ? [<MenuSeparator style={{ marginVertical: 5, marginHorizontal: 8, height: 1, backgroundColor: C.line }} />, entry]
      : [entry];
  });
}

export function MessageContextMenu(p: DesktopMessageProps & { trigger: JSX.Element }) {
  const open = signal(false);
  const shift = signal({ x: 0, y: 0 });
  const margin = 10, offset = 4;
  return <ContextMenu presentation="popover" trigger={p.trigger} offset={offset} margin={margin}
    open={open()} onOpenChange={e => open.set(e.open)} closeOnPressOutside={false} onCancel={() => open.set(false)}
    onPosition={({ bounds: { origin, size }, placement }) => {
      // NSH places desktop popups against the display. Keep this one inside the chat window.
      const { width, height } = windowSize();
      const bottom = height - margin - size.height;
      const flip = placement === "bottom" && origin.y > bottom && origin.y >= size.height + 2 * offset + margin;
      shift.set({
        x: Math.max(margin, Math.min(origin.x, width - margin - size.width)) - origin.x,
        y: flip ? -size.height - 2 * offset : Math.max(margin, Math.min(origin.y, bottom)) - origin.y,
      });
    }}
    style={{ alignSelf: p.message.role === "user" ? "flex-end" : "flex-start", maxWidth: "100%" }}
    popupStyle={{ ...box, width: 196, padding: 5, boxShadow: "0 2px 5px #1111110a, 0 8px 24px #11111118",
      transform: [{ translateX: shift().x }, { translateY: shift().y }] }}>
    {menuItems(p)}
  </ContextMenu>;
}

export function MessageTools(p: DesktopMessageProps) {
  return <View style={{ ...row, gap: 2, alignSelf: p.message.role === "user" ? "flex-end" : "flex-start" }}>
    {tools(p, "toolbar").map(item => <Button testID={item.label + " " + p.message.id} accessibilityLabel={item.label}
      onPress={item.press} disabled={item.disabled} disabledStyle={{ opacity: 0.4 }} focusVisibleStyle={focus}
      tooltip={<Tooltip style={{ backgroundColor: C.ink, borderRadius: 5, paddingHorizontal: 8, paddingVertical: 4 }}>
        <Text style={{ fontSize: 12, color: C.paper }}>{item.label}</Text>
      </Tooltip>}
      style={{ ...center, minWidth: 28, height: 28, paddingHorizontal: 6, borderRadius: 6, gap: 4 }}
      hoverStyle={{ backgroundColor: C.hover }} activeStyle={{ backgroundColor: C.line }}>
      <Icon name={item.icon} size={15} color={C.secondary} />
      {item.detail && <Text style={{ ...mono, color: C.secondary }}>{item.detail}</Text>}
    </Button>)}
  </View>;
}

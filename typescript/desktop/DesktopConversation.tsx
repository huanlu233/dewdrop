import { View, Text, signal, windowSize } from "nsh";
import { Button, Popover } from "nsh/base";
import { DesktopSettings } from "./DesktopSettings";
import { MessageDialog } from "./MessageDialog";
import { MessageContextMenu, MessageTools } from "./MessageTools";
import { branchName } from "../shared/chat/messageActions";
import { conversationUI } from "../shared/chat/conversation";
import { column, ConversationNotice, ConversationTitle, Composer, small, Transcript, type ChatProps } from "../shared/chat/ConversationParts";
import { ModelButton, ModelPanel, ToolItems, ToolsButton } from "../shared/chat/ConversationControls";
import { getConversationExtensions } from "../shared/chat/conversationExtensions";
import { box } from "../shared/chat/ChatFields";
import { Icon } from "../shared/Icon";
import type { StoredConversation } from "../shared/storage";
import { C, center, focus, row } from "../shared/theme";

const panel = { ...box, width: 288, borderRadius: 16 };

function DesktopModels(p: ChatProps & { settings: () => void }) {
  const open = signal(false);
  return <Popover placement="top" align="end" offset={8} open={open()} onOpenChange={e => open.set(e.open)}
    accessibilityLabel="模型选择面板" trigger={<ModelButton ui={p.ui} />} style={{ maxWidth: "100%" }}
    popupStyle={{ ...box, width: 320, padding: 16, borderRadius: 16,
      boxShadow: "0 2px 5px #1111110a, 0 8px 24px #11111118" }}>
    <ModelPanel ui={p.ui} open={open()} close={() => open.set(false)} settings={p.settings} maxHeight={windowSize().height * 0.55} />
  </Popover>;
}

function DesktopTools(p: ChatProps) {
  const open = signal(false);
  return <View><Popover placement="top" align="start" offset={8}
    trigger={<ToolsButton />} popupStyle={{ ...panel, padding: 4 }} open={open()} onOpenChange={e => open.set(e.open)}>
    <View style={{ gap: 4 }}>
      <Text style={{ ...small, paddingHorizontal: 8, paddingTop: 4, color: C.muted }}>添加</Text>
      {!!getConversationExtensions().length && <ToolItems ui={p.ui} close={() => open.set(false)} />}
    </View>
  </Popover></View>;
}

export function DesktopConversation(p: { chat: StoredConversation; onBack: () => void }) {
  const ui = conversationUI(p.chat);
  const settings = signal(false);
  return <View style={{ flex: 1, backgroundColor: C.paper }}>
    {settings() ? <DesktopSettings models onBack={() => { if (ui.cleared()) { p.onBack(); return; } settings.set(false); void ui.refresh(); }} /> :
      <View style={{ flex: 1 }}>
        <View testID="聊天顶栏" style={{ borderBottomWidth: 1, borderBottomColor: C.line, paddingHorizontal: 24, paddingVertical: 16 }}>
          <View style={{ ...column, ...row, gap: 16 }}>
            <Button accessibilityLabel="返回" onPress={p.onBack} focusVisibleStyle={focus}
              style={{ ...box, ...center, gap: 4, borderRadius: 8, height: 26, paddingHorizontal: 8 }}
              hoverStyle={{ borderColor: C.ink }}>
              <Icon name="back" size={16} color={C.secondary} /><Text style={small}>返回</Text>
            </Button>
            <ConversationTitle ui={ui} />
            <View style={{ flex: 1 }} />
            {!!ui.chat().messages.length && <Button accessibilityLabel="对话分支" focusVisibleStyle={focus}
              disabled={ui.sending() || ui.changing() || ui.cleared()} disabledStyle={{ opacity: 0.4 }}
              onPress={() => ui.openAction(ui.chat().messages.at(-1)!.id, "对话分支")}
              style={{ ...center, ...box, height: 28, gap: 6, paddingHorizontal: 10, borderRadius: 8 }}
              hoverStyle={{ backgroundColor: C.hover }}>
              <Icon name="forum" size={15} color={C.secondary} />
              <Text style={small}>{branchName(ui.chat().branchId ?? 1)}</Text>
              <Icon name="chevron" size={12} color={C.muted} />
            </Button>}
          </View>
        </View>
        <Transcript ui={ui} tools={(message, index) => <MessageTools ui={ui} message={message} index={index} />}
          menu={(message, index, trigger) => <MessageContextMenu ui={ui} message={message} index={index} trigger={trigger} />} />
        {ui.action() && <MessageDialog ui={ui} />}
        <View testID="聊天底栏" style={{ borderTopWidth: 1, borderTopColor: C.line, paddingHorizontal: 24, paddingVertical: 16 }}>
          <View style={column}>
            <Composer ui={ui} tools={<DesktopTools ui={ui} />} model={<DesktopModels ui={ui} settings={() => settings.set(true)} />} />
          </View>
        </View>
        <ConversationNotice ui={ui} />
      </View>}
  </View>;
}

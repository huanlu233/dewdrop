import { View, Text, signal, safeArea, keyboardFrame, windowSize, type Signal } from "nsh";
import { Button, Sheet } from "nsh/base";
import { MobileSettings } from "./MobileSettings";
import { MessageSheet } from "./MessageSheet";
import { conversationUI } from "../shared/chat/conversation";
import { ConversationNotice, ConversationTitle, Composer, Transcript, type ChatProps } from "../shared/chat/ConversationParts";
import { ModelButton, ModelPanel, PanelClose, ToolItems, ToolsButton } from "../shared/chat/ConversationControls";
import { getConversationExtensions } from "../shared/chat/conversationExtensions";
import { box, title } from "../shared/chat/ChatFields";
import { Icon } from "../shared/Icon";
import type { StoredConversation } from "../shared/storage";
import { C, center, focus, row } from "../shared/theme";

const bottom = () => keyboardFrame().height ? 0 : safeArea().bottom;
const sheet = () => ({ backgroundColor: C.paper, borderTopLeftRadius: 16, borderTopRightRadius: 16,
  borderTopWidth: 1, borderTopColor: C.line, paddingTop: 16, paddingBottom: 16 + bottom(),
  paddingLeft: 16 + safeArea().left, paddingRight: 16 + safeArea().right });
const backdrop = { backgroundColor: "#1111114d" };
const listHeader = { ...row, gap: 8, justifyContent: "space-between", paddingBottom: 8,
  borderBottomWidth: 1, borderBottomColor: C.line } as const;

function MobileModels(p: ChatProps & { settings: () => void; open: Signal<boolean> }) {
  const open = p.open;
  const close = () => open.set(false);
  const available = () => windowSize().height - keyboardFrame().height - safeArea().top - bottom();
  return <View style={{ maxWidth: "100%" }}>
    <ModelButton ui={p.ui} mobile onPress={() => open.set(true)} />
    <Sheet side="bottom" open={open()} closeOnSwipe onOpenChange={close} accessibilityLabel="模型选择面板"
      backdropStyle={backdrop} popupStyle={sheet()}>
      <ModelPanel ui={p.ui} mobile open={open()} close={close} settings={p.settings}
        maxHeight={Math.max(52, available() * 0.75 - 78)} />
      <ConversationNotice ui={p.ui} mobile />
    </Sheet>
  </View>;
}

function MobileTools(p: ChatProps) {
  const open = signal(false);
  const close = () => open.set(false);
  return <View>
    <ToolsButton onPress={() => open.set(true)} />
    <Sheet side="bottom" open={open()} closeOnSwipe onOpenChange={close}
      accessibilityLabel="对话工具" backdropStyle={backdrop} popupStyle={{ ...sheet(), gap: 8 }}>
      <View style={listHeader}><Text style={title}>添加与模式</Text><PanelClose label="关闭对话工具" close={close} /></View>
      {!!getConversationExtensions().length && <ToolItems ui={p.ui} close={close} />}
    </Sheet>
  </View>;
}

export function MobileConversation(p: { chat: StoredConversation; onBack: () => void }) {
  const ui = conversationUI(p.chat);
  const settings = signal(false);
  const modelsOpen = signal(false);
  return <View style={{ flex: 1, backgroundColor: C.paper }}>
    {settings() ? <MobileSettings models inline onBack={() => { if (ui.cleared()) { p.onBack(); return; } settings.set(false); void ui.refresh(); }} /> :
      <View style={{ flex: 1, paddingTop: safeArea().top, paddingLeft: safeArea().left, paddingRight: safeArea().right,
        paddingBottom: bottom() }}>
        <View testID="聊天顶栏" style={{ ...row, gap: 8, borderBottomWidth: 1, borderBottomColor: C.line,
          paddingHorizontal: 16, paddingVertical: 8 }}>
          <Button accessibilityLabel="返回" onPress={p.onBack} hitSlop={4} focusVisibleStyle={focus}
            style={{ ...box, ...center, width: 36, height: 36, borderRadius: 18 }} hoverStyle={{ backgroundColor: C.hover }}>
            <Icon name="back" size={18} />
          </Button>
          <ConversationTitle ui={ui} mobile />
        </View>
        <Transcript ui={ui} mobile />
        {ui.action() && <MessageSheet ui={ui} />}
        <View testID="聊天底栏" style={{ borderTopWidth: 1, borderTopColor: C.line, paddingHorizontal: 16, paddingVertical: 8 }}>
          <Composer ui={ui} mobile tools={<MobileTools ui={ui} />}
            model={<MobileModels ui={ui} open={modelsOpen} settings={() => settings.set(true)} />} />
        </View>
        {!modelsOpen() && <ConversationNotice ui={ui} mobile />}
      </View>}
  </View>;
}

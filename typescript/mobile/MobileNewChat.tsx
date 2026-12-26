import { keyboardFrame, safeArea, Scroll, Text, View, windowSize } from "nsh";
import { Button, Sheet } from "nsh/base";
import { Icon } from "../shared/Icon";
import { body, C, center, focus, row } from "../shared/theme";
import { categories, createNewChatUI } from "../shared/chat/newChat";
import { box, caption, GroupHeading, ChatHeading, ChooseButton, NameField, PackageField, StartButton } from "../shared/chat/ChatFields";
import { listHeight, NoMatches, pickerBarsHeight, PickerCard, PickerFooter, pickerGap, PickerHeader, PickerSearch } from "../shared/PickerParts";

export function MobileNewChat(p: { onBack: () => void; onStart: Parameters<typeof createNewChatUI>[0] }) {
  const ui = createNewChatUI(p.onStart);
  const compact = () => windowSize().height - safeArea().top - safeArea().bottom < 730;
  const availableHeight = () => windowSize().height - safeArea().top - keyboardFrame().height;
  const shortSheet = () => availableHeight() < 420;
  const bottom = () => keyboardFrame().height ? 0 : safeArea().bottom;
  const sheetHeight = () => {
    const list = Math.min(windowSize().height * 0.55, listHeight(Math.max(1, ui.available().length)));
    return Math.min(availableHeight(), pickerBarsHeight + 1 + bottom() + list);
  };
  return <View style={{ flex: 1, backgroundColor: C.paper, paddingTop: safeArea().top,
    paddingBottom: safeArea().bottom, paddingLeft: safeArea().left, paddingRight: safeArea().right }}>
    <Button accessibilityLabel="返回" onPress={p.onBack} hitSlop={4} focusVisibleStyle={focus}
      style={{ ...center, ...box, marginLeft: 16, marginTop: 16, width: 40, height: 40, borderRadius: 20 }}
      activeStyle={{ backgroundColor: C.line }} hoverStyle={{ backgroundColor: C.hover }}>
      <Icon name="back" size={20} />
    </Button>
    <Scroll style={{ flex: 1 }} contentStyle={{ flexGrow: 1, paddingHorizontal: 16,
      paddingVertical: compact() ? 14 : 24, gap: compact() ? 14 : 24 }}>
      <ChatHeading />
      <NameField ui={ui} />
      <View style={{ gap: 8 }}>
        <GroupHeading ui={ui} />
        <View style={{ ...box, overflow: "hidden" }}>
          {categories.map((group, i) => <View style={{ ...row, gap: 8, paddingHorizontal: 16,
            opacity: ui.locked(group) ? 0.6 : 1, backgroundColor: ui.locked(group) ? C.subtle : C.paper,
            paddingVertical: compact() ? 9 : 16, borderTopWidth: i ? 1 : 0, borderTopColor: C.line }}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={caption}>{group}</Text>
              <Text style={{ ...body, color: ui.locked(group) ? C.muted : C.secondary }}>
                {ui.summary(group)}
              </Text>
            </View>
            <ChooseButton label={"选择" + group} onPress={() => ui.choose(group)} disabled={ui.locked(group)} />
          </View>)}
        </View>
      </View>
      <PackageField ui={ui} />
      <View style={{ marginTop: "auto" }}><StartButton ui={ui} /></View>
    </Scroll>
    <Sheet open={ui.open()} side="bottom" closeOnSwipe onOpenChange={ui.close}
      accessibilityLabel={"选择" + ui.category()} backdropStyle={{ backgroundColor: "#11111140", backdropFilter: "blur(1px)" }}
      popupStyle={{ backgroundColor: C.paper, height: sheetHeight(), overflow: "hidden",
        borderTopLeftRadius: 12, borderTopRightRadius: 12, borderTopWidth: 1, borderTopColor: C.line }}>
      <PickerHeader ui={ui} inset={16} compact={shortSheet()} subtitle="勾选要加入本次对话的卡片，可多选" />
      <PickerSearch ui={ui} inset={16} compact={shortSheet()} />
      <Scroll testID="卡片列表" style={{ flex: 1, minHeight: 0 }} contentStyle={{ gap: pickerGap, padding: 16 }}>
        {ui.filtered().length ? ui.filtered().map(card => <PickerCard ui={ui} card={card} />) : <NoMatches />}
      </Scroll>
      <PickerFooter ui={ui} inset={16} compact={shortSheet()} bottom={bottom()} />
    </Sheet>
  </View>;
}

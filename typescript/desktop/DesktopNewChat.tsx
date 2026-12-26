import { Scroll, Text, View, windowSize } from "nsh";
import { Button, Dialog } from "nsh/base";
import { Icon } from "../shared/Icon";
import { body, C, focus, row } from "../shared/theme";
import { categories, createNewChatUI } from "../shared/chat/newChat";
import { box, GroupHeading, ChatHeading, ChooseButton, NameField, PackageField, StartButton, title } from "../shared/chat/ChatFields";
import { listHeight, NoMatches, pickerBarsHeight, PickerCard, PickerFooter, pickerGap, PickerHeader, PickerSearch } from "../shared/PickerParts";

export function DesktopNewChat(p: { onBack: () => void; onStart: Parameters<typeof createNewChatUI>[0] }) {
  const ui = createNewChatUI(p.onStart);
  const compact = () => windowSize().height < 660;
  const pickerWidth = 672;
  const columnWidth = (pickerWidth - 2 - 48 - pickerGap) / 2;
  const pickerHeight = () => pickerBarsHeight + 2 + Math.min(360, listHeight(Math.max(1, Math.ceil(ui.available().length / 2))),
    windowSize().height - pickerBarsHeight - 34);
  return <View style={{ flex: 1, paddingTop: compact() ? 8 : 20, backgroundColor: C.paper }}>
    <Button accessibilityLabel="返回" onPress={p.onBack} focusVisibleStyle={focus}
      style={{ ...row, gap: 4, marginLeft: 24, alignSelf: "flex-start", cursor: "pointer",
        paddingHorizontal: 8, height: 30, borderRadius: 8 }} hoverStyle={{ backgroundColor: C.hover }}>
      <Icon name="back" color={C.secondary} size={16} />
      <Text style={body}>返回</Text>
    </Button>
    <Scroll style={{ flex: 1 }} contentStyle={{ flexGrow: 1, alignItems: "center", justifyContent: "center",
      paddingHorizontal: 32, paddingTop: compact() ? 8 : 24, paddingBottom: compact() ? 12 : 48 }}>
      <View style={{ width: "100%", maxWidth: 672, gap: compact() ? 12 : 24 }}>
        <ChatHeading />
        <NameField ui={ui} />
        <View style={{ gap: 8 }}>
          <GroupHeading ui={ui} />
          <View style={{ flexDirection: "row", gap: 16 }}>
            {categories.map(group => <View style={{ ...box, flex: 1,
              opacity: ui.locked(group) ? 0.6 : 1, backgroundColor: ui.locked(group) ? C.subtle : C.paper,
              padding: compact() ? 12 : 16, gap: compact() ? 10 : 16 }}>
              <View style={{ gap: 4 }}>
                <Text style={title}>{group}</Text>
                <Text style={{ ...body, color: ui.locked(group) ? C.muted : C.secondary }}>
                  {ui.summary(group)}
                </Text>
              </View>
              <ChooseButton label={"选择" + group} onPress={() => ui.choose(group)} disabled={ui.locked(group)} />
            </View>)}
          </View>
        </View>
        <PackageField ui={ui} />
        <StartButton ui={ui} />
      </View>
    </Scroll>
    <Dialog open={ui.open()} animation="fade" accessibilityLabel={"选择" + ui.category()} onOpenChange={ui.close}
      backdropStyle={{ backgroundColor: "#11111140", backdropFilter: "blur(1px)" }}
      style={{ ...box, width: pickerWidth, height: pickerHeight(), overflow: "hidden",
        position: "absolute", left: (windowSize().width - pickerWidth) / 2,
        top: (windowSize().height - pickerHeight()) / 2 }}>
      <PickerHeader ui={ui} inset={24} subtitle="从仓库中勾选要加入本次对话的卡片，可多选" />
      <PickerSearch ui={ui} inset={24} />
      <Scroll style={{ flex: 1, minHeight: 0 }} contentStyle={{ paddingHorizontal: 24, paddingVertical: 16 }}>
        {ui.filtered().length ? <View style={{ flexDirection: "row", flexWrap: "wrap", gap: pickerGap }}>
          {ui.filtered().map(card => <View style={{ width: columnWidth }}>
            <PickerCard ui={ui} card={card} />
          </View>)}
        </View> : <NoMatches />}
      </Scroll>
      <PickerFooter ui={ui} inset={24} />
    </Dialog>
  </View>;
}

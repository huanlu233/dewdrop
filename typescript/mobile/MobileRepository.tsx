import { keyboardFrame, safeArea, Scroll, View, windowSize } from "nsh";
import { Button, Sheet } from "nsh/base";
import { Icon } from "../shared/Icon";
import { box } from "../shared/chat/ChatFields";
import { C, center, focus } from "../shared/theme";
import { createRepositoryUI } from "../shared/repository/repository";
import { CardDetail, CardTile, EmptyRepository, ImportForm, RepositoryHeader,
  RepositoryNotice, RepositorySearch, RepositoryTabs } from "../shared/repository/RepositoryParts";

export function MobileRepository(p: { onBack: () => void }) {
  const ui = createRepositoryUI();
  const available = () => windowSize().height - safeArea().top - keyboardFrame().height;
  const panelStyle = (fraction: number) => ({
    maxHeight: Math.min(available(), windowSize().height * fraction),
    backgroundColor: C.paper, borderTopLeftRadius: 16, borderTopRightRadius: 16,
    borderTopWidth: 1, borderTopColor: C.line, overflow: "hidden" as const,
  });
  const inset = () => ({ padding: 16, paddingBottom: 16 + (keyboardFrame().height ? 0 : safeArea().bottom) });
  return <View style={{ flex: 1, backgroundColor: C.paper, paddingTop: safeArea().top,
    paddingBottom: safeArea().bottom, paddingLeft: safeArea().left, paddingRight: safeArea().right }}>
    <Button accessibilityLabel="返回" onPress={p.onBack} hitSlop={4} focusVisibleStyle={focus}
      style={{ ...center, ...box, marginLeft: 16, marginTop: 16, width: 40, height: 40, borderRadius: 20 }}
      activeStyle={{ backgroundColor: C.line }} hoverStyle={{ backgroundColor: C.hover }}>
      <Icon name="back" size={20} />
    </Button>
    <Scroll testID="仓库列表" style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 16,
      paddingTop: 24, paddingBottom: 32, gap: 16 }}>
      <RepositoryHeader ui={ui} mobile />
      <View style={{ gap: 8 }}>
        <RepositoryTabs ui={ui} mobile />
        <RepositorySearch ui={ui} mobile />
      </View>
      {ui.filtered().length ? <View style={{ gap: 8 }}>
        {ui.filtered().map(card => <CardTile ui={ui} card={card} mobile />)}
      </View> : <EmptyRepository />}
    </Scroll>
    <RepositoryNotice ui={ui} />
    <Sheet open={ui.panel() === "detail"} side="bottom" closeOnSwipe onOpenChange={ui.close}
      accessibilityLabel="卡片详情" backdropStyle={{ backgroundColor: "#1111114d" }} popupStyle={panelStyle(0.8)}>
      <Scroll style={{ flexShrink: 1 }} contentStyle={inset()}>{ui.current() && <CardDetail ui={ui} mobile />}</Scroll>
    </Sheet>
    <Sheet open={ui.panel() === "import"} side="bottom" closeOnSwipe onOpenChange={ui.close}
      accessibilityLabel="导入卡片" backdropStyle={{ backgroundColor: "#1111114d" }} popupStyle={panelStyle(0.85)}>
      <Scroll style={{ flexShrink: 1 }} contentStyle={inset()}><ImportForm ui={ui} mobile /></Scroll>
    </Sheet>
  </View>;
}

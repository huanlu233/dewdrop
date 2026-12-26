import { Scroll, Text, View, windowSize, type ViewStyle } from "nsh";
import { Button, Dialog } from "nsh/base";
import { Icon } from "../shared/Icon";
import { box } from "../shared/chat/ChatFields";
import { C, body, focus, row } from "../shared/theme";
import { createRepositoryUI } from "../shared/repository/repository";
import { CardDetail, CardTile, EmptyRepository, ImportForm, RepositoryHeader,
  RepositoryNotice, RepositorySearch, RepositoryTabs } from "../shared/repository/RepositoryParts";

export function DesktopRepository(p: { onBack: () => void }) {
  const ui = createRepositoryUI();
  const compact = () => windowSize().height < 660;
  const modal = (width: number): ViewStyle => ({
    ...box, width, margin: "auto", maxHeight: windowSize().height - 48, overflow: "hidden",
  });
  const rows = () => {
    const cards = ui.filtered();
    return cards.filter((_, i) => i % 2 === 0).map((first, i) => [first, cards[i * 2 + 1]]);
  };
  return <View style={{ flex: 1, backgroundColor: C.paper, paddingTop: compact() ? 8 : 20 }}>
    <Button accessibilityLabel="返回" onPress={p.onBack} focusVisibleStyle={focus}
      style={{ ...row, gap: 4, marginLeft: 24, alignSelf: "flex-start", cursor: "pointer",
        paddingHorizontal: 8, height: 30, borderRadius: 8 }} hoverStyle={{ backgroundColor: C.hover }}>
      <Icon name="back" color={C.secondary} size={16} />
      <Text style={body}>返回</Text>
    </Button>
    <Scroll testID="仓库列表" style={{ flex: 1 }} contentStyle={{ paddingHorizontal: 32,
      paddingTop: compact() ? 12 : 24, paddingBottom: 24, alignItems: "center" }}>
      <View style={{ width: "100%", maxWidth: 896, gap: compact() ? 16 : 24 }}>
        <RepositoryHeader ui={ui} />
        <View style={{ ...row, justifyContent: "space-between", gap: 16 }}>
          <RepositoryTabs ui={ui} />
          <RepositorySearch ui={ui} />
        </View>
        {ui.filtered().length ? <View style={{ gap: 16 }}>
          {rows().map(pair => <View style={{ flexDirection: "row", gap: 16 }}>
            {pair.map(card => <View style={{ flex: 1, minWidth: 0 }}>
              {card && <CardTile ui={ui} card={card} />}
            </View>)}
          </View>)}
        </View> : <EmptyRepository />}
      </View>
    </Scroll>
    <RepositoryNotice ui={ui} />
    <Dialog open={ui.panel() === "detail"} animation="fade" accessibilityLabel="卡片详情" onOpenChange={ui.close}
      backdropStyle={{ backgroundColor: "#1111114d" }} style={modal(512)}>
      <Scroll style={{ flexShrink: 1 }} contentStyle={{ padding: 24 }}>{ui.current() && <CardDetail ui={ui} />}</Scroll>
    </Dialog>
    <Dialog open={ui.panel() === "import"} animation="fade" accessibilityLabel="导入卡片" onOpenChange={ui.close}
      backdropStyle={{ backgroundColor: "#1111114d" }} style={modal(448)}>
      <Scroll style={{ flexShrink: 1 }} contentStyle={{ padding: 24 }}><ImportForm ui={ui} /></Scroll>
    </Dialog>
  </View>;
}

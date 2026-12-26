import { Scroll, Text, View, safeArea } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../shared/Icon";
import { SettingsBody, SettingsMenuButton, createSettingsUI, divider, headingStyle, settingCard } from "../shared/settings/SettingsParts";
import { getSettingsMenus } from "../shared/settings/settingsRegistry";
import { C, body, center, focus } from "../shared/theme";

export function MobileSettings(p: { models?: boolean; onBack: () => void }) {
  const ui = createSettingsUI();
  const models = getSettingsMenus().find(node => node.id === "models-api");
  if (p.models && models) ui.open(models);
  const showPage = () => ui.loading() || !!ui.error() || !!ui.content();
  const items = () => ui.current() ? ui.current()?.children ?? [] : getSettingsMenus();
  function back() {
    if (ui.path().length > (p.models ? 1 : 0)) ui.back();
    else p.onBack();
  }
  return <View style={{ flex: 1, paddingTop: safeArea().top, paddingBottom: safeArea().bottom,
    paddingLeft: safeArea().left, paddingRight: safeArea().right, backgroundColor: C.paper }}>
    <View style={{ height: 80, padding: 16, alignItems: "flex-start" }}>
      <Button accessibilityLabel="返回" onPress={back} hitSlop={4} focusVisibleStyle={focus}
        hoverStyle={{ backgroundColor: C.hover }}
        style={{ ...center, ...settingCard, width: 40, height: 40, borderRadius: 20 }}>
        <Icon name="back" size={20} />
      </Button>
    </View>
    {showPage() && <SettingsBody ui={ui} mobile />}
    {(!showPage() || items().length > 0) && <Scroll style={{ flex: 1 }}
      contentStyle={{ paddingHorizontal: 16, paddingBottom: 32, gap: 24 }}>
      {!showPage() && <View style={{ gap: 4 }}>
        <Text role="header" style={headingStyle}>{ui.current()?.title ?? "设置"}</Text>
        <Text style={body}>{ui.current()?.description ?? "选择需要调整的设置项。"}</Text>
      </View>}
      {items().length ? <View style={{ ...settingCard, overflow: "hidden" }}>
        {items().map((node, i) => <View style={i ? divider : {}}>
          <SettingsMenuButton node={node} ui={ui} mobile />
        </View>)}
      </View> : <Text style={body}>暂无设置项</Text>}
    </Scroll>}
  </View>;
}

import { Scroll, Text, View, reduceMotion, safeArea } from "nsh";
import { Button, NavPage, NavStack, createNavStack } from "nsh/base";
import { Icon } from "../shared/Icon";
import { SettingsBody, MobileSettingsMenuButton, createSettingsUI, divider, headingStyle, settingCard } from "../shared/settings/SettingsParts";
import { getSettingsMenus, type SettingsNodeDefinition } from "../shared/settings/settingsRegistry";
import { C, body, center, focus } from "../shared/theme";

export function MobileSettings(p: { models?: boolean; inline?: boolean; onBack: () => void }) {
  const root = p.models ? getSettingsMenus().find(node => node.id === "models-api") ?? null : null;
  const pages = createNavStack<SettingsNodeDefinition | null>([root]);
  return <NavStack state={pages} style={{ flex: 1 }}>
    {(node, index) => {
      // Chat embeds settings in its own page. Only that entry has no outer settings route to pop.
      const embeddedRoot = () => p.inline && index() === 0;
      return <NavPage headerVisible={false} animation={reduceMotion() ? "none" : "slide"}
        popOnBack={!embeddedRoot()} onBackPress={() => { if (embeddedRoot()) p.onBack(); }}>
        <SettingsScreen node={node} active={index() === pages.routes().length - 1}
          open={child => pages.push(child)} back={() => index() === 0 ? p.onBack() : pages.pop()} />
      </NavPage>;
    }}
  </NavStack>;
}

function SettingsScreen(p: { node: SettingsNodeDefinition | null; active: boolean;
  open: (node: SettingsNodeDefinition) => void; back: () => void }) {
  const ui = createSettingsUI();
  if (p.node) ui.open(p.node);
  const showPage = () => ui.loading() || !!ui.error() || !!ui.content();
  const items = () => p.node ? ui.current()?.children ?? [] : getSettingsMenus();
  return <View style={{ flex: 1, paddingTop: safeArea().top, paddingBottom: safeArea().bottom,
    paddingLeft: safeArea().left, paddingRight: safeArea().right, backgroundColor: C.paper }}>
    <View style={{ height: 80, padding: 16, alignItems: "flex-start" }}>
      <Button accessibilityLabel="返回" onPress={p.back} hitSlop={4} focusVisibleStyle={focus}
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
          <MobileSettingsMenuButton node={node} open={p.open} active={p.active} />
        </View>)}
      </View> : <Text style={body}>暂无设置项</Text>}
    </Scroll>}
  </View>;
}

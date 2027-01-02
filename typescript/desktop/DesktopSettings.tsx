import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../shared/Icon";
import { SettingsBody, SettingsMenuButton, createSettingsUI, divider, labelStyle, titleStyle } from "../shared/settings/SettingsParts";
import { getSettingsMenus } from "../shared/settings/settingsRegistry";
import { C, body, row, focus } from "../shared/theme";
import type { SettingsNodeDefinition } from "../shared/settings/settingsRegistry";

function SettingsTree(p: { items: readonly SettingsNodeDefinition[]; ui: ReturnType<typeof createSettingsUI>; depth?: number }) {
  const depth = p.depth ?? 0;
  return <View style={{ gap: 4 }}>{p.items.map(node => <View style={{ gap: 4 }}>
    <SettingsMenuButton node={node} ui={p.ui} depth={depth} />
    {node.children?.length && p.ui.path().includes(node.id) ?
      <SettingsTree items={node.children} ui={p.ui} depth={depth + 1} /> : null}
  </View>)}</View>;
}

export function DesktopSettings(p: { models?: boolean; onBack: () => void }) {
  const ui = createSettingsUI();
  const menus = getSettingsMenus;
  const initial = p.models ? menus().find(node => node.id === "models-api") : menus()[0];
  if (initial) ui.open(initial);
  return <View style={{ flex: 1, minWidth: 0, flexDirection: "row", backgroundColor: C.paper }}>
    <View style={{ width: 260, borderRightWidth: 1, borderRightColor: C.line,
      backgroundColor: C.subtle, padding: 16, gap: 24 }}>
      <View style={{ ...row, paddingLeft: 4, paddingTop: 4 }}>
        <Button accessibilityLabel="返回" onPress={p.onBack} focusVisibleStyle={focus}
          style={{ ...row, paddingHorizontal: 8, paddingVertical: 4, gap: 4, borderRadius: 8 }}
          hoverStyle={{ backgroundColor: C.hover }}>
          <Icon name="back" size={16} color={C.secondary} />
          <Text style={{ ...labelStyle, color: C.secondary }}>返回</Text>
        </Button>
      </View>
      <Scroll style={{ flex: 1, ...divider }} contentStyle={{ gap: 8, paddingTop: 16 }}>
        <Text role="header" style={{ ...titleStyle, paddingHorizontal: 8 }}>设置</Text>
        <SettingsTree items={menus()} ui={ui} />
      </Scroll>
    </View>
    {ui.path().length ? <SettingsBody ui={ui} /> :
      <Text style={{ ...body, padding: 32 }}>暂无设置项</Text>}
  </View>;
}

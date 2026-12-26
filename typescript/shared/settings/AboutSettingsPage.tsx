import { appInfo, Text, View } from "nsh";
import { storageLocation } from "../persistence/session";
import { body, mono, row } from "../theme";
import { divider, labelStyle, settingCard } from "./SettingsParts";

const release = appInfo().version;
export const version = release ? "v" + release : "开发版";

export function AboutSettingsPage(p: { mobile?: boolean }) {
  const line = { ...row, justifyContent: "space-between", gap: p.mobile ? 8 : 16, padding: 16 } as const;
  return <View style={settingCard}>
    <View style={line}>
      <Text style={labelStyle}>当前版本</Text>
      <Text style={mono}>{version}</Text>
    </View>
    <View style={{ ...line, ...divider }}>
      <Text style={labelStyle}>数据保存方式</Text>
      <Text style={{ ...body, flex: 1, textAlign: "right" }}>{p.mobile ? "本机优先存储" : "本机优先存储，卡片与对话相互独立"}</Text>
    </View>
    <View style={{ ...line, ...divider }}>
      <Text style={labelStyle}>数据位置</Text>
      <Text style={{ ...body, flex: 1, textAlign: "right" }}>{storageLocation()}</Text>
    </View>
  </View>;
}

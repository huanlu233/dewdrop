import { Text, View } from "nsh";
import { Button, Input, Select } from "nsh/base";
import { Icon } from "../Icon";
import { type NewChatUI } from "./newChat";
import { body, C, center, focus, row } from "../theme";

type FieldProps = { ui: NewChatUI };
export const label = { ...body, color: C.ink, lineHeight: 18, fontWeight: 500 } as const;
export const caption = { color: C.muted, fontSize: 12, lineHeight: 16 };
export const title = { color: C.ink, fontSize: 15, lineHeight: 22, fontWeight: 600, letterSpacing: -0.15 } as const;
export const box = { borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: C.paper };
const input = { ...body, color: C.ink, padding: 0, placeholderColor: C.muted };

export function ChatHeading() {
  return <View style={{ gap: 4 }}>
    <Text role="header" style={{ ...title, fontSize: 18, lineHeight: 26, letterSpacing: -0.36 }}>新建对话</Text>
    <Text style={body}>名称留空默认显示「世界」，可自由组合仓库卡片。</Text>
  </View>;
}

export function NameField(p: FieldProps) {
  const ui = p.ui;
  return <View style={{ gap: 4 }}>
    <Text style={label}>对话名称</Text>
    <View style={{ ...box, paddingHorizontal: 16 }} focusWithinStyle={{ borderColor: C.ink }}>
      <Input accessibilityLabel="对话名称" placeholder="世界（留空默认）" value={ui.name()}
        onChange={e => ui.name.set(e.value)} style={{ ...input, height: 38 }} />
    </View>
  </View>;
}

export function ChooseButton(p: { label: string; onPress: () => void; disabled?: boolean; replace?: boolean }) {
  return <Button accessibilityLabel={p.label} onPress={p.onPress} disabled={p.disabled} hitSlop={7}
    style={{ ...center, ...box, gap: 4, borderRadius: 8, minHeight: 30, paddingHorizontal: 10,
      backgroundColor: C.subtle }} hoverStyle={{ backgroundColor: C.hover }}
    activeStyle={{ backgroundColor: C.line }} focusVisibleStyle={focus}>
    <Icon name={p.disabled ? "lock" : "plus"} size={14} />
    <Text style={{ ...caption, color: C.ink }}>{p.disabled ? "已禁用" : p.replace ? "更换" : "选择"}</Text>
  </Button>;
}

export function GroupHeading(p: FieldProps) {
  return <View style={{ ...row, gap: 8 }}>
    <Text style={label}>卡片组合</Text>
    {p.ui.file() && <Text style={{ ...caption, flex: 1, textAlign: "right" }}>数据包已接管角色卡与世界书</Text>}
  </View>;
}

export function PackageField(p: FieldProps) {
  const ui = p.ui;
  const meta = () => "已选择 · " + Math.max(1, Math.round((ui.file()?.size ?? 0) / 1024)) + " KB";
  return <View style={{ gap: 8 }}>
    <View style={{ ...row, gap: 8 }}>
      <Text style={label}>数据包</Text>
      <Text style={{ ...caption, flex: 1, textAlign: "right" }}>选择数据包后将禁用角色卡和世界书</Text>
    </View>
    <View style={{ ...row, ...box, paddingHorizontal: 16, paddingVertical: 8, gap: 8,
      borderStyle: ui.file() ? "solid" : "dashed", borderColor: ui.file() ? C.ink : C.line,
      backgroundColor: ui.file() ? C.paper : C.subtle }}>
      <Icon name="upload" size={18} color={C.secondary} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ ...body, color: C.ink, numberOfLines: 1, textOverflow: "ellipsis-middle" }}>
          {ui.file()?.name ?? "导入数据包"}
        </Text>
        <Text style={caption}>{ui.file() ? meta() : "JSON / .dewdrop"}</Text>
      </View>
      {ui.file() && <Button accessibilityLabel="移除数据包" onPress={ui.clear} hitSlop={4}
        style={{ ...center, width: 32, height: 32, borderRadius: 6 }}
        hoverStyle={{ backgroundColor: C.hover }} focusVisibleStyle={focus}>
        <Icon name="close" size={16} color={C.secondary} />
      </Button>}
      <ChooseButton label={ui.file() ? "更换数据包" : "选择数据包"} onPress={ui.pick} replace={!!ui.file()} />
    </View>
    {!!ui.error() && <Text style={body}>{ui.error()}</Text>}
  </View>;
}

export function StartButton(p: FieldProps) {
  const ui = p.ui;
  return <View style={{ gap: 8 }}>
    {!!ui.models.items().length && <ModelPicker models={ui.models} onChange={value => ui.models.selected.set(value)} />}
    <Button accessibilityLabel="开始对话" onPress={ui.start} disabled={ui.busy()} disabledStyle={{ opacity: 0.55 }}
      style={{ ...row, justifyContent: "space-between", cursor: "pointer", padding: 16,
        borderRadius: 12, backgroundColor: C.ink }} hoverStyle={{ backgroundColor: "#262626" }}
      activeStyle={{ backgroundColor: "#383838" }} focusVisibleStyle={focus}>
      <Text style={{ ...title, color: C.paper }}>开始对话</Text>
      <Icon name="arrow" size={18} color={C.paper} />
    </Button>
  </View>;
}

export function ModelPicker(p: { models: NewChatUI["models"]; onChange: (value: string) => void;
  disabled?: boolean; compact?: boolean }) {
  return <Select accessibilityLabel="对话模型" items={p.models.items()} value={p.models.selected() || null}
    disabled={p.disabled} onChange={e => p.onChange(e.value ?? '')}
    trigger={<View style={{ ...box, ...row, minHeight: p.compact ? 34 : 44, gap: 8,
      paddingHorizontal: p.compact ? 10 : 12, backgroundColor: p.compact ? C.subtle : C.paper }}>
      {!p.compact && <Text style={caption}>模型</Text>}
      <Text style={{ ...body, color: C.ink, flex: 1, numberOfLines: 1, textOverflow: "ellipsis" }}>
        {p.compact ? p.models.choice()?.model ?? "选择模型" : p.models.choice()?.title ?? "选择模型"}
      </Text>
      <Icon name="chevron" size={15} />
    </View>} popupStyle={{ ...box, padding: 4 }}
    itemStyle={{ ...body, padding: 12, borderRadius: 8 }} />;
}

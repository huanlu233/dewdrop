import { Scroll, Text, View, reduceMotion, signal, windowSize, type ViewRef } from "nsh";
import { Button, Tooltip } from "nsh/base";
import { box, label, title } from "./ChatFields";
import { getConversationExtensions } from "./conversationExtensions";
import type { ChatProps } from "./ConversationParts";
import { Icon } from "../Icon";
import { body, C, center, focus, mono, row } from "../theme";

const levels = [
  { value: "off", label: "关", description: "关闭思考" },
  { value: "low", label: "低", description: "低思考强度" },
  { value: "medium", label: "中", description: "中思考强度" },
  { value: "high", label: "高", description: "高思考强度" },
] as const;
const effort = (p: ChatProps) => levels.findIndex(level => level.value === p.ui.thinkingLevel());
const modelName = (p: ChatProps) => p.ui.models.choice()?.model || "选择模型";
const clipped = { minWidth: 0, flexShrink: 1, numberOfLines: 1, textOverflow: "ellipsis" } as const;
const trigger = { ...box, ...center, borderRadius: 8, backgroundColor: C.subtle };

export function ToolsButton(p: { onPress?: () => void }) {
  return <Button accessibilityLabel="工具与附件" disabled={!getConversationExtensions().length}
    onPress={p.onPress} style={{ ...trigger, width: 32, height: 32 }} hitSlop={4}
    hoverStyle={{ borderColor: C.ink }} focusVisibleStyle={focus}>
    <Icon name="plus" size={18} color={C.secondary} />
  </Button>;
}

export function ToolItems(p: ChatProps & { close: () => void }) {
  return <Scroll style={{ maxHeight: windowSize().height * 0.5 }} contentStyle={{ gap: 4 }}>
    {getConversationExtensions().map(item => <Button accessibilityLabel={item.title}
      onPress={() => { p.close(); item.onSelect(p.ui.chat()); }}
      style={{ ...row, gap: 8, padding: 8, borderRadius: 12 }} hoverStyle={{ backgroundColor: C.hover }}
      focusVisibleStyle={focus}>
      {!!item.icon && <Icon name={item.icon} size={18} color={C.secondary} />}
      <Text style={{ ...body, ...clipped, color: C.ink }}>{item.title}</Text>
    </Button>)}
  </Scroll>;
}

export function ModelButton(p: ChatProps & { onPress?: () => void }) {
  return <Button accessibilityLabel="模型与思考强度" onPress={p.onPress} hitSlop={4}
    disabled={p.ui.sending() || p.ui.changing() || p.ui.cleared()} focusVisibleStyle={focus}
    style={{ ...trigger, maxWidth: "100%", gap: 4, height: 26, paddingHorizontal: 8 }}
    hoverStyle={{ borderColor: C.ink }}>
    <Text style={{ ...mono, ...clipped, color: C.secondary }}>{modelName(p)}</Text>
    {!p.mobile && <View style={{ width: 1, height: 12, marginHorizontal: 3, backgroundColor: C.line }} />}
    <Text style={mono}>{levels[effort(p)].label}</Text>
    {!p.mobile && <Icon name="chevron" size={12} color={C.muted} />}
  </Button>;
}

export function PanelClose(p: { close: () => void; label: string }) {
  return <Button accessibilityLabel={p.label} onPress={p.close} hitSlop={6} focusVisibleStyle={focus}
    style={{ ...center, alignSelf: "flex-start", width: 32, height: 32, borderRadius: 8 }} hoverStyle={{ backgroundColor: C.hover }}>
    <Icon name="close" size={18} color={C.secondary} />
  </Button>;
}

function ModelLink(p: ChatProps & { showList: () => void }) {
  return <Button accessibilityLabel="打开模型列表" onPress={p.showList} hitSlop={4}
    style={{ ...center, gap: p.mobile ? 4 : 8, maxWidth: "100%", height: p.mobile ? 32 : 36, paddingHorizontal: 8, borderRadius: 8 }}
    hoverStyle={{ backgroundColor: C.hover }} focusVisibleStyle={focus}>
    {!p.mobile && <Text style={{ ...label, flexShrink: 0 }}>切换模型</Text>}
    <Text style={{ ...mono, ...clipped, color: C.secondary, flex: p.mobile ? undefined : 1, textAlign: p.mobile ? "center" : "right" }}>
      {modelName(p)}
    </Text>
    <Icon name="right" size={15} color={C.secondary} />
  </Button>;
}

function EffortTrack(p: ChatProps) {
  let indicator: ViewRef | undefined;
  const step = 100 / levels.length;
  function select(level: typeof levels[number]) {
    if (level.value === p.ui.thinkingLevel()) return;
    if (!reduceMotion()) indicator?.animateLayout({ type: "easeOut", duration: 160 });
    p.ui.setThinkingLevel(level.value);
  }
  return <View testID="思考档位" style={{ height: 44, padding: 4, borderRadius: 12, backgroundColor: C.hover }}>
    <View style={{ ...row, flex: 1 }}>
      <View testID="强度滑块" ref={node => { indicator = node; }}
        style={{ ...box, position: "absolute", pointerEvents: "none", top: 0, bottom: 0, borderRadius: 9,
          width: `${step}%`, left: `${step * effort(p)}%` }} />
      {levels.map(level => {
        const selected = () => level.value === p.ui.thinkingLevel();
        return <Button accessibilityLabel={level.description} selected={selected()} onPress={() => select(level)}
          disabled={p.ui.sending() || p.ui.changing() || p.ui.cleared()} focusVisibleStyle={focus}
          hoverStyle={selected() ? undefined : { backgroundColor: C.line }} activeStyle={{ backgroundColor: C.line }}
          hitSlop={{ top: 4, bottom: 4 }} style={{ ...center, flex: 1, height: 36, borderRadius: 9 }}>
          <Text style={{ ...label, color: selected() ? C.ink : C.secondary, fontWeight: selected() ? 600 : 400 }}>
            {level.label}
          </Text>
        </Button>;
      })}
    </View>
  </View>;
}

function contextLabel(context?: number) {
  if (!context) return "";
  return " · " + (context % 1024 === 0 ? context / 1024 + "K" : context);
}

function ModelOptions(p: ChatProps & { back: () => void; settings: () => void; maxHeight: number }) {
  const ui = p.ui;
  return <Scroll testID="可选模型" style={{ maxHeight: p.maxHeight }} contentStyle={{ gap: 4 }}>
    {!ui.models.items().length && <Button accessibilityLabel="前往模型设置" onPress={p.settings}
      style={{ ...row, padding: 8, borderRadius: 12 }} hoverStyle={{ backgroundColor: C.hover }} focusVisibleStyle={focus}>
      <Text style={body}>请先配置模型 →</Text>
    </Button>}
    {ui.models.items().map(option => {
      const selected = () => ui.models.selected() === option.value;
      const model = option.model + contextLabel(option.context);
      return <Button accessibilityLabel={"模型 " + option.title} selected={selected()}
        disabled={ui.changing() || ui.sending() || ui.cleared()} focusVisibleStyle={focus}
        tooltip={p.mobile ? undefined : <Tooltip style={{ backgroundColor: C.ink, maxWidth: 360, borderRadius: 6, padding: 8 }}>
          <Text style={{ ...body, color: C.paper }}>{option.title + contextLabel(option.context)}</Text>
        </Tooltip>}
        onPress={async () => { await ui.choose(option.value); if (selected()) p.back(); }}
        style={{ ...box, ...row, gap: 8, padding: 8, cursor: "pointer",
          borderColor: selected() ? C.ink : C.line, backgroundColor: selected() ? C.subtle : C.paper }}
        hoverStyle={{ backgroundColor: C.hover }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ ...label, ...clipped }}>{p.mobile ? option.name : model}</Text>
          <Text style={{ ...mono, ...clipped }}>{p.mobile ? model : option.name}</Text>
        </View>
        {selected() && <Icon name="check" size={18} />}
      </Button>;
    })}
  </Scroll>;
}

export function ModelPanel(p: ChatProps & { open: boolean; close: () => void; settings: () => void; maxHeight: number }) {
  const list = signal(false);
  let panel: ViewRef | undefined;
  function showList(next: boolean) {
    if (!p.open || next === list()) return;
    if (!reduceMotion()) panel?.animateLayout({ type: "easeOut", duration: 180 });
    list.set(next);
  }
  const header = { ...row, gap: 8, justifyContent: "space-between" } as const;
  return <View ref={node => { panel = node; }}>{list() ? <View style={{ gap: p.mobile ? 4 : 8 }}>
    <View style={{ ...header, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: C.line }}>
      <Button accessibilityLabel="返回思考强度" onPress={() => showList(false)}
        style={{ ...center, gap: 4, padding: 4, borderRadius: 8 }} hoverStyle={{ backgroundColor: C.hover }} focusVisibleStyle={focus}>
        <Icon name="back" size={18} /><Text style={title}>选择模型</Text>
      </Button>
      <PanelClose label="关闭模型选择" close={p.close} />
    </View>
    <ModelOptions ui={p.ui} mobile={p.mobile} back={() => showList(false)} maxHeight={p.maxHeight}
      settings={() => { p.close(); p.settings(); }} />
  </View> : <View style={{ gap: p.mobile ? 16 : 12, paddingBottom: p.mobile ? 8 : 0 }}>
    <View style={header}>
      {p.mobile && <View style={{ width: 32 }} />}
      <View style={{ gap: 4, alignItems: p.mobile ? "center" : "flex-start", minWidth: 0, flexShrink: 1 }}>
        <Text role="header" style={title}>思考强度</Text>
        {p.mobile && <ModelLink ui={p.ui} mobile showList={() => showList(true)} />}
      </View>
      <PanelClose label="关闭模型选择" close={p.close} />
    </View>
    <EffortTrack ui={p.ui} />
    {!p.mobile && <ModelLink ui={p.ui} showList={() => showList(true)} />}
  </View>}</View>;
}

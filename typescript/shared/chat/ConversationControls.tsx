import { Scroll, Text, View, reduceMotion, windowSize, type ViewRef } from "nsh";
import { Button } from "nsh/base";
import { box, label, title } from "./ChatFields";
import { getConversationExtensions } from "./conversationExtensions";
import { small, type ChatProps } from "./ConversationParts";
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
    <Text style={mono}>{levels[effort(p)].label}</Text>
  </Button>;
}

export function EffortTitle(p: ChatProps & { showList: () => void }) {
  return <View style={{ gap: 4, alignItems: "center", minWidth: 0, flexShrink: 1 }}>
    <Text style={title}>{p.mobile ? "思考强度" : levels[effort(p)].label}</Text>
    <Button accessibilityLabel="打开模型列表" onPress={p.showList} hitSlop={4}
      style={{ ...center, gap: 4, maxWidth: "100%", height: p.mobile ? 32 : 24, paddingHorizontal: 8, borderRadius: 6 }}
      hoverStyle={{ backgroundColor: C.hover }} focusVisibleStyle={focus}>
      <Text style={{ ...mono, ...clipped, color: C.secondary }}>{modelName(p)}</Text>
      <Icon name="right" size={15} color={C.secondary} />
    </Button>
  </View>;
}

function MobileEffortTrack(p: ChatProps) {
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
          hitSlop={{ top: 4, bottom: 4 }} style={{ ...center, flex: 1, height: 36, borderRadius: 9 }}>
          <Text style={{ ...label, color: selected() ? C.ink : C.secondary, fontWeight: selected() ? 600 : 400 }}>
            {level.label}
          </Text>
        </Button>;
      })}
    </View>
  </View>;
}

export function EffortTrack(p: ChatProps) {
  if (p.mobile) return <MobileEffortTrack ui={p.ui} />;
  const diameter = 20;
  return <View testID="思考档位" style={{ ...row, gap: 4, padding: 4, borderRadius: 20,
    backgroundColor: C.hover, height: 36 }}>
    {levels.map((level, i) => <Button accessibilityLabel={level.description} selected={i === effort(p)}
      disabled={p.ui.sending() || p.ui.cleared()} onPress={() => {
        p.ui.setThinkingLevel(level.value);
        p.ui.notify("思考强度已设为 " + level.label);
      }}
      hitSlop={{ top: 6, bottom: 6 }} focusVisibleStyle={focus}
      style={{ ...center, flex: 1, height: 28, borderRadius: 16,
        backgroundColor: i <= effort(p) ? C.ink : "transparent",
        justifyContent: i === effort(p) ? "flex-end" : "center", paddingRight: i === effort(p) ? 4 : 0 }}>
      {i === effort(p) ? <View testID="强度滑块" style={{ width: diameter, height: diameter, borderRadius: diameter / 2,
        backgroundColor: C.paper, borderWidth: 1, borderColor: C.ink }} /> :
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: i < effort(p) ? "#ffffff99" : "#71717a80" }} />}
    </Button>)}
  </View>;
}

function contextLabel(context?: number) {
  if (!context) return "";
  return " · " + (context % 1024 === 0 ? context / 1024 + "K" : context);
}

export function ModelOptions(p: ChatProps & { back: () => void; settings: () => void; maxHeight: number }) {
  const ui = p.ui;
  return <Scroll style={{ maxHeight: p.maxHeight }} contentStyle={{ gap: 4 }}>
    {!ui.models.items().length && <Button accessibilityLabel="前往模型设置" onPress={p.settings}
      style={{ ...row, padding: 8, borderRadius: 12 }} hoverStyle={{ backgroundColor: C.hover }} focusVisibleStyle={focus}>
      <Text style={body}>请先配置模型 →</Text>
    </Button>}
    {ui.models.items().map(option => {
      const selected = () => ui.models.selected() === option.value;
      return <Button accessibilityLabel={"模型 " + option.title} selected={selected()}
        disabled={ui.changing() || ui.sending() || ui.cleared()} focusVisibleStyle={focus}
        onPress={async () => { await ui.choose(option.value); if (selected()) p.back(); }}
        style={{ ...row, gap: 8, padding: 8, borderRadius: 12, borderWidth: p.mobile ? 1 : 0,
          borderColor: selected() ? C.ink : C.line, backgroundColor: selected() ? (p.mobile ? C.subtle : C.hover) : C.paper }}
        hoverStyle={{ backgroundColor: C.hover }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ ...(p.mobile ? label : small), ...clipped, color: C.ink }}>{option.name}</Text>
          <Text style={{ ...mono, ...clipped }}>{option.model + contextLabel(option.context)}</Text>
        </View>
        {selected() && <Icon name="check" size={p.mobile ? 18 : 16} />}
      </Button>;
    })}
  </Scroll>;
}

import { keyboardFrame, safeArea, Scroll, Text, View, windowSize } from "nsh";
import { Button, Dialog, Input, Sheet, Slider } from "nsh/base";
import { Icon, type IconName } from "../Icon";
import { C, body, center, focus, mono, row } from "../theme";
import { modelSettings, type ModelUI } from "./modelSettings";
import type { ModelProviderSummary, UpstreamModel } from "../modelApi";

const box = { borderWidth: 1, borderColor: C.line, borderRadius: 12, backgroundColor: C.paper } as const;
const caption = { ...body, color: C.muted, fontSize: 12, lineHeight: 18 };
const label = { ...caption, color: C.ink, fontWeight: 500 };
const heading = { color: C.ink, fontWeight: 600, fontSize: 16, lineHeight: 24 };
const between = { ...row, justifyContent: "space-between", gap: 8 } as const;
const divider = { borderBottomWidth: 1, borderBottomColor: C.line, paddingBottom: 10 };
const input = { ...body, color: C.ink, paddingHorizontal: 12, height: 40, placeholderColor: C.muted };
const format = (n?: number) => n ? (n % 1024 === 0 ? n / 1024 + "K" : n % 1000 === 0 ? n / 1000 + "k" : String(n)) : "—";
type Props = { ui: ModelUI; mobile?: boolean };

function Action(p: { text?: string; name?: string; icon?: IconName; onPress: () => void; primary?: boolean;
  disabled?: boolean; compact?: boolean; grow?: boolean }) {
  return <Button accessibilityLabel={p.name ?? p.text} onPress={p.onPress} disabled={p.disabled}
    focusVisibleStyle={focus} disabledStyle={{ opacity: 0.45 }} hitSlop={2}
    style={{ ...center, gap: 5, flex: p.grow ? 1 : undefined, minHeight: p.compact ? 32 : 40,
      minWidth: p.compact ? 32 : 40, paddingHorizontal: p.text ? (p.compact ? 8 : 14) : 0, borderRadius: 8,
      borderWidth: p.text && !p.primary ? 1 : 0, borderColor: C.line, backgroundColor: p.primary ? C.ink : C.paper }}
    hoverStyle={{ backgroundColor: p.primary ? "#262626" : C.hover }} activeStyle={{ opacity: 0.75 }}>
    {p.icon && <Icon name={p.icon} size={16} color={p.primary ? C.paper : C.secondary} />}
    {p.text && <Text style={{ ...label, color: p.primary ? C.paper : C.ink }}>{p.text}</Text>}
  </Button>;
}

function Field(p: { label: string; name?: string; value: string; placeholder: string; disabled: boolean;
  onChange: (value: string) => void }) {
  return <View style={{ minWidth: 0, flexGrow: 1, flexBasis: 0, gap: 4 }}>
    <Text style={label}>{p.label}</Text>
    <Input accessibilityLabel={p.name ?? p.label} value={p.value} placeholder={p.placeholder}
      disabled={p.disabled} autoCapitalize="none" autoCorrect={false} onChange={event => p.onChange(event.value)}
      style={{ ...input, ...box }} />
  </View>;
}

function Feedback(p: Props) {
  return p.ui.error() ? <Text role="alert" style={{ ...body, color: "#b42318" }}>{p.ui.error()}</Text> :
    p.ui.busy() || p.ui.notice() ? <Text role="status" style={body}>{p.ui.busy() || p.ui.notice()}</Text> : null;
}

function ConfigCard(p: Props & { item: ModelProviderSummary }) {
  const ui = p.ui;
  const active = () => ui.activeId() === p.item.id;
  const meta = () => [p.item.selectedModel, format(p.item.context) + " / " + format(p.item.maxTokens),
    p.item.hasApiKey ? "••••••••" : "无密钥"].join("  ·  ");
  return <View style={{ ...box, padding: 16, gap: 8 }}>
    <View style={between}>
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View style={{ ...row, gap: 8 }}>
          <Text style={{ ...heading, flexShrink: 1 }}>{p.item.name}</Text>
          {active() && <Text style={{ ...caption, paddingHorizontal: 6, backgroundColor: C.subtle }}>默认</Text>}
        </View>
        {!p.mobile && <Text style={mono}>{meta()}</Text>}
      </View>
      <View style={{ ...row, gap: 4 }}>
        {!active() && <Action name={"设为默认 " + p.item.name} text="设为默认" compact
          onPress={() => void ui.activate(p.item)} disabled={!!ui.busy()} />}
        <Action name={"编辑 " + p.item.name} icon="edit" compact={!p.mobile}
          onPress={() => ui.edit(p.item)} disabled={!!ui.busy()} />
        <Action name={"删除 " + p.item.name} icon="trash" compact={!p.mobile}
          onPress={() => void ui.remove(p.item.id)} disabled={!!ui.busy()} />
      </View>
    </View>
    {p.mobile && <View style={{ paddingTop: 8, borderTopWidth: 1, borderTopColor: C.line }}>
      <Text style={mono}>{meta()}</Text>
    </View>}
    {ui.confirming() === p.item.id && <View style={{ ...row, gap: 8, flexWrap: "wrap" }}>
      <Text style={{ ...body, flex: 1 }}>删除此模型配置？</Text>
      <Action text="取消" compact onPress={ui.reset} />
      <Action text="确认删除" compact primary onPress={() => void ui.remove(p.item.id)} />
    </View>}
  </View>;
}

function ModelChoice(p: Props & { model: UpstreamModel }) {
  const selected = () => p.ui.drafts().some(item => item.id === p.model.id);
  const params = () => format(p.model.upstreamContext) + " / " + format(p.model.upstreamMaxTokens);
  return <Button accessibilityLabel={"模型 " + p.model.id} selected={selected()} onPress={() => p.ui.toggle(p.model)}
    disabled={!!p.ui.busy()} focusVisibleStyle={focus} selectedStyle={{ borderColor: C.ink }}
    style={{ ...box, width: p.mobile ? "100%" : "49%", borderRadius: 8, paddingHorizontal: 9,
      paddingVertical: 6, gap: 3, minHeight: 40, justifyContent: "center" }} hoverStyle={{ backgroundColor: C.hover }}>
    <View style={between}>
      <Text style={{ ...mono, color: C.ink, flex: 1 }}>{p.model.id}</Text>
      {p.mobile && <Text style={mono}>{params()}</Text>}
      <View style={{ ...center, width: 15, height: 15, borderRadius: 4, borderWidth: 1,
        borderColor: selected() ? C.ink : C.muted, backgroundColor: selected() ? C.ink : C.paper }}>
        {selected() && <Icon name="check" size={12} color={C.paper} />}
      </View>
    </View>
    {!p.mobile && <Text style={mono}>上下文 {format(p.model.upstreamContext)} · 输出 {format(p.model.upstreamMaxTokens)}</Text>}
  </Button>;
}

function ModelList(p: Props) {
  const ui = p.ui;
  return <View style={{ ...box, padding: 12, backgroundColor: C.subtle, gap: 8 }}>
    <View style={between}>
      <Text style={label}>上游可用模型（可多选）</Text>
      <Text style={mono}>已选 {ui.drafts().length} / {ui.upstream().length}</Text>
    </View>
    {ui.upstream().length > 12 && <Input accessibilityLabel="查找模型" placeholder="查找模型"
      value={ui.query()} onChange={e => ui.search(e.value)} style={{ ...input, ...box }} />}
    <Scroll testID="upstream-models" style={{ maxHeight: 144 }}
      contentStyle={{ flexDirection: "row", gap: 5, flexWrap: "wrap" }}>
      {ui.matches().slice(0, ui.limit()).map(item => <ModelChoice ui={ui} mobile={p.mobile} model={item} />)}
      {!ui.matches().length && <Text style={body}>没有匹配的模型</Text>}
      {ui.matches().length > ui.limit() && <Action text="显示更多模型" compact onPress={() => ui.limit.set(ui.limit() + 24)} />}
    </Scroll>
  </View>;
}

function Parameter(p: Props & { field: "context" | "maxTokens"; label: string }) {
  const ui = p.ui;
  const max = () => p.field === "context" ? ui.current().upstreamContext : ui.current().upstreamMaxTokens;
  const value = () => ui.current()[p.field];
  return <View style={{ gap: 3 }}>
    <View style={between}>
      <Text style={label}>{p.label}</Text>
      <Text style={{ ...caption, flex: 1, textAlign: "right" }}>{max() ? "上限 " + max() : "上游未提供"}</Text>
      <Input accessibilityLabel={p.label} placeholder="默认" value={value()} disabled={!!ui.busy()}
        onChange={e => ui.change(p.field, e.value)} autoCorrect={false}
        style={{ ...input, ...mono, ...box, borderRadius: 8, height: 34, color: C.ink, width: 95 }} />
    </View>
    {!!max() && <Slider accessibilityLabel={"调整" + p.label} value={Number(value()) || 1}
      onChange={event => ui.change(p.field, String(event.value))} min={1} max={max()} step={1} disabled={!!ui.busy()}
      trackStyle={{ height: 22, justifyContent: "center" }} indicatorStyle={{ height: 4, borderRadius: 2, backgroundColor: C.line }}
      rangeStyle={{ backgroundColor: C.ink }} thumbStyle={{ width: 14, height: 14, borderRadius: 7, backgroundColor: C.ink }} />}
  </View>;
}

function Parameters(p: Props) {
  const ui = p.ui;
  return <View style={{ ...box, padding: 12, gap: 10 }}>
    <View style={between}>
      <Text style={label}>模型与官方参数</Text>
      {ui.drafts().length > 1 && <View style={{ ...row, gap: 5 }}>
        <Action name="上个模型" compact icon="back" disabled={!ui.index()} onPress={() => ui.index.set(ui.index() - 1)} />
        <Text style={mono}>{ui.index() + 1} / {ui.drafts().length}</Text>
        <Action name="下个模型" compact icon="chevron" disabled={ui.index() + 1 === ui.drafts().length}
          onPress={() => ui.index.set(ui.index() + 1)} />
      </View>}
    </View>
    <Field label="模型 ID" value={ui.current().id} placeholder="勾选上游模型或手动输入"
      disabled={!!ui.busy()} onChange={value => ui.change("id", value)} />
    <Parameter ui={ui} label="上下文长度" field="context" />
    <Parameter ui={ui} label="最大输出" field="maxTokens" />
  </View>;
}

function Editor(p: Props) {
  const ui = p.ui;
  const disabled = () => !!ui.busy();
  const hasKey = () => ui.editing()?.hasApiKey && !ui.clearKey();
  const short = () => windowSize().height - keyboardFrame().height < 450;
  return <View style={{ flex: 1, gap: 12, padding: p.mobile ? 16 : 24,
    paddingBottom: p.mobile ? 16 + (keyboardFrame().height ? 0 : safeArea().bottom) : 24 }}>
    <View style={{ ...between, ...divider }}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text role="header" style={heading}>{ui.editing() ? "编辑 API 配置" : "添加 API 配置"}</Text>
        {!short() && <Text style={caption}>拉取模型后自动填入上游提供的参数上限。</Text>}
      </View>
      <Action name="关闭弹窗" icon="close" compact onPress={ui.close} />
    </View>
    <Feedback ui={ui} />
    <Scroll testID="model-editor" style={{ flex: 1, minHeight: 0 }} contentStyle={{ gap: 14, paddingVertical: 2 }}>
      <View style={{ flexDirection: p.mobile ? "column" : "row", gap: 12 }}>
        <Field label="配置名称" value={ui.name()} placeholder="填写配置名称" disabled={disabled()}
          onChange={value => { ui.reset(); ui.name.set(value); }} />
        <Field label="接口地址 (Base URL)" name="API 地址" value={ui.baseUrl()} placeholder="https://api.openai.com/v1"
          disabled={disabled()} onChange={ui.changeBaseUrl} />
        {hasKey() && ui.baseUrl() !== ui.editing()?.baseUrl &&
          <Text style={{ ...caption, color: "#b42318" }}>保存前需重新输入 API Key，原密钥不会用于新地址。</Text>}
      </View>
      {ui.baseUrl().toLowerCase().startsWith("http://") && <Text style={caption}>HTTP 不加密传输内容，仅建议用于可信的本机服务。</Text>}
      <View style={{ gap: 4 }}>
        <View style={between}>
          <Text style={label}>API Key</Text>
          <Text style={caption}>本机加密保存</Text>
        </View>
        <View style={{ flexDirection: p.mobile ? "column" : "row", gap: 8 }}>
          <View style={{ ...box, ...row, minHeight: 40, paddingRight: 4, flex: p.mobile ? undefined : 1 }}>
            <Input accessibilityLabel="API Key" masked={!ui.revealed()} value={ui.apiKey()}
              placeholder={hasKey() ? "密钥已保存，留空保持不变" : "无密钥可留空"} autoCapitalize="none" autoCorrect={false}
              disabled={disabled()} onChange={event => { ui.reset(); ui.apiKey.set(event.value); }}
              style={{ ...input, flex: 1, minWidth: 0 }} />
            <Action name="显示或隐藏密钥" icon={ui.revealed() ? "eyeOff" : "eye"} compact
              onPress={() => ui.revealed.set(!ui.revealed())} />
          </View>
          <Action text="拉取上游模型" icon="sync" onPress={() => void ui.discover()} disabled={disabled()} />
        </View>
        {ui.editing()?.hasApiKey && !ui.apiKey() && <View style={{ ...row, gap: 8 }}>
          <Action text={ui.clearKey() ? "保留原密钥" : "清除密钥"} compact disabled={disabled()}
            onPress={() => { ui.reset(); ui.clearKey.set(!ui.clearKey()); }} />
          {ui.clearKey() && <Text style={caption}>保存后将清除原密钥。</Text>}
        </View>}
      </View>
      {ui.upstream().length > 0 && <ModelList ui={ui} mobile={p.mobile} />}
      <Parameters ui={ui} mobile={p.mobile} />
    </Scroll>
    <View style={between}>
      <Action text="测试连接" grow={p.mobile} onPress={() => void ui.discover(true)} disabled={disabled()} />
      {!p.mobile && <View style={{ flex: 1 }} />}
      {!p.mobile && <Action text="取消" onPress={ui.close} />}
      <Action text="保存配置" grow={p.mobile} primary onPress={() => void ui.save()} disabled={disabled()} />
    </View>
  </View>;
}

export function ModelSettingsPage(p: { mobile?: boolean } = {}) {
  const ui = modelSettings();
  const width = () => Math.min(576, windowSize().width - 32);
  const height = () => Math.min(ui.upstream().length ? 820 : 636, windowSize().height - 32);
  const sheetHeight = () => Math.min(windowSize().height * 0.88, windowSize().height - safeArea().top - keyboardFrame().height);
  return <View style={{ flex: 1, minWidth: 0 }}>
    <Scroll testID="model-settings" style={{ flex: 1 }} contentStyle={{ paddingHorizontal: p.mobile ? 16 : 32,
      paddingTop: p.mobile ? 0 : 32, paddingBottom: 32 }}>
      <View style={{ width: "100%", maxWidth: 672, alignSelf: "center", gap: p.mobile ? 16 : 24 }}>
        <View style={{ ...between, alignItems: "flex-start", ...(p.mobile ? {} : { ...divider, paddingBottom: 16 }) }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text role="header" style={{ ...heading, fontSize: 20, lineHeight: 28 }}>模型与 API</Text>
            <Text style={body}>{p.mobile ? "API Key 经本机加密保存，对话中可随时切换。" :
              "API Key 经本机加密保存，可在对话中随时切换已配置模型。"}</Text>
          </View>
          <Action name="添加配置" text={p.mobile ? "添加" : "添加配置"} compact={p.mobile} icon="plus" primary
            onPress={() => ui.edit()} disabled={!!ui.busy()} />
        </View>
        <View style={{ gap: 8 }}>
          {ui.providers().map(item => <ConfigCard item={item} ui={ui} mobile={p.mobile} />)}
          {!ui.providers().length && !ui.error() && !ui.busy() && <Text style={body}>暂无模型配置</Text>}
          {!ui.open() && <Feedback ui={ui} />}
        </View>
      </View>
    </Scroll>
    {p.mobile ? <Sheet side="bottom" open={ui.open()} closeOnSwipe onOpenChange={ui.close}
      accessibilityLabel="模型配置" backdropStyle={{ backgroundColor: "#1111114d" }}
      popupStyle={{ height: sheetHeight(), overflow: "hidden", backgroundColor: C.paper, borderTopLeftRadius: 16,
        borderTopRightRadius: 16, borderTopWidth: 1, borderTopColor: C.line }}>
      <Editor ui={ui} mobile />
    </Sheet> : <Dialog open={ui.open()} animation="fade" onOpenChange={ui.close} accessibilityLabel="模型配置"
      backdropStyle={{ backgroundColor: "#1111114d" }}
      style={{ ...box, width: width(), height: height(), overflow: "hidden", position: "absolute",
        left: (windowSize().width - width()) / 2, top: (windowSize().height - height()) / 2 }}>
      <Editor ui={ui} />
    </Dialog>}
  </View>;
}

import { effect, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../Icon";
import { C, body, center, focus, row } from "../theme";
import { getSettingsMenus, type SettingsPage, type SettingsNodeDefinition } from "./settingsRegistry";

export type SettingsUI = ReturnType<typeof createSettingsUI>;
export const headingStyle = { color: C.ink, fontSize: 18, lineHeight: 26, fontWeight: 600, letterSpacing: -0.36 };
export const settingCard = { borderWidth: 1, borderColor: C.line, borderRadius: 12, backgroundColor: C.paper } as const;

function locatePath(items: readonly SettingsNodeDefinition[], id: string, prefix: readonly string[] = []): readonly string[] | undefined {
  for (const item of items) {
    const path = [...prefix, item.id];
    if (item.id === id) return path;
    const nested = locatePath(item.children ?? [], id, path);
    if (nested) return nested;
  }
}

export function createSettingsUI() {
  const path = signal<readonly string[]>([]);
  const content = signal<SettingsPage | null>(null);
  const loading = signal(false);
  const error = signal("");
  let request = 0;

  function current() {
    let items: readonly SettingsNodeDefinition[] = getSettingsMenus();
    let selected: SettingsNodeDefinition | undefined;
    for (const id of path()) {
      selected = items.find(item => item.id === id);
      if (!selected) return undefined;
      items = selected.children ?? [];
    }
    return selected;
  }

  async function load(node: SettingsNodeDefinition | undefined) {
    const ticket = ++request;
    content.set(null);
    error.set("");
    if (!node?.load) {
      loading.set(false);
      return;
    }
    loading.set(true);
    try {
      const module = await node.load();
      const Page = typeof module === "function" ? module : module.default;
      if (ticket === request && current()?.id === node.id) content.set(Page);
    } catch {
      if (ticket === request) error.set("页面加载失败");
    } finally {
      if (ticket === request) loading.set(false);
    }
  }

  function open(node: SettingsNodeDefinition) {
    const next = locatePath(getSettingsMenus(), node.id);
    if (!next) return;
    path.set(next);
    void load(node);
  }

  function back() {
    request++;
    const next = path().slice(0, -1);
    path.set(next);
    void load(current());
  }

  function retry() { void load(current()); }

  return { path, current, content, loading, error, open, back, retry };
}

export const titleStyle = { color: C.ink, fontSize: 15, lineHeight: 22, fontWeight: 600, letterSpacing: -0.15 };
export const labelStyle = { color: C.ink, fontSize: 13, lineHeight: 18, fontWeight: 500 };
export const divider = { borderTopWidth: 1, borderTopColor: C.line };

function Summary(p: { node: SettingsNodeDefinition; active: boolean }) {
  const source = p.node.summary ?? p.node.description;
  const summary = signal(typeof source === "string" ? source : "");
  // The native stack keeps the menu mounted. Re-read counts when it becomes visible again.
  if (typeof source === "function") effect(() => {
    if (!p.active) return;
    let current = true;
    void source().then(value => { if (current) summary.set(value); })
      .catch(() => { if (current) summary.set("无法读取配置"); });
    return () => { current = false; };
  });
  return <Text style={body}>{summary()}</Text>;
}

export function MobileSettingsMenuButton(p: { node: SettingsNodeDefinition; active: boolean; open: SettingsUI["open"] }) {
  return <Button accessibilityLabel={p.node.title} onPress={() => p.open(p.node)}
    style={{ ...row, padding: 16, gap: 16 }} hoverStyle={{ backgroundColor: C.hover }} focusVisibleStyle={focus}>
    {p.node.icon && <Icon name={p.node.icon} size={20} />}
    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
      <Text style={titleStyle}>{p.node.title}</Text>
      {!!(p.node.summary || p.node.description) && <Summary node={p.node} active={p.active} />}
    </View>
    <Icon name="right" size={18} color={C.muted} />
  </Button>;
}

export function SettingsMenuButton(p: { node: SettingsNodeDefinition; ui: SettingsUI; depth?: number }) {
  const selected = () => p.ui.path().at(-1) === p.node.id;
  const color = () => selected() ? C.paper : C.secondary;
  return <Button accessibilityLabel={p.node.title} selected={selected()} onPress={() => p.ui.open(p.node)}
    style={{ ...row, gap: 8, padding: 8, paddingLeft: 8 + (p.depth ?? 0) * 14, borderRadius: 8,
      cursor: "pointer", backgroundColor: selected() ? C.ink : C.subtle }}
    hoverStyle={{ backgroundColor: selected() ? C.ink : C.hover }} focusVisibleStyle={focus}>
    {p.node.icon && <Icon name={p.node.icon} size={18} color={color()} />}
    <Text style={{ ...labelStyle, color: color(), flex: 1 }}>{p.node.title}</Text>
    {!!p.node.children?.length && <Icon name={p.ui.path().includes(p.node.id) ? "chevron" : "right"} size={14} color={color()} />}
  </Button>;
}

export function SettingsBody(p: { ui: SettingsUI; mobile?: boolean }) {
  const current = p.ui.current;
  const description = () => (p.mobile && current()?.mobileDescription) || current()?.description;
  const Page = () => {
    const Component = p.ui.content();
    return Component ? <Component mobile={p.mobile} /> : null;
  };
  return <View style={{ flex: 1, minWidth: 0 }}>
    {current()?.fullPage && p.ui.content() ? <Page /> :
      <Scroll style={{ flex: 1 }} contentStyle={{ paddingHorizontal: p.mobile ? 16 : 32,
        paddingTop: p.mobile ? 0 : 32, paddingBottom: 32 }}>
        <View style={{ width: "100%", maxWidth: p.mobile ? undefined : 672,
          alignSelf: "center", gap: p.mobile ? 16 : 24 }}>
          <View style={{ gap: 4, paddingBottom: p.mobile ? 0 : 16, borderBottomWidth: p.mobile ? 0 : 1, borderBottomColor: C.line }}>
            <Text role="header" style={headingStyle}>{current()?.title ?? "设置"}</Text>
            {!!description() && <Text style={body}>{description()}</Text>}
          </View>
          {p.ui.loading() ? <Text style={body}>正在加载…</Text> : p.ui.error() ? <View style={{ gap: 12 }}>
            <Text style={body}>{p.ui.error()}</Text>
            <Button accessibilityLabel="重新加载设置页" onPress={p.ui.retry} focusVisibleStyle={focus}
              style={{ ...center, alignSelf: "flex-start", minHeight: 40, paddingHorizontal: 14, ...settingCard }}>
              <Text style={labelStyle}>重新加载</Text>
            </Button>
          </View> : p.ui.content() ? <Page /> : null}
        </View>
      </Scroll>}
  </View>;
}

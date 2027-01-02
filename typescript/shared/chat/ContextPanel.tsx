import { Clipboard, computed, Scroll, signal, Text, View, windowSize } from "nsh";
import { Button, Dialog, Input } from "nsh/base";
import { summaryHistory, type ConversationSummary } from "../storage";
import type { SummaryBackup } from "../persistence/types";
import { body, C, center, focus, mono, row } from "../theme";
import { Icon } from "../Icon";
import { box, caption, label, title } from "./ChatFields";
import { assessContext, budget, draftCost, editedInput, unknownWindow } from "./compression";
import type { ChatProps } from "./ConversationParts";

const number = (value?: number) => value === undefined ? "未知" : String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const range = (s: Pick<ConversationSummary, "firstTurn" | "lastTurn">) => "第 " + s.firstTurn + " 至 " + s.lastTurn + " 轮";
const muted = { ...caption, color: C.secondary };
const warning = { ...body, color: "#a33126" };

function Action(p: { text: string; press: () => void; primary?: boolean; disabled?: boolean }) {
  return <Button accessibilityLabel={p.text} disabled={p.disabled} onPress={p.press} focusVisibleStyle={focus}
    style={{ ...box, ...center, borderRadius: 8, minHeight: 36, paddingHorizontal: 12, opacity: p.disabled ? 0.45 : 1,
      borderColor: p.primary ? C.ink : C.line, backgroundColor: p.primary ? C.ink : C.paper }}
    hoverStyle={{ backgroundColor: p.primary ? C.secondary : C.hover }}>
    <Text style={{ ...label, color: p.primary ? C.paper : C.ink }}>{p.text}</Text>
  </Button>;
}

function Stat(p: { name: string; value?: number }) {
  return <View style={{ ...row, justifyContent: "space-between" }}>
    <Text style={body}>{p.name}</Text><Text style={{ ...mono, color: C.ink }}>{number(p.value)}</Text>
  </View>;
}

export function ContextPanel(p: ChatProps) {
  const ui = p.ui;
  const page = signal<"closed" | "usage" | "cards" | "manual" | "list" | "edit" | "history">("closed");
  const backups = signal<SummaryBackup[]>([]);
  async function history() {
    busy.set(true);
    try { backups.set(await summaryHistory(ui.chat())); page.set("history"); }
    catch { error.set("无法读取失效摘要"); }
    finally { busy.set(false); }
  }
  const selected = signal<ConversationSummary | undefined>(undefined);
  const content = signal("");
  const count = signal("");
  const error = signal("");
  const busy = signal(false);
  const blocked = () => busy() || ui.changing() || ui.sending() || !!ui.compression()?.controller;
  const limits = () => budget(ui.models.choice() ?? {});
  const draft = computed(() => draftCost(ui.draft()));
  const total = () => (ui.context()?.input ?? 0) + draft();
  const percentage = () => limits().window && ui.context() ? total() * 100 / limits().window! : undefined;
  const percentLabel = () => {
    const n = percentage();
    return n === undefined ? "未知" : n < 1 ? "<1%" : Math.floor(n) + "%";
  };
  const meterColor = () => total() + (limits().reply ?? 0) + limits().safety > (limits().window ?? Infinity)
    ? warning.color : C.secondary;
  const width = () => Math.min(436, windowSize().width - 32);
  const height = () => Math.min(508, windowSize().height - 48);
  const turns = () => ui.context()?.turns.length ?? 0;
  const plan = computed(() => {
    const prefs = ui.preferences(), context = ui.context(), model = ui.models.choice();
    if (page() !== "manual" || !prefs || !context || !model) return undefined;
    return assessContext(context, model, prefs, /^\d+$/.test(count()) ? Number(count()) : 0);
  });
  const editedTotal = computed(() => {
    const s = selected();
    if (page() !== "edit" || !s || !ui.context()) return undefined;
    return editedInput(ui.context()!, s, content()) + draft();
  });
  const close = () => {
    if (busy()) return;
    page.set("closed");
    selected.set(undefined);
    content.set("");
    error.set("");
  };
  function back() {
    if (busy()) return;
    error.set("");
    if (page() === "usage") close();
    else page.set(page() === "edit" || page() === "history" ? "list" : "usage");
  }
  function manual() {
    count.set(String(Math.min(ui.preferences()?.compressionTurns ?? 50, Math.max(1, turns() - 1))));
    page.set("manual");
  }
  async function submit() {
    if (blocked()) return;
    busy.set(true);
    error.set("");
    try {
      const preview = plan()?.plan;
      if (page() === "manual" && preview) await ui.manualCompression(preview, Number(count()));
      else if (page() === "edit" && selected()) await ui.editSummary(selected()!, content());
      else return;
    } catch (e) {
      error.set(e instanceof Error ? e.message : "操作失败，请重试");
      return;
    } finally { busy.set(false); }
    if (page() === "edit") back();
    else close();
  }
  return <View>
    <Button accessibilityLabel="上下文详情" onPress={() => page.set("usage")} disabled={ui.cleared()}
      style={{ justifyContent: "center", gap: 3, height: 32, paddingHorizontal: 4, borderRadius: 6, cursor: "pointer" }}
      hoverStyle={{ backgroundColor: C.hover }} focusVisibleStyle={focus}>
      <Text testID="上下文占用" style={{ ...caption, color: meterColor() }}>
        {p.mobile && percentage() === undefined ? "上下文" : "上下文 " + percentLabel()}
      </Text>
      <View style={{ height: 3, borderRadius: 2, backgroundColor: C.line }}>
        <View style={{ height: 3, borderRadius: 2, backgroundColor: meterColor(),
          width: (Math.min(100, percentage() ?? 0) + "%") as `${number}%` }} />
      </View>
    </Button>
    <Dialog open={page() !== "closed" && !ui.cleared()} animation="fade" accessibilityLabel="管理上下文"
      onOpenChange={e => { if (!e.open) close(); }} backdropStyle={{ backgroundColor: "#1111114d" }}
      style={{ ...box, position: "absolute", padding: 18, gap: 14, width: width(), height: height(),
        top: (windowSize().height - height()) / 2, left: (windowSize().width - width()) / 2 }}>
      <View style={{ ...row, justifyContent: "space-between" }}>
        <Text role="header" style={title}>{page() === "manual" ? "手动压缩" : page() === "edit" ? "编辑摘要" :
          page() === "history" ? "失效摘要" : page() === "list" ? "对话摘要" : page() === "cards" ? "卡片发送预览" : "上下文用量"}</Text>
        <Action text={page() === "usage" ? "关闭详情" : "返回上页"} press={back} disabled={busy()} />
      </View>
      {page() === "usage" && <Scroll style={{ flex: 1 }}>
        {ui.context() ? <View style={{ gap: 6 }}>
          <Text style={{ ...title, color: meterColor() }}>约 {number(total())} / {number(limits().window)} tokens</Text>
          <Text style={muted}>按下次发送估算，包含草稿和消息格式开销。</Text>
          <Stat name="系统提示词与格式" value={ui.context()!.parts.system} />
          <Stat name="角色卡" value={ui.context()!.parts.roles} />
          <Stat name="世界书" value={ui.context()!.parts.worlds} />
          <Stat name="补充卡" value={ui.context()!.parts.supplements} />
          {ui.context()!.cards.length > 0 && <Button accessibilityLabel="预览卡片正文" onPress={() => page.set("cards")}
            style={{ ...row, gap: 8, paddingHorizontal: 12, borderRadius: 8, cursor: "pointer",
              minHeight: p.mobile ? 48 : 36, backgroundColor: C.subtle }}
            focusVisibleStyle={focus} hoverStyle={{ backgroundColor: C.hover }} activeStyle={{ backgroundColor: C.line }}>
            <Icon name="eye" size={16} color={C.secondary} />
            <Text style={{ ...label, flex: 1 }}>预览卡片正文</Text>
            <Text style={muted}>{ui.context()!.cards.length + " 项"}</Text>
            <Icon name="right" size={14} color={C.secondary} />
          </Button>}
          <Stat name="历史摘要" value={ui.context()!.parts.summaries} />
          <Stat name="未压缩消息" value={ui.context()!.parts.history} />
          <Stat name="当前草稿" value={draft()} />
          <View style={{ borderTopWidth: 1, borderTopColor: C.line, marginVertical: 3 }} />
          <Stat name="回复预留" value={limits().reply} />
          <Stat name="安全余量" value={limits().window ? limits().safety : undefined} />
          <Text style={body}>自动压缩 · {!ui.preferences()?.autoCompress ? "已关闭" : ui.preferences()?.smartCompress ?
            "智能" : ui.preferences()!.compressionThreshold + "% 时压缩 " + ui.preferences()!.compressionTurns + " 轮"}</Text>
          {!limits().window && <Text style={muted}>{ui.models.choice() ? unknownWindow : "请先配置并选择模型"}</Text>}
          {meterColor() === warning.color && <Text style={warning}>预留回复后空间不足，请缩短输入或压缩历史。</Text>}
        </View> : <Text style={warning}>{ui.contextError()}</Text>}
      </Scroll>}
      {page() === "cards" && <Scroll testID="卡片发送内容" style={{ flex: 1, minHeight: 0 }} contentStyle={{ gap: 16 }}>
        <Text style={muted}>以下是下次请求中随系统提示词发送的卡片内容。</Text>
        {ui.context()?.cards.map(card => <View style={{ gap: 6, minWidth: 0 }}>
          <Text role="header" style={title}>{card.heading}</Text>
            {!!card.body && <Text style={{ ...body, fontSize: 14, lineHeight: 24 }}>{card.body}</Text>}
        </View>)}
      </Scroll>}
      {page() === "usage" && <View style={{ ...row, justifyContent: "space-between" }}>
        <Action text={"对话摘要 · " + ui.chat().summaries.length} press={() => page.set("list")} />
        <Action text="手动压缩" primary press={manual} disabled={blocked() || !ui.context() || !limits().window || !ui.preferences()} />
      </View>}
      {page() === "list" && <Scroll style={{ flex: 1 }}>
        <View style={{ gap: 10 }}>
          <Text style={body}>{ui.chat().summaries.length ? "选择摘要可修改后续请求使用的内容。聊天原文始终保留。" : "还没有生成摘要。"}</Text>
          <Action text="查看失效摘要" press={history} disabled={busy()} />
          {ui.chat().summaries.map(s => <Button accessibilityLabel={range(s)} focusVisibleStyle={focus}
            style={{ ...box, padding: 12, gap: 6 }} hoverStyle={{ backgroundColor: C.hover }}
            onPress={() => { selected.set(s); content.set(s.content); page.set("edit"); }}>
            <Text style={label}>{range(s)}</Text>
            <Text style={{ ...body, numberOfLines: 3, textOverflow: "ellipsis" }}>{s.content}</Text>
          </Button>)}
        </View>
      </Scroll>}
      {page() === "history" && <Scroll style={{ flex: 1 }} contentStyle={{ gap: 12 }}>
        <Text style={muted}>{backups().length ? "以下备份不会发送给模型。可复制后手动整理。" : "本分支暂无失效摘要。"}</Text>
        {backups().map(s => <View style={{ ...box, padding: 12, gap: 8 }}>
          <Text style={label}>{range(s)}</Text><Text style={muted}>{s.savedAt}</Text><Text style={body}>{s.content}</Text>
          <Action text="复制摘要" press={async () => {
            try { error.set(await Clipboard.writeText(s.content) === "failed" ? "复制失败" : "已复制内容"); }
            catch { error.set("复制失败"); }
          }} />
        </View>)}
      </Scroll>}
      {page() === "edit" && selected() && <View style={{ flex: 1, gap: 10 }}>
        <Text style={label}>{range(selected()!)}</Text>
        <Input accessibilityLabel="摘要正文" multiline submitBehavior="newline" value={content()} disabled={busy()}
          onChange={e => { content.set(e.value); error.set(""); }}
          style={{ ...box, ...body, color: C.ink, flex: 1, minHeight: 60, padding: 12 }} focusStyle={{ borderColor: C.ink }} />
        <Text style={muted}>保存后预计输入 {number(editedTotal())} tokens，含草稿。原文不变。</Text>
        {(editedTotal() ?? 0) + (limits().reply ?? 0) + limits().safety > (limits().window ?? Infinity) &&
          <Text style={warning}>修改后可能超出模型窗口。</Text>}
        <Action text="保存摘要" primary press={submit} disabled={blocked() || !content().trim() || content().trim() === selected()?.content} />
      </View>}
      {page() === "manual" && <Scroll style={{ flex: 1 }}>
        <View style={{ gap: 12 }}>
          <Text style={body}>可压缩 {turns()} 轮。从最早未压缩的一问一答开始，不发送草稿。</Text>
          <View style={{ ...row, gap: 12 }}>
            <Text style={label}>本次轮数</Text>
            <Input accessibilityLabel="手动压缩轮数" value={count()} disabled={busy()}
              onChange={e => { count.set(e.value); error.set(""); }}
              style={{ ...box, ...body, color: C.ink, width: 96, height: 36, paddingHorizontal: 10 }} />
          </View>
          {!!plan()?.warning && <Text style={warning}>{plan()?.warning}</Text>}
          {!!plan()?.plan && <View style={{ ...box, backgroundColor: C.subtle, padding: 12, gap: 6 }}>
            <Text style={label}>{range(plan()!.plan!.target)}</Text>
            <Text style={body}>{ui.models.choice()?.title}</Text>
            <Stat name="预计输入 tokens" value={plan()?.plan?.input} />
            <Stat name="最多输出 tokens" value={plan()?.plan?.maxTokens} />
          </View>}
          <Text style={body}>确认后将全部有效上下文发送给当前模型，额外调用一次，可能产生费用。仅生成所选范围的摘要，保留全部原文和自动压缩设置。</Text>
        </View>
      </Scroll>}
      {!!error() && <Text role="status" style={warning}>{error()}</Text>}
      {page() === "manual" && <Action text="确认压缩" primary press={submit} disabled={blocked() || !plan()?.plan} />}
    </Dialog>
  </View>;
}

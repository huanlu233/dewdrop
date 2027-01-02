import { Clipboard, signal } from "nsh";
import type { ConversationUI } from "./conversation";
import { locate, samePath, type Redo } from "./branches";
import { listBranches, listVersions } from "../storage";
import type { Branch, Version } from "../persistence/types";

export type MessagePage = "消息操作" | "编辑消息" | "编辑并重发" | "指导重生成" | "消息版本" | "回答版本" | "对话分支";
export const branchName = (id: number) => id === 1 ? "原始剧情" : "分支 " + String(id).padStart(2, "0");

export async function copyMessage(ui: ConversationUI, content: string) {
  try { ui.notify(await Clipboard.writeText(content) === "failed" ? "复制失败" : "已复制内容"); }
  catch { ui.notify("复制失败"); }
}

export function messageActions(ui: ConversationUI) {
  const source = ui.chat();
  const { id: targetMessageId, page: initial } = ui.action()!;
  const { target, message, turns, greeting } = locate(source, targetMessageId);
  const user = message.role === "user";
  const speaker = user ? "我" : source.cardSnapshots.find(card => card.category === "角色卡")?.name ?? "助手";
  const retry = !ui.sending() && ui.retry()?.targetMessageId === targetMessageId ? ui.retry() : undefined;
  const resume = retry?.mode === "guided" ? "指导重生成" : retry?.mode === "edit-resend" ? "编辑并重发" : undefined;
  const page = signal<MessagePage>(initial === "消息操作" && resume ? resume : initial);
  const guided = () => page() === "指导重生成";
  const editor = () => page() === "编辑消息" || page() === "编辑并重发" || guided();
  const text = signal(guided() ? (retry?.mode === "guided" ? retry.guidance : "") :
    page() === "编辑并重发" && retry?.mode === "edit-resend" ? retry.text : message.content);
  const reference = signal(guided() && retry?.mode === "guided" ? retry.referenceOriginal : true);
  const expanded = signal(false);
  const confirm = signal(false);
  const busy = signal(false);
  const choices = signal<(Branch | Version)[]>([]);
  const dirty = () => editor() && text() !== (guided() ? "" : message.content);
  const blocked = () => busy() || ui.changing() || ui.sending() || ui.cleared();
  const affected = () => ui.chat().summaries.some(s => s.lastTurn >= (target?.turn ?? 0));
  const primary = () => guided() ? "重新生成" : page() === "编辑消息" ? "保存" : "重新发送";
  const disabled = () => blocked() || !text().trim() || (page() === "编辑消息" && !dirty());
  const hint = () => guided() ? "生成要求仅发送给本次使用的模型服务，不加入聊天记录。" : page() === "编辑消息" ?
    "仅修改当前分支，保留后续对话。" : `将从第 ${target!.turn} 轮开始新分支，保留原有的 ${turns - target!.turn} 轮后续对话。`;

  // Looking at another message must not discard an interrupted edit or its guidance.
  function discard() {
    const pending = ui.retry();
    if (pending?.targetMessageId === targetMessageId &&
        ((guided() && pending.mode === "guided") || (page() === "编辑并重发" && pending.mode === "edit-resend"))) {
      ui.retry.set(undefined);
    }
  }
  function dismiss() {
    discard();
    ui.error.set("");
    ui.action.set(undefined);
  }
  async function run(work: () => Promise<void>) {
    if (blocked()) return;
    busy.set(true);
    try { await work(); }
    catch (e) { ui.error.set(e instanceof Error ? e.message : "操作失败，请重试"); }
    finally { busy.set(false); }
  }
  function options(versions: boolean) {
    void run(async () => {
      ui.error.set("");
      const result = versions ? await listVersions(source.id, targetMessageId) : await listBranches(source.id);
      if (!samePath(source, ui.chat())) throw new Error("对话已变更，请重新打开");
      choices.set(result);
      page.set(versions ? user ? "消息版本" : "回答版本" : "对话分支");
    });
  }
  function select(choice: Branch | Version) {
    void run(() => ui.changeHistory(source, { branch: choice.branchId, message: "id" in choice ? choice.id : undefined }));
  }
  function submit() {
    if (disabled()) return;
    if (page() === "编辑消息") {
      void run(() => ui.changeHistory(source, { id: targetMessageId, content: text() }));
      return;
    }
    const request: Redo = guided() ? { mode: "guided", targetMessageId, guidance: text(), referenceOriginal: reference() } :
      { mode: "edit-resend", targetMessageId, text: text() };
    void ui.generate(request, source);
  }
  if (initial !== "消息操作" && !editor()) options(initial !== "对话分支");
  return { source, targetMessageId, target, message, greeting, user, speaker, page, text, reference, expanded, confirm,
    busy, choices, editor, guided, dirty, blocked, affected, primary, disabled, hint, options, select, submit, discard, dismiss };
}

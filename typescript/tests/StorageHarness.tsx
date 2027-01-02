import { mountTest } from "./TestDatabase";
import { signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { conversationUI } from "../shared/chat/conversation";
import { createChatUI } from "../shared/chat/chatUI";
import { completeConversationTurn, createConversation, deleteRepositoryCard, deleteConversation,
  exportRepositoryCard, getConversation, importRepositoryCard, listRepositoryCards, renameConversation,
  listConversations, saveRepositoryCard, updateConversationDraft, updateConversationModel,
  deleteConversations, setConversationsArchived, conversationSystemPrompt, getChatPreferences,
  updateChatPreferences, clearAllConversations, type StoredConversation } from "../shared/storage";

function ActiveChat(p: { chat: StoredConversation }) {
  const ui = conversationUI(p.chat);
  const list = createChatUI(() => {});
  return <View>
    <Text>{ui.cleared() ? "已清空" : ui.changing() ? "载入中" : ui.stream() ? "流式" : "完整"}</Text>
    <Text>{"列表数量" + list.visible().length}</Text>
    <Text>{ui.error() || ui.partial() || ui.chat().messages.at(-1)?.content || ""}</Text>
    <Button accessibilityLabel="切换模式" disabled={ui.sending() || ui.changing() || ui.cleared()}
      onPress={ui.toggleStream}><Text>切换模式</Text></Button>
    <Button accessibilityLabel="发送测试消息" onPress={() => { ui.changeDraft("问题"); void ui.send(); }}>
      <Text>发送测试消息</Text>
    </Button>
    <Button accessibilityLabel="连续提交重生成" onPress={() => {
      const request = { mode: "regenerate" as const, targetMessageId: ui.chat().messages.at(-1)!.id };
      void ui.generate(request);
      void ui.generate(request);
    }}><Text>连续提交重生成</Text></Button>
  </View>;
}

function StorageHarness() {
  const status = signal("");
  const chatId = signal("");
  const cardId = signal("");
  const active = signal<StoredConversation | null>(null);
  const pending = signal(false);
  async function run(work: () => Promise<unknown>) {
    pending.set(true);
    try { status.set(JSON.stringify(await work())); }
    catch (error) { status.set("ERROR:" + String(error)); }
    finally { pending.set(false); }
  }
  return <View style={{ gap: 8, padding: 16 }}>
    <Button accessibilityLabel="保存角色卡" onPress={() => void run(async () => {
      const card = await saveRepositoryCard({ category: "角色卡", name: "角色", description: "简介", content: "角色正文" });
      cardId.set(card.id);
      return card;
    })}><Text>保存角色卡</Text></Button>
    <Button accessibilityLabel="更新角色卡" onPress={() => void run(async () => {
      const card = (await listRepositoryCards()).find(item => item.category === "角色卡");
      if (!card) return null;
      return saveRepositoryCard({ ...card, content: "角色正文新版" });
    })}><Text>更新角色卡</Text></Button>
    <Button accessibilityLabel="保存世界书" onPress={() => void run(() => saveRepositoryCard({
      category: "世界书", name: "世界", description: "", content: "世界正文" }))}><Text>保存世界书</Text></Button>
    <Button accessibilityLabel="列出卡片" onPress={() => void run(listRepositoryCards)}><Text>列出卡片</Text></Button>
    <Button accessibilityLabel="导出卡片" onPress={() => void run(async () => {
      const cards = await listRepositoryCards();
      return cards[0] ? exportRepositoryCard(cards[0]) : "";
    })}><Text>导出卡片</Text></Button>
    <Button accessibilityLabel="导入卡片" onPress={() => void run(async () => {
      const cards = await listRepositoryCards();
      return cards[0] ? importRepositoryCard(exportRepositoryCard(cards[0])) : null;
    })}><Text>导入卡片</Text></Button>
    <Button accessibilityLabel="删除卡片" onPress={() => void run(() => deleteRepositoryCard(cardId()))}><Text>删除卡片</Text></Button>
    <Button accessibilityLabel="创建对话" onPress={() => void run(async () => {
      const cards = await listRepositoryCards();
      const chat = await createConversation({ cardIds: cards.map(card => card.id) });
      chatId.set(chat.id);
      return chat;
    })}><Text>创建对话</Text></Button>
    <Button accessibilityLabel="存储草稿" onPress={() => void run(() => updateConversationDraft(chatId(), "未发送草稿"))}><Text>存储草稿</Text></Button>
    <Button accessibilityLabel="选择模型" onPress={() => void run(() => updateConversationModel(chatId(), "provider-1", "model-1"))}><Text>选择模型</Text></Button>
    <Button accessibilityLabel="完成回合" onPress={() => void run(() => completeConversationTurn(chatId(), "你好", "你好，欢迎。", "你好 · 你好，欢迎。"))}><Text>完成回合</Text></Button>
    <Button accessibilityLabel="手动命名" onPress={() => void run(() => renameConversation(chatId(), "手动标题"))}><Text>手动命名</Text></Button>
    <Button accessibilityLabel="读取对话" onPress={() => void run(async () => {
      const chats = await listConversations();
      return chats[0] ? getConversation(chats[0].id) : null;
    })}><Text>读取对话</Text></Button>
    <Button accessibilityLabel="删除对话" onPress={() => void run(async () => {
      const chats = await listConversations();
      return chats[0] ? deleteConversation(chats[0].id) : false;
    })}><Text>删除对话</Text></Button>
    <Button accessibilityLabel="卡包对话" onPress={() => void run(async () => {
      const cards = await listRepositoryCards();
      const chat = await createConversation({ title: "卡包", officialSystemPrompt: "规则",
        cardIds: cards.map(card => card.id), packageCards: [
          { category: "补充卡", name: "补充", content: "补充正文" },
          { category: "角色卡", name: "乙", content: "角色乙" },
          { category: "角色卡", name: "甲", content: "角色甲" },
        ] });
      chatId.set(chat.id);
      return conversationSystemPrompt(chat);
    })}><Text>卡包对话</Text></Button>
    <Button accessibilityLabel="并发写入" onPress={() => void run(() => Promise.all([
      createConversation({ title: "A" }), createConversation({ title: "B" }), createConversation({ title: "C" }),
    ]))}><Text>并发写入</Text></Button>
    <Button accessibilityLabel="归档前两项" onPress={() => void run(async () =>
      setConversationsArchived((await listConversations()).slice(0, 2).map(item => item.id), true)
    )}><Text>归档前两项</Text></Button>
    <Button accessibilityLabel="全部解除归档" onPress={() => void run(async () =>
      setConversationsArchived((await listConversations()).map(item => item.id), false)
    )}><Text>全部解除归档</Text></Button>
    <Button accessibilityLabel="批量删除归档" onPress={() => void run(async () =>
      deleteConversations((await listConversations()).filter(item => item.archived).map(item => item.id))
    )}><Text>批量删除归档</Text></Button>
    <Button accessibilityLabel="回复为空" onPress={() => void run(() =>
      completeConversationTurn(chatId(), "你好", " ")
    )}><Text>回复为空</Text></Button>
    <Button accessibilityLabel="无效导入" onPress={() => void run(() =>
      importRepositoryCard('{"format":"dewdrop.card","version":999}')
    )}><Text>无效导入</Text></Button>
    <Button accessibilityLabel="偏好读取" onPress={() => void run(getChatPreferences)}><Text>偏好读取</Text></Button>
    <Button accessibilityLabel="关闭偏好" onPress={() => void run(() => Promise.all([
      updateChatPreferences({ stream: false }), updateChatPreferences({ autoTitle: false }),
    ]))}><Text>关闭偏好</Text></Button>
    <Button accessibilityLabel="开启标题" onPress={() => void run(() => updateChatPreferences({ autoTitle: true }))}>
      <Text>开启标题</Text>
    </Button>
    <Button accessibilityLabel="清空聊天" onPress={() => void run(clearAllConversations)}><Text>清空聊天</Text></Button>
    <Button accessibilityLabel="进入新对话" onPress={() => void run(async () => {
      active.set(await createConversation());
      return "已进入";
    })}><Text>进入新对话</Text></Button>
    {active() && <ActiveChat chat={active()!} />}
    {pending() && <Text>处理中</Text>}
    <Text accessibilityLabel="操作结果">{status()}</Text>
  </View>;
}

mountTest(StorageHarness);

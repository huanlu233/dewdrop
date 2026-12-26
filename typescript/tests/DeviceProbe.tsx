import { appInfo, mount, platform, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Application } from "nsh/desktop";
import { writeFile } from "fs/promises";
import process from "process";
import { readDocument, saveDocument } from "../shared/persistence/documents";
import { legacySource, storesBesideExecutable } from "../shared/appStorage";
import { initializeStorage, serialized } from "../shared/persistence/session";
import { database } from "../shared/persistence/sqlite";
import { openSqlite } from "../shared/persistence/migration";
import { createConversation, updateConversationDraft, getConversation, listConversations,
  completeConversationTurn } from "../shared/storage";

const sample = "Dewdrop\n中文 ' ?\n文件往返";
const desktop = platform.os === "windows";
const db = database(storesBesideExecutable ? "portable" : "device");

async function checkDatabase() {
  await initializeStorage(() => openSqlite(db, legacySource()));
  if (platform.os === "android") {
    // The native device scope uses this directory. JavaScript has no permission to open the file directly.
    if (!process.dataDir?.includes("/" + appInfo().id + "/files/") || !(await db.status()).active) {
      throw new Error("应用私有目录或数据库状态异常");
    }
  }
  const chats = await listConversations();
  if (chats.length === 0) {
    const chat = await createConversation();
    await Promise.all([updateConversationDraft(chat.id, "first"), updateConversationDraft(chat.id, sample)]);
    const message = { id: "duplicate", createdAt: chat.createdAt, content: "失败" };
    let rolledBack = false;
    try {
      await serialized(store => store.changeChat(chat, { kind: "turn", title: "不应写入",
        messages: [{ ...message, role: "user" }, { ...message, role: "assistant" }] }, chat.updatedAt));
    } catch { rolledBack = true; }
    const saved = await getConversation(chat.id);
    if (!rolledBack || saved?.draft !== sample || saved.messages.length) throw new Error("rollback");
    return "ROLLBACK_OK";
  }
  const [chat] = chats;
  if (chats.length !== 1) throw new Error("duplicate import");
  if (chat.draft === sample) {
    await completeConversationTurn(chat.id, "你好", "回复", "标题");
    return "REOPEN_OK";
  }
  if (chat.messages.map(m => m.content).join() !== "你好,回复" || chat.draft || chat.title !== "标题") {
    throw new Error("restart");
  }
  return "TURN_OK";
}

function Probe() {
  const status = signal("START");
  async function report(result: string) {
    status.set(result);
    if (desktop) await writeFile("probe.txt", result);
  }
  async function testSave() {
    await report(await saveDocument(sample) ? "SAVE_OK" : "CANCELLED");
  }
  async function testRead() {
    await report(await readDocument() === sample ? "READ_OK" : "READ_FAILED");
  }
  function failed(error: unknown) { void report("FAILED " + String(error)); }
  async function run() {
    if (!appInfo().id?.endsWith(".storageprobe")) throw new Error("使用独立测试应用 ID");
    await report(await checkDatabase());
    if (desktop && Application.launch().args.includes("--save")) await testSave();
    if (desktop && Application.launch().args.includes("--read")) await testRead();
  }
  void run().catch(failed);
  return <View style={{ flex: 1, justifyContent: "center", alignItems: "center", gap: 30, backgroundColor: "#ffffff" }}>
    <Text>{status()}</Text>
    <Button accessibilityLabel="Save" style={{ height: 60, width: 200 }} onPress={() => void testSave().catch(failed)}>
      <Text>Save</Text>
    </Button>
    <Button accessibilityLabel="Read" style={{ height: 60, width: 200 }} onPress={() => void testRead().catch(failed)}>
      <Text>Read</Text>
    </Button>
  </View>;
}

mount(Probe);

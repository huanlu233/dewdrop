import { mountTest } from "./TestDatabase";
import { platform, View } from "nsh";
import { DesktopConversation } from "../desktop/DesktopConversation";
import { MobileConversation } from "../mobile/MobileConversation";
import type { StoredConversation } from "../shared/storage";

const time = "2026-12-20T08:00:00.000Z";
const chat: StoredConversation = {
  id: "chat-ui", title: "世界", titleMode: "automatic", createdAt: time, updatedAt: time,
  modelProfileId: null, modelId: null, officialSystemPrompt: "", cardSnapshots: [], summaries: [], draft: "",
  messages: [
    { id: "a", role: "assistant", content: "第一条消息", createdAt: time },
    { id: "u", role: "user", content: "测试消息", createdAt: time },
    { id: "b", role: "assistant", content: "较长的消息正文用于检查窄屏换行。".repeat(5), createdAt: time },
  ],
};

function Harness() {
  const mobile = platform.os === "android" || platform.os === "ios" || platform.idiom === "phone";
  return <View style={{ flex: 1 }}>{mobile
    ? <MobileConversation chat={chat} onBack={() => {}} />
    : <DesktopConversation chat={chat} onBack={() => {}} />}</View>;
}

mountTest(Harness);

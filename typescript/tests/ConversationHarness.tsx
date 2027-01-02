import { mountTest } from "./TestDatabase";
import { host, platform, signal, View } from "nsh";
import { DesktopConversation } from "../desktop/DesktopConversation";
import { MobileConversation } from "../mobile/MobileConversation";
import { clearAllConversations, getConversation, type StoredConversation } from "../shared/storage";

function Harness() {
  const mobile = platform.os === "android" || platform.os === "ios" || platform.idiom === "phone";
  const chat = signal<StoredConversation | undefined>(undefined);
  host.on("clearChats", () => { void clearAllConversations(); });
  void getConversation("chat-ui").then(value => chat.set(value));
  return <View style={{ flex: 1 }}>{chat() && (mobile
    ? <MobileConversation chat={chat()!} onBack={() => chat.set(undefined)} />
    : <DesktopConversation chat={chat()!} onBack={() => chat.set(undefined)} />)}</View>;
}

mountTest(Harness);

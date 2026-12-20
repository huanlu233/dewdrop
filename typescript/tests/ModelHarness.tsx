import { mount, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { completeChat, discoverModels } from "../shared/modelApi";

function ModelHarness() {
  const baseUrl = signal("");
  const status = signal("");
  const tokens = signal("");
  let controller = new AbortController();
  const start = async (stream: boolean, list = false) => {
    controller = new AbortController();
    try {
      const provider = { baseUrl: baseUrl() || "https://models.example/v1", apiKey: "test-key", selectedModel: "test-model" };
      if (list) {
        status.set((await discoverModels(provider.baseUrl, provider.apiKey)).join(","));
        return;
      }
      const result = await completeChat(provider, [{ role: "user", content: "你好" }], {
        stream, signal: controller.signal, onToken: token => tokens.set(tokens() + token),
      });
      status.set("完成 " + result.content + " " + result.finishReason);
    } catch (error) { status.set((error as Error).message); }
  };
  return <View style={{ gap: 12 }}>
    <Input accessibilityLabel="地址" value={baseUrl()} onChange={event => baseUrl.set(event.value)} />
    <Button onPress={() => void start(true, true)}><Text>拉取</Text></Button>
    <Button onPress={() => void start(true)}><Text>流式</Text></Button>
    <Button onPress={() => void start(false)}><Text>普通</Text></Button>
    <Button onPress={() => controller.abort()}><Text>取消</Text></Button>
    <Text>{status()}</Text>
    <Text>{"增量 " + tokens()}</Text>
  </View>;
}

mount(ModelHarness);

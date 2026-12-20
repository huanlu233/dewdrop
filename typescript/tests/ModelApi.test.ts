import { expect, open, test, type StubResponse } from "nsh/test";

const route = "POST https://models.example/v1/chat/completions";
const chunk = (value: string) => 'data: {"choices":[{"delta":{"content":"' + value + '"}}]}\r\n\r\n';
const appWith = (reply: StubResponse) => open("./ModelHarness.tsx", {
  storage: { "dewdrop.welcome.v1": "done" }, network: { [route]: reply },
});

test("SSE 处理跨块事件并在 DONE 时结束长连接", async () => {
  const app = await appWith({ headers: { "content-type": "text/event-stream" }, body: chunk("你").slice(0, 17),
    parts: [{ body: chunk("你").slice(17) + chunk("好") },
      { body: 'data: {"choices":[{"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n' + chunk("多余") }], open: true });
  await app.press("流式");
  await app.waitFor("完成 你好 stop");
  expect(app.shows("增量 你好")).toBe(true);
  const request = app.requests()[0];
  expect(JSON.parse(request.body ?? "{}")).toEqual({
    model: "test-model", stream: true, messages: [{ role: "user", content: "你好" }],
  });
  expect(Object.values(request.headers)).toContain("Bearer test-key");
});

for (const action of ["普通", "流式"]) {
  test(action + "模式兼容服务端返回普通 JSON", async () => {
    const app = await appWith({ body: { choices: [{ message: { content: "回答" }, finish_reason: "stop" }] } });
    await app.press(action);
    await app.waitFor("完成 回答 stop");
    expect(app.shows("增量 回答")).toBe(true);
    expect(JSON.parse(app.requests()[0].body ?? "{}").stream).toBe(action === "流式");
  });
}

for (const [title, body, expected] of [
  ["提前断开", chunk("未完成"), "流式响应中途断开，请重试"],
  ["错误事件", chunk("未完成") + 'data: {"error":"secret-reflected"}\n\n', "模型流式响应出错"],
  ["无效 JSON", "data: {bad}\n\n", "服务响应格式无效，请检查 API 地址"],
  ["空响应", "data: [DONE]\n\n", "模型未返回有效文本，请检查服务与模型设置"],
]) {
  test("SSE 拒绝" + title, async () => {
    const app = await appWith({ body });
    await app.press("流式");
    await app.waitFor(expected);
    expect(app.texts().join("").includes("secret-reflected")).toBe(false);
  });
}

test("SSE 等待后续内容时可以主动取消", async () => {
  const app = await appWith({ body: chunk("未完成"), open: true });
  await app.press("流式");
  await app.waitFor("增量 未完成");
  await app.press("取消");
  await app.waitFor("请求已取消");
});

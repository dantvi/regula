import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { createClaudeAnswerer, sourceLabel, type AnswerSource } from "../src";

const KEY = "test-key";

const source = (changes: Partial<AnswerSource> = {}): AnswerSource => ({
  identifier: "AFS 2099:1",
  title: "Testföreskrifter",
  binding: true,
  chapter: "2 kap. Buller",
  heading: "Gränsvärden",
  section: "4 §",
  url: "https://www.av.se/1/#4",
  content: "Högst 85 dB.",
  ...changes,
});

const message = (changes: object = {}) => ({
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "test-model",
  content: [{ type: "text", text: "Svar." }],
  stop_reason: "end_turn",
  usage: { input_tokens: 10, output_tokens: 5 },
  ...changes,
});

/** Starts a stand-in for the API that gives the replies in order. */
async function setup(
  t: TestContext,
  replies: { status?: number; body: unknown }[],
) {
  const requests: { url?: string; auth?: string; body: any }[] = [];
  const server = http.createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    requests.push({
      url: req.url,
      auth: req.headers.authorization,
      body: JSON.parse(text),
    });
    const reply = replies[Math.min(requests.length, replies.length) - 1];
    res.writeHead(reply.status ?? 200, {
      "content-type": "application/json",
      "retry-after-ms": "1",
    });
    res.end(JSON.stringify(reply.body));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const answerer = createClaudeAnswerer({
    apiKey: KEY,
    model: "test-model",
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  });
  return { answerer, requests };
}

test("sends the sources before the question, with citations on", async (t) => {
  const { answerer, requests } = await setup(t, [{ body: message() }]);
  await answerer.answer("Hur högt?", [
    source(),
    source({ binding: false, heading: null }),
  ]);
  assert.equal(requests[0].url, "/v1/messages");
  assert.equal(requests[0].auth, `Bearer ${KEY}`);
  assert.equal(requests[0].body.model, "test-model");
  assert.deepEqual(requests[0].body.messages[0].content, [
    {
      type: "search_result",
      source: "https://www.av.se/1/#4",
      title: "AFS 2099:1, 2 kap. Buller, 4 §",
      content: [
        { type: "text", text: "Testföreskrifter\nGränsvärden\nHögst 85 dB." },
      ],
      citations: { enabled: true },
    },
    {
      type: "search_result",
      source: "https://www.av.se/1/#4",
      title: "AFS 2099:1, 2 kap. Buller, 4 § (allmänna råd)",
      content: [{ type: "text", text: "Testföreskrifter\nHögst 85 dB." }],
      citations: { enabled: true },
    },
    { type: "text", text: "Hur högt?" },
  ]);
});

test("returns the text with the sources of each part", async (t) => {
  const cite = (index: number) => ({
    type: "search_result_location",
    search_result_index: index,
  });
  const { answerer } = await setup(t, [
    {
      body: message({
        content: [
          { type: "thinking", thinking: "", signature: "x" },
          { type: "text", text: "Svar: " },
          {
            type: "text",
            text: "högst 85 dB",
            citations: [cite(1), cite(0), cite(1)],
          },
        ],
      }),
    },
  ]);
  assert.deepEqual(await answerer.answer("?", [source(), source()]), {
    parts: [
      { text: "Svar: ", sources: [] },
      { text: "högst 85 dB", sources: [1, 0] },
    ],
    status: "complete",
    tokensIn: 10,
    tokensOut: 5,
  });
});

test("tells when the answer was refused or cut off", async (t) => {
  for (const [reason, status] of [
    ["refusal", "refused"],
    ["max_tokens", "cut_off"],
  ]) {
    const { answerer } = await setup(t, [
      { body: message({ stop_reason: reason, content: [] }) },
    ]);
    assert.equal((await answerer.answer("?", [source()])).status, status);
  }
});

test("retries an overloaded API but not a bad key", async (t) => {
  const busy = await setup(t, [
    {
      status: 529,
      body: { type: "error", error: { type: "overloaded_error" } },
    },
    { body: message() },
  ]);
  await busy.answerer.answer("?", [source()]);
  assert.equal(busy.requests.length, 2);

  const denied = await setup(t, [
    {
      status: 401,
      body: { type: "error", error: { type: "authentication_error" } },
    },
  ]);
  await assert.rejects(denied.answerer.answer("?", [source()]), (e: Error) => {
    assert.match(e.message, /401/);
    assert.ok(!e.message.includes(KEY));
    return true;
  });
  assert.equal(denied.requests.length, 1);
});

test("source label leaves out what is missing", () => {
  assert.equal(
    sourceLabel(source({ chapter: null, section: "Bilaga 1" })),
    "AFS 2099:1, Bilaga 1",
  );
});

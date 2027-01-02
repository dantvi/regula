import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import {
  AnswerError,
  createClaudeAnswerer,
  createClaudeRewriter,
  sourceLabel,
  type AnswerSource,
} from "../src";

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

/** The events that the API would stream for a message */
function toEvents(body: any): string {
  const { content, stop_reason, usage, ...rest } = body;
  const events: any[] = [
    {
      type: "message_start",
      message: {
        ...rest,
        content: [],
        stop_reason: null,
        usage: { ...usage, output_tokens: 1 },
      },
    },
  ];
  content.forEach((block: any, index: number) => {
    const delta = (delta: object) =>
      events.push({ type: "content_block_delta", index, delta });
    const { text, citations = [], ...start } = block;
    events.push({
      type: "content_block_start",
      index,
      content_block: block.type === "text" ? { ...start, text: "" } : block,
    });
    for (const citation of citations) {
      delta({ type: "citations_delta", citation });
    }
    if (text) delta({ type: "text_delta", text });
    events.push({ type: "content_block_stop", index });
  });
  events.push(
    { type: "message_delta", delta: { stop_reason }, usage },
    { type: "message_stop" },
  );
  return events
    .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    .join("");
}

/** Starts a stand-in for the API that gives the replies in order. */
async function setup(
  t: TestContext,
  replies: { status?: number; body: unknown; fails?: "breaks" | "hangs" }[],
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
    if (reply.fails === "hangs") return;
    const streamed = !reply.status && requests.at(-1)!.body.stream;
    res.writeHead(reply.status ?? 200, {
      "content-type": streamed ? "text/event-stream" : "application/json",
      "retry-after-ms": "1",
    });
    if (reply.fails === "breaks") {
      const [start] = toEvents(reply.body).split("event: message_delta");
      res.write(start, () => res.destroy());
      return;
    }
    res.end(streamed ? toEvents(reply.body) : JSON.stringify(reply.body));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const options = {
    apiKey: KEY,
    model: "test-model",
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  };
  return {
    answerer: createClaudeAnswerer(options),
    rewriter: createClaudeRewriter(options),
    requests,
  };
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

test("sends earlier turns first and passes on the text as it comes", async (t) => {
  const { answerer, requests } = await setup(t, [
    {
      body: message({
        content: [
          { type: "text", text: "Högst " },
          { type: "text", text: "85 dB." },
        ],
      }),
    },
  ]);
  const texts: string[] = [];
  await answerer.answer("Och för buller?", [source()], {
    history: [{ question: "Asbest?", answer: "0,01." }],
    onText: (text) => texts.push(text),
  });
  assert.deepEqual(texts, ["Högst ", "85 dB."]);
  const { messages } = requests[0].body;
  assert.deepEqual(messages.slice(0, 2), [
    { role: "user", content: "Asbest?" },
    { role: "assistant", content: "0,01." },
  ]);
  assert.equal(messages[2].content.at(-1).text, "Och för buller?");
});

test("rewrites a follow-up, or keeps it if the model gives nothing", async (t) => {
  const history = [
    { question: "Hur ofta besiktigas en kran?", answer: "Årligen." },
  ];
  const { rewriter, requests } = await setup(t, [
    {
      body: message({
        content: [
          {
            type: "text",
            text: '{"question": " Hur ofta besiktigas en mobilkran?"}',
          },
        ],
      }),
    },
    { body: message({ stop_reason: "refusal", content: [] }) },
    ...["Frågan gäller kranar:", '{"question": " "}', "null"].map((text) => ({
      body: message({ content: [{ type: "text", text }] }),
    })),
  ]);
  assert.deepEqual(await rewriter.rewrite("Och mobilkran?", history), {
    question: "Hur ofta besiktigas en mobilkran?",
    succeeded: true,
    tokensIn: 10,
    tokensOut: 5,
  });
  assert.deepEqual(JSON.parse(requests[0].body.messages[0].content), {
    history,
    question: "Och mobilkran?",
  });
  assert.equal(requests[0].body.output_config.format.type, "json_schema");
  for (let i = 1; i < 5; i++) {
    const kept = await rewriter.rewrite("Och mobilkran?", history);
    assert.equal(kept.question, "Och mobilkran?");
    assert.equal(kept.succeeded, false);
  }
  assert.equal(requests.length, 5);
});

test("gives up on a rewrite that never comes", async (t) => {
  const { rewriter } = await setup(t, [{ body: null, fails: "hangs" }]);
  const timeout = AbortSignal.timeout;
  const limits: number[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    limits.push(ms);
    return timeout.call(AbortSignal, 50);
  });
  await assert.rejects(rewriter.rewrite("?", []));
  assert.deepEqual(limits, [30_000]);
});

test("an answer that breaks off tells what it has used", async (t) => {
  const { answerer } = await setup(t, [{ body: message(), fails: "breaks" }]);
  await assert.rejects(answerer.answer("?", [source()]), (error) => {
    assert.ok(error instanceof AnswerError);
    assert.equal(error.tokensIn, 10);
    assert.equal(error.tokensOut, 1);
    return true;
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

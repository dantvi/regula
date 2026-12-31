import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import {
  createOpenAiEmbedder,
  EMBEDDING_DIMENSIONS,
  embeddingText,
} from "../src";

const KEY = "sk-test-key";
const vector = (first: number) => [
  first,
  ...Array(EMBEDDING_DIMENSIONS - 1).fill(0),
];

interface Reply {
  status?: number;
  headers?: Record<string, string>;
  body: unknown;
  /** Closes the connection in the middle of the body */
  cutOff?: boolean;
}

/** Starts a stand-in for the API that gives the replies in order. */
async function setup(t: TestContext, replies: Reply[]) {
  const requests: { url?: string; auth?: string; body: any }[] = [];
  const waits: number[] = [];
  const server = http.createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    requests.push({
      url: req.url,
      auth: req.headers.authorization,
      body: JSON.parse(text),
    });
    const reply = replies[Math.min(requests.length, replies.length) - 1];
    res.writeHead(reply.status ?? 200, reply.headers);
    const json = JSON.stringify(reply.body);
    if (reply.cutOff) {
      res.write(json.slice(0, 20), () => res.destroy());
      return;
    }
    res.end(json);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const embedder = createOpenAiEmbedder({
    apiKey: KEY,
    model: "test-model",
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    sleep: async (ms) => void waits.push(ms),
  });
  return { embedder, requests, waits };
}

const ok: Reply = {
  body: {
    data: [
      { index: 1, embedding: vector(2) },
      { index: 0, embedding: vector(1) },
    ],
    usage: { total_tokens: 7 },
  },
};

test("sends the texts and returns vectors in the order of the texts", async (t) => {
  const { embedder, requests } = await setup(t, [ok]);
  const result = await embedder.embed(["a", "b"], "document");
  assert.deepEqual(
    result.vectors.map((v) => v[0]),
    [1, 2],
  );
  assert.equal(result.tokens, 7);
  assert.deepEqual(requests, [
    {
      url: "/v1/embeddings",
      auth: `Bearer ${KEY}`,
      body: {
        model: "test-model",
        input: ["a", "b"],
        dimensions: EMBEDDING_DIMENSIONS,
      },
    },
  ]);
});

test("waits as asked on rate limits and backs off on server errors", async (t) => {
  const { embedder, requests, waits } = await setup(t, [
    {
      status: 429,
      headers: { "retry-after": "3" },
      body: { error: { code: "rate_limit_exceeded" } },
    },
    { status: 503, body: {} },
    ok,
  ]);
  await embedder.embed(["a", "b"], "document");
  assert.equal(requests.length, 3);
  assert.equal(waits[0], 3000);
  assert.ok(waits[1] >= 2000 && waits[1] <= 4000);
});

test("does not retry billing errors or a bad key", async (t) => {
  for (const [status, code] of [
    [429, "insufficient_quota"],
    [429, "credit_balance_exhausted"],
    [401, "invalid_api_key"],
  ] as const) {
    const { embedder, requests } = await setup(t, [
      { status, body: { error: { code, message: `Bad key ${KEY}` } } },
    ]);
    await assert.rejects(embedder.embed(["a"], "query"), (error: Error) => {
      assert.match(error.message, new RegExp(`${status} ${code}`));
      assert.ok(!error.message.includes(KEY));
      return true;
    });
    assert.equal(requests.length, 1);
  }
});

test("gives up after five attempts", async (t) => {
  const { embedder, requests } = await setup(t, [{ status: 500, body: {} }]);
  await assert.rejects(embedder.embed(["a"], "query"), /failed: 500/);
  assert.equal(requests.length, 5);
});

test("rejects replies with missing or wrongly sized vectors", async (t) => {
  for (const data of [
    [{ index: 0, embedding: vector(1) }],
    [
      { index: 0, embedding: vector(1) },
      { index: 1, embedding: [1, 2] },
    ],
  ]) {
    const { embedder } = await setup(t, [
      { body: { data, usage: { total_tokens: 1 } } },
    ]);
    await assert.rejects(embedder.embed(["a", "b"], "document"), /text 1/);
  }
});

test("embedding text includes the headings that exist", () => {
  assert.equal(
    embeddingText({
      title: "Titel",
      chapter: "2 kap. Buller",
      heading: null,
      section: "6 §",
      content: "Text.",
    }),
    "Titel\n2 kap. Buller\n6 §\nText.",
  );
});

test("tries again when the connection breaks in the middle of a reply", async (t) => {
  const { embedder, requests } = await setup(t, [{ ...ok, cutOff: true }, ok]);
  assert.equal((await embedder.embed(["a", "b"], "document")).tokens, 7);
  assert.equal(requests.length, 2);
});

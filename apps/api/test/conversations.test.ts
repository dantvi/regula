import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import {
  AnswerError,
  EMBEDDING_DIMENSIONS,
  type Answer,
  type Turn,
} from "@regula/rag";
import type { ChatServices } from "../src/chat/ask";
import { startApi, type TestApi } from "./helpers";

const TOKEN_LIMIT = 100;
const answer = (changes: Partial<Answer> = {}): Answer => ({
  parts: [
    { text: "Högst ", sources: [] },
    { text: "85 dB", sources: [1] },
  ],
  status: "complete",
  tokensIn: 30,
  tokensOut: 10,
  ...changes,
});

/** What the stand-ins for the models were asked, and what they reply */
let searched: string[];
let asked: { question: string; history: Turn[] }[];
let reply: () => Promise<Answer>;

const services: ChatServices = {
  embedder: {
    model: "fake",
    async embed(texts, purpose) {
      if (purpose === "query") searched.push(...texts);
      const vectors = texts.map((_, i) =>
        Array.from({ length: EMBEDDING_DIMENSIONS }, (_, d) =>
          d === 0 ? 1 : d === 1 ? i : 0,
        ),
      );
      return { vectors, tokens: 1 };
    },
  },
  answerer: {
    model: "fake",
    async answer(question, _sources, { history = [], onText } = {}) {
      asked.push({ question, history });
      const result = await reply();
      result.parts.forEach((part) => onText?.(part.text));
      return result;
    },
  },
  rewriter: {
    async rewrite(question) {
      return {
        question: `hel: ${question}`,
        succeeded: true,
        tokensIn: 4,
        tokensOut: 1,
      };
    },
  },
};

let api: TestApi;
before(async () => {
  api = await startApi(
    { DEMO_REQUEST_LIMIT: "50", DEMO_TOKEN_LIMIT: `${TOKEN_LIMIT}` },
    services,
  );
  const { storeRegulation } = await import("../src/ingest/store");
  const { embedChunks } = await import("../src/ingest/embed");
  await storeRegulation({
    identifier: "AFS 2099:1",
    title: "Testföreskrifter",
    url: "https://www.av.se/1/",
    amendedThrough: null,
    effectiveFrom: "2025-01-01",
    repealedFrom: null,
    sections: ["Ett", "Två"].map((content, i) => ({
      kind: "provision",
      chapter: null,
      heading: null,
      section: `${i + 1} §`,
      url: `https://www.av.se/1/#${i + 1}`,
      content,
    })),
  });
  await embedChunks(services.embedder);
});
after(() => api?.stop());
beforeEach(() => {
  searched = [];
  asked = [];
  reply = async () => answer();
});

/** Asks a question and reads the events, or the error if there are none. */
async function ask(
  cookie: string,
  question: unknown,
  id?: string,
  signal?: AbortSignal,
) {
  const path = id ? `/conversations/${id}/messages` : "/conversations";
  const res = await fetch(api.base + path, {
    method: "POST",
    headers: { Cookie: cookie },
    body: JSON.stringify({ question }),
    signal,
  });
  const text = await res.text();
  if (res.status !== 200) {
    return { status: res.status, error: JSON.parse(text).error, events: [] };
  }
  assert.equal(res.headers.get("content-type"), "text/event-stream");
  const events = text
    .trim()
    .split("\n\n")
    .map((event) => {
      const [, name, data] = /^event: (.*)\ndata: (.*)$/.exec(event)!;
      return { name, data: JSON.parse(data) };
    });
  return { status: res.status, events, last: events.at(-1)!.data };
}

const usage = async (cookie: string) =>
  (await api.request("GET", "/usage/me", { cookie })).body;

async function waitFor(check: () => Promise<boolean> | boolean) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  assert.fail("Timed out");
}

test("a question is answered in pieces and saved with its sources", async () => {
  const cookie = await api.register("ask@example.com");
  const { events, last } = await ask(cookie, "  Hur högt?  ");
  assert.deepEqual(
    events.map((e) => e.name),
    ["text", "text", "done"],
  );
  assert.deepEqual(events[1].data, { text: "85 dB" });
  assert.equal(last.conversation.title, "Hur högt?");
  assert.equal(last.message.content, "Högst 85 dB");
  // Only the cited source is kept, so its number changes
  assert.deepEqual(last.message.parts[1].sources, [0]);
  assert.deepEqual(last.message.sources, [
    {
      label: "AFS 2099:1, 2 §",
      title: "Testföreskrifter",
      url: "https://www.av.se/1/#2",
      binding: true,
      content: "Två",
    },
  ]);

  const path = `/conversations/${last.conversation.id}`;
  const { body } = await api.request("GET", path, { cookie });
  assert.deepEqual(
    body.messages.map((m: any) => [m.role, m.content]),
    [
      ["user", "Hur högt?"],
      ["assistant", "Högst 85 dB"],
    ],
  );
  assert.deepEqual(body.messages[1], last.message);
  assert.equal((await usage(cookie)).tokens_used, 40);
});

test("a follow-up is rewritten for the search and gets the history", async () => {
  const cookie = await api.register("follow@example.com");
  const { last } = await ask(cookie, "Hur högt?");
  const { id } = last.conversation;
  const next = await ask(cookie, "Och natten?", id);
  assert.equal(next.last.conversation.id, id);
  assert.deepEqual(searched, ["Hur högt?", "hel: Och natten?"]);
  assert.deepEqual(asked[1], {
    question: "Och natten?",
    history: [{ question: "Hur högt?", answer: "Högst 85 dB" }],
  });
  const { body } = await api.request("GET", `/conversations/${id}`, { cookie });
  assert.equal(body.messages.length, 4);
  assert.equal(body.messages[2].content, "Och natten?");
  assert.equal((await usage(cookie)).tokens_used, 85);
});

test("conversations are listed with the latest first and can be deleted", async () => {
  const cookie = await api.register("list@example.com");
  const first = (await ask(cookie, "Ett?")).last.conversation.id;
  const second = (await ask(cookie, "Två?")).last.conversation.id;
  const list = async () =>
    (
      await api.request("GET", "/conversations", { cookie })
    ).body.conversations.map((c: any) => c.id);
  assert.deepEqual(await list(), [second, first]);
  await ask(cookie, "Mer?", first);
  assert.deepEqual(await list(), [first, second]);

  const path = `/conversations/${first}`;
  assert.equal((await api.request("DELETE", path, { cookie })).status, 200);
  assert.deepEqual(await list(), [second]);
  assert.equal((await api.request("GET", path, { cookie })).status, 404);
  const { rows } = await api.query(
    "SELECT 1 FROM messages WHERE conversation_id = $1",
    [first],
  );
  assert.equal(rows.length, 0);
});

test("other users' conversations cannot be found", async () => {
  const owner = await api.register("owner@example.com");
  const other = await api.register("other@example.com");
  const { id } = (await ask(owner, "Hur högt?")).last.conversation;
  const path = `/conversations/${id}`;
  for (const method of ["GET", "DELETE"]) {
    const res = await api.request(method, path, { cookie: other });
    assert.equal(res.status, 404);
  }
  assert.equal((await ask(other, "Och?", id)).status, 404);
  const list = await api.request("GET", "/conversations", { cookie: other });
  assert.deepEqual(list.body.conversations, []);
  assert.equal((await usage(other)).requests_used, 0);
  assert.equal((await api.request("GET", path, { cookie: owner })).status, 200);

  for (const [method, route] of [
    ["GET", "/conversations"],
    ["POST", "/conversations"],
    ["GET", path],
    ["DELETE", path],
    ["POST", `${path}/messages`],
  ]) {
    assert.equal((await api.request(method, route)).status, 401);
  }
  const unknown = await api.request("GET", "/conversations/1", {
    cookie: owner,
  });
  assert.equal(unknown.status, 404);
});

test("bad questions are rejected without using the quota", async () => {
  const cookie = await api.register("bad@example.com");
  for (const question of [undefined, 1, "", "   ", "a\0b", "a".repeat(2001)]) {
    assert.equal((await ask(cookie, question)).status, 400);
  }
  assert.equal((await usage(cookie)).requests_used, 0);
  assert.equal(asked.length, 0);
});

test("an answer can pass the token limit, but the next question is stopped", async () => {
  const cookie = await api.register("limit@example.com");
  reply = async () => answer({ tokensIn: TOKEN_LIMIT, tokensOut: 20 });
  assert.equal((await ask(cookie, "Ett?")).events.at(-1)!.name, "done");
  assert.equal((await usage(cookie)).tokens_used, 120);

  const { status, error } = await ask(cookie, "Två?");
  assert.equal(status, 429);
  assert.equal(error.code, "quota.exceeded");
  assert.equal(error.params.resource, "tokens");
  assert.equal(asked.length, 1);
  assert.equal((await usage(cookie)).requests_used, 1);
  // Other requests do not need tokens
  const settings = await api.request("PATCH", "/settings", {
    cookie,
    body: { preferred_language: "en" },
  });
  assert.equal(settings.status, 200);
});

test("an answer that is refused or fails is not saved", async () => {
  const cookie = await api.register("fail@example.com");
  reply = async () => answer({ status: "refused", parts: [] });
  const refused = await ask(cookie, "Hur högt?");
  assert.equal(refused.last.error.code, "answer.refused");
  reply = async () => {
    throw new Error("secret detail");
  };
  const failed = await ask(cookie, "Hur högt?");
  assert.deepEqual(failed.events, [
    { name: "error", data: { error: { code: "system.internal" } } },
  ]);
  assert.equal((await usage(cookie)).tokens_used, 40);
  // What it used before it broke off is counted
  reply = async () => {
    throw new AnswerError(20, 1, new Error("broken"));
  };
  assert.equal((await ask(cookie, "Hur?")).last.error.code, "system.internal");
  assert.equal((await usage(cookie)).tokens_used, 61);
  reply = async () =>
    answer({ parts: [{ text: " ", sources: [] }], tokensIn: 0 });
  assert.equal((await ask(cookie, "Hur?")).last.error.code, "system.internal");
  const { body } = await api.request("GET", "/conversations", { cookie });
  assert.deepEqual(body.conversations, []);
  // Neither blocks the next question
  reply = async () => answer();
  assert.equal((await ask(cookie, "Hur högt?")).events.at(-1)!.name, "done");
});

test("one question at a time, and it is saved if the client leaves", async () => {
  const cookie = await api.register("leave@example.com");
  let finish = () => {};
  reply = () => new Promise((resolve) => (finish = () => resolve(answer())));
  const client = new AbortController();
  const left = assert.rejects(ask(cookie, "Ett?", undefined, client.signal));
  await waitFor(() => asked.length === 1);
  const second = await ask(cookie, "Två?");
  assert.equal(second.status, 409);
  assert.equal(second.error.code, "answer.in_progress");

  client.abort();
  await left;
  await new Promise((done) => setTimeout(done, 50)); // The server notices
  finish();
  await waitFor(async () => {
    const { body } = await api.request("GET", "/conversations", { cookie });
    return body.conversations.length === 1;
  });
  reply = async () => answer();
  assert.equal((await ask(cookie, "Två?")).status, 200);
});

import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import type { Regulation } from "@regula/ingestion";
import { EMBEDDING_DIMENSIONS, type Embedder } from "@regula/rag";
import { startApi, type TestApi } from "./helpers";

let api: TestApi;
before(async () => {
  api = await startApi();
});
after(() => api?.stop());
beforeEach(async () => {
  await api.query("DELETE FROM documents");
});

const WORDS = ["buller", "asbest", "stege"];

/** Gives each word in WORDS its own direction, so results are predictable. */
function fakeEmbedder(model = "fake") {
  const calls: { texts: string[]; purpose: string }[] = [];
  const embedder: Embedder = {
    model,
    async embed(texts, purpose) {
      calls.push({ texts, purpose });
      const vectors = texts.map((text) => {
        const vector = Array(EMBEDDING_DIMENSIONS).fill(0);
        vector[WORDS.length] = 0.1; // A zero vector has no direction
        WORDS.forEach((word, i) => {
          if (text.toLowerCase().includes(word)) vector[i] = 1;
        });
        return vector;
      });
      return { vectors, tokens: texts.length };
    },
  };
  return { embedder, calls };
}

async function store(
  number: number,
  contents: string[],
  dates: Partial<Regulation> = {},
) {
  const { storeRegulation } = await import("../src/ingest/store");
  await storeRegulation({
    identifier: `AFS 2099:${number}`,
    title: "Testföreskrifter",
    url: `https://www.av.se/${number}/`,
    amendedThrough: null,
    effectiveFrom: "2025-01-01",
    repealedFrom: null,
    ...dates,
    sections: contents.map((content, i) => ({
      kind: "provision",
      chapter: "1 kap. Test",
      heading: null,
      section: `${i + 1} §`,
      url: `https://www.av.se/${number}/#${i + 1}`,
      content,
    })),
  });
}

test("embeds only chunks without a vector from the current model", async () => {
  const { embedChunks } = await import("../src/ingest/embed");
  await store(1, ["Buller", "Asbest"]);
  const first = fakeEmbedder();
  assert.deepEqual(await embedChunks(first.embedder), {
    embedded: 2,
    tokens: 2,
  });
  assert.deepEqual(first.calls, [
    {
      texts: [
        "Testföreskrifter\n1 kap. Test\n1 §\nBuller",
        "Testföreskrifter\n1 kap. Test\n2 §\nAsbest",
      ],
      purpose: "document",
    },
  ]);

  const again = fakeEmbedder();
  assert.equal((await embedChunks(again.embedder)).embedded, 0);
  assert.equal(again.calls.length, 0);

  await store(2, ["Stege"]);
  assert.equal((await embedChunks(fakeEmbedder().embedder)).embedded, 1);
  assert.equal((await embedChunks(fakeEmbedder("other").embedder)).embedded, 3);
});

test("an interrupted run keeps finished batches and continues", async () => {
  const { embedChunks } = await import("../src/ingest/embed");
  await store(
    1,
    Array.from({ length: 100 }, (_, i) => `Text ${i}`),
  );
  const { embedder } = fakeEmbedder();
  let calls = 0;
  const failing: Embedder = {
    model: embedder.model,
    embed: (texts, purpose) => {
      if (++calls === 2) throw new Error("quota");
      return embedder.embed(texts, purpose);
    },
  };
  await assert.rejects(embedChunks(failing), /quota/);
  const { rows } = await api.query(
    "SELECT count(embedding)::int AS n FROM chunks",
  );
  assert.equal(rows[0].n, 64);
  assert.equal((await embedChunks(embedder)).embedded, 36);
});

test("search returns the closest sections first", async () => {
  const { embedChunks } = await import("../src/ingest/embed");
  const { searchChunks } = await import("../src/search/search");
  await store(1, ["Asbest", "Buller och asbest", "Buller"]);
  const { embedder, calls } = fakeEmbedder();
  await embedChunks(embedder);

  const { results, notSearched } = await searchChunks(
    embedder,
    "Hur högt buller?",
    { limit: 2 },
  );
  assert.equal(notSearched, 0);
  assert.equal(calls.at(-1)!.purpose, "query");
  assert.deepEqual(
    results.map((r) => r.content),
    ["Buller", "Buller och asbest"],
  );
  assert.ok(results[0].similarity > 0.99);
  assert.equal(results[0].identifier, "AFS 2099:1");
  assert.equal(results[0].section, "3 §");
  assert.equal(results[0].url, "https://www.av.se/1/#3");

  // Vectors from another model are never compared
  const other = fakeEmbedder("other").embedder;
  assert.deepEqual(await searchChunks(other, "buller"), {
    results: [],
    notSearched: 3,
  });
});

test("search only finds regulations that apply on the date", async () => {
  const { embedChunks } = await import("../src/ingest/embed");
  const { searchChunks } = await import("../src/search/search");
  await store(1, ["Stege"], { repealedFrom: "2027-01-20" });
  await store(2, ["Stege"], { effectiveFrom: "2027-01-20" });
  const { embedder } = fakeEmbedder();
  await embedChunks(embedder);
  const on = async (date: string) =>
    (await searchChunks(embedder, "stege", { date })).results.map(
      (r) => r.identifier,
    );
  assert.deepEqual(await on("2027-01-19"), ["AFS 2099:1"]);
  assert.deepEqual(await on("2027-01-20"), ["AFS 2099:2"]);
});

test("search tells how many chunks that apply it could not search", async () => {
  const { embedChunks } = await import("../src/ingest/embed");
  const { searchChunks } = await import("../src/search/search");
  const { embedder } = fakeEmbedder();
  await store(1, ["Buller"]);
  await embedChunks(embedder);
  await store(2, ["Buller", "Asbest"]);
  await store(3, ["Buller"], { effectiveFrom: "2099-01-01" });

  const found = await searchChunks(embedder, "buller", { date: "2027-01-01" });
  assert.equal(found.results.length, 1);
  assert.equal(found.notSearched, 2);
});

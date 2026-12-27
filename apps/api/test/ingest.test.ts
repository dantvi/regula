import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Regulation } from "@regula/ingestion";
import { startApi, type TestApi } from "./helpers";

let api: TestApi;
before(async () => {
  api = await startApi();
});
after(() => api?.stop());

const regulation = (contents: string[]): Regulation => ({
  identifier: "AFS 2099:1",
  title: "Testföreskrifter",
  url: "https://www.av.se/afs-20991/",
  amendedThrough: "AFS 2100:2",
  effectiveFrom: "2025-01-01",
  repealedFrom: "2101-01-20",
  sections: contents.map((content, i) => ({
    kind: "provision",
    chapter: "1 kap. Test",
    heading: "Syfte",
    section: `${i + 1} §`,
    url: `https://www.av.se/afs-20991/#${i + 1}`,
    content,
  })),
});

test("stores a regulation, skips it when unchanged and replaces its text", async () => {
  const { storeRegulation } = await import("../src/ingest/store");
  const chunks = async () =>
    (
      await api.query(
        "SELECT id, position, section, content FROM chunks ORDER BY position",
      )
    ).rows;

  assert.equal(await storeRegulation(regulation(["A", "B"])), "created");
  const { rows: documents } = await api.query(
    `SELECT identifier, version, effective_from::text, repealed_from::text
     FROM documents`,
  );
  assert.deepEqual(documents, [
    {
      identifier: "AFS 2099:1",
      version: "AFS 2100:2",
      effective_from: "2025-01-01",
      repealed_from: "2101-01-20",
    },
  ]);
  const first = await chunks();
  assert.deepEqual(
    first.map((c) => [c.position, c.section, c.content]),
    [
      [0, "1 §", "A"],
      [1, "2 §", "B"],
    ],
  );

  assert.equal(await storeRegulation(regulation(["A", "B"])), "unchanged");
  assert.deepEqual(await chunks(), first);

  assert.equal(await storeRegulation(regulation(["A2"])), "updated");
  assert.deepEqual(
    (await chunks()).map((c) => c.content),
    ["A2"],
  );
  const { rows } = await api.query("SELECT count(*)::int AS n FROM documents");
  assert.equal(rows[0].n, 1);
});

test("a failed update keeps the stored text", async () => {
  const { storeRegulation } = await import("../src/ingest/store");
  await storeRegulation(regulation(["Kvar"]));
  const broken = regulation(["Ny"]);
  broken.sections[0].content = null as unknown as string;
  await assert.rejects(storeRegulation(broken));
  const { rows } = await api.query("SELECT content FROM chunks");
  assert.deepEqual(rows, [{ content: "Kvar" }]);
});

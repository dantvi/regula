import assert from "node:assert/strict";
import { test } from "node:test";
import { findLinked } from "../src/search/linked";
import type { SearchResult } from "../src/search/search";

const result = (
  section: string,
  content = "",
  identifier = "AFS 2099:1",
): SearchResult => ({
  identifier,
  title: "Testföreskrifter",
  kind: "provision",
  chapter: null,
  heading: null,
  section,
  url: "https://www.av.se/1/",
  content,
  similarity: 0.5,
});
const other = result("1 §");
const fee = result(
  "4 §",
  "En anordning i bilaga 12. Avgiften är 40 000 kronor.",
);
const cranes = result("Bilaga 12", "Kran");
const lifts = result("Bilaga 12", "Hiss");

test("adds the rule, the appendix or both", () => {
  assert.deepEqual(findLinked([cranes, other, fee], 1), [fee]);
  assert.deepEqual(findLinked([fee, other, cranes, lifts], 1), [cranes]);
  assert.deepEqual(findLinked([other, lifts, fee], 1), [fee, lifts]);
  assert.deepEqual(findLinked([fee, cranes, lifts], 2), []);
});

test("only follows references within the regulation", () => {
  const elsewhere = result("Bilaga 12", "Kran", "AFS 2099:2");
  assert.deepEqual(findLinked([elsewhere, fee], 1), []);
  const sign = result("5 §", "Skylt enligt bilaga 12 till (AFS 2099:2).");
  assert.deepEqual(findLinked([cranes, sign], 1), []);
  assert.deepEqual(findLinked([result("Bilaga 1"), fee], 1), []);
});

test("adds at most three links, the closest first", () => {
  const rules = ["4 §", "5 §", "6 §", "7 §"].map((s) =>
    result(s, "Se bilaga 12."),
  );
  assert.deepEqual(findLinked([cranes, ...rules], 1), rules.slice(0, 3));
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { createLogger } from "../src";

function capture(level?: string) {
  const lines: Record<string, any>[] = [];
  const logger = createLogger({
    level,
    write: (line) => lines.push(JSON.parse(line)),
  });
  return { logger, lines };
}

test("writes one JSON object with time, level, message and metadata", () => {
  const { logger, lines } = capture();
  logger.info("hello", { user_id: "u1" });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].level, "info");
  assert.equal(lines[0].message, "hello");
  assert.equal(lines[0].user_id, "u1");
  assert.ok(!Number.isNaN(Date.parse(lines[0].time)));
});

test("drops messages below the configured level", () => {
  const { logger, lines } = capture("warn");
  logger.debug("a");
  logger.info("b");
  logger.warn("c");
  logger.error("d");
  assert.deepEqual(
    lines.map((l) => l.message),
    ["c", "d"],
  );
});

test("silent drops everything and unknown levels mean info", () => {
  const silent = capture("silent");
  silent.logger.error("a");
  assert.equal(silent.lines.length, 0);

  const unknown = capture("verbose");
  unknown.logger.debug("a");
  unknown.logger.info("b");
  assert.equal(unknown.lines.length, 1);
});

test("redacts sensitive keys at any depth but keeps token counts", () => {
  const { logger, lines } = capture();
  logger.info("x", {
    password: "p",
    headers: { Cookie: "c", authorization: "a" },
    sessionToken: "s",
    tokens_used: 5,
  });
  assert.equal(lines[0].password, "[redacted]");
  assert.equal(lines[0].headers.Cookie, "[redacted]");
  assert.equal(lines[0].headers.authorization, "[redacted]");
  assert.equal(lines[0].sessionToken, "[redacted]");
  assert.equal(lines[0].tokens_used, 5);
});

test("serializes errors without database row details", () => {
  const { logger, lines } = capture();
  const error = Object.assign(new Error("duplicate key"), {
    code: "23505",
    detail: "Key (email)=(a@example.com) already exists.",
  });
  logger.error("failed", { error });
  assert.equal(lines[0].error.message, "duplicate key");
  assert.equal(lines[0].error.code, "23505");
  assert.ok(lines[0].error.stack);
  assert.ok(!JSON.stringify(lines[0]).includes("a@example.com"));
});

test("does not throw on circular metadata", () => {
  const { logger, lines } = capture();
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  logger.info("x", circular);
  assert.equal(lines[0].meta, "[unserializable]");
});

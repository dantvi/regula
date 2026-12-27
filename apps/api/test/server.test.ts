import assert from "node:assert/strict";
import { after, before, test, type TestContext } from "node:test";
import { startApi, type TestApi } from "./helpers";

let api: TestApi;
before(async () => {
  api = await startApi({ LOG_LEVEL: "info" });
});
after(() => api?.stop());

/** Collects log lines instead of printing them, for the duration of a test. */
function captureLogs(t: TestContext) {
  const lines: Record<string, any>[] = [];
  for (const stream of [process.stdout, process.stderr]) {
    const original = stream.write.bind(stream) as typeof stream.write;
    t.mock.method(stream, "write", (chunk: any, ...rest: any[]) => {
      const text = String(chunk);
      if (text.startsWith("{")) {
        lines.push(JSON.parse(text));
        return true;
      }
      return (original as any)(chunk, ...rest);
    });
  }
  return {
    async find(message: string, requestId: string) {
      for (let i = 0; i < 100; i++) {
        const line = lines.find(
          (l) => l.message === message && l.request_id === requestId,
        );
        if (line) return line;
        await new Promise((r) => setTimeout(r, 10));
      }
      assert.fail(`No "${message}" log line for ${requestId}`);
    },
  };
}

test("health reports the database", async () => {
  const res = await api.request("GET", "/health");
  assert.deepEqual(res.body, { ok: true, db: "up" });
});

test("requests are logged without the query string", async (t) => {
  const logs = captureLogs(t);
  const res = await api.request("GET", "/nope?email=a@example.com");
  assert.equal(res.status, 404);
  const line = await logs.find("request", res.headers.get("x-request-id")!);
  assert.equal(line.level, "info");
  assert.equal(line.method, "GET");
  assert.equal(line.path, "/nope");
  assert.equal(line.status, 404);
  assert.equal(typeof line.duration_ms, "number");
});

test("a failing route gives 500, is logged and keeps the API up", async (t) => {
  const cookie = await api.register("broken@example.com");
  const logs = captureLogs(t);
  await api.query("ALTER TABLE sessions RENAME TO sessions_gone");
  try {
    const res = await api.request("GET", "/auth/me", { cookie });
    assert.equal(res.status, 500);
    assert.deepEqual(res.body, { error: { code: "system.internal" } });

    const id = res.headers.get("x-request-id")!;
    const failure = await logs.find("Unhandled request error", id);
    assert.match(failure.error.message, /sessions/);
    assert.equal((await logs.find("request", id)).level, "error");
  } finally {
    await api.query("ALTER TABLE sessions_gone RENAME TO sessions");
  }
  assert.equal((await api.request("GET", "/auth/me", { cookie })).status, 200);
});

test("the API survives losing its database connections", async () => {
  await api.request("GET", "/health"); // Leaves an idle connection in the pool
  await api.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
     WHERE datname = current_database() AND pid <> pg_backend_pid()`,
  );
  await new Promise((r) => setTimeout(r, 200));
  const res = await api.request("GET", "/health");
  assert.deepEqual(res.body, { ok: true, db: "up" });
});

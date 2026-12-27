import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { startApi, type TestApi } from "./helpers";

let api: TestApi;
before(async () => {
  api = await startApi({
    DEMO_REQUEST_LIMIT: "2",
    DEMO_TOKEN_LIMIT: "100",
    QUOTA_PERIOD_DAYS: "30",
  });
});
after(() => api?.stop());

const patchLanguage = (cookie: string) =>
  api.request("PATCH", "/settings", {
    cookie,
    body: { preferred_language: "en" },
  });
const addTokens = (cookie: string, inputTokens: number, outputTokens: number) =>
  api.request("POST", "/usage/_debug/add-tokens", {
    cookie,
    body: { inputTokens, outputTokens },
  });

test("a new user has the full quota and checking it is free", async () => {
  const cookie = await api.register("fresh@example.com");
  await api.request("GET", "/usage/me", { cookie });
  const { status, body } = await api.request("GET", "/usage/me", { cookie });
  assert.equal(status, 200);
  assert.equal(body.request_limit, 2);
  assert.equal(body.requests_used, 0);
  assert.equal(body.remaining_requests, 2);
  assert.equal(body.remaining_tokens, 100);
  const days =
    (Date.parse(body.period_end) - Date.parse(body.period_start)) / 86_400_000;
  assert.ok(Math.abs(days - 30) < 0.1); // Allows for daylight saving time
});

test("requests over the limit get 429 and change nothing", async () => {
  const cookie = await api.register("limit@example.com");
  assert.equal((await patchLanguage(cookie)).status, 200);
  assert.equal((await patchLanguage(cookie)).status, 200);

  const blocked = await api.request("PATCH", "/settings", {
    cookie,
    body: { preferred_language: "sv" },
  });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error.code, "quota.exceeded");
  assert.equal(blocked.body.error.params.limit, 2);
  assert.equal(blocked.body.error.params.used, 2);

  const me = await api.request("GET", "/auth/me", { cookie });
  assert.equal(me.body.user.preferred_language, "en");
});

test("quota is counted per user", async () => {
  const first = await api.register("first@example.com");
  const second = await api.register("second@example.com");
  await patchLanguage(first);
  await patchLanguage(first);
  assert.equal((await patchLanguage(first)).status, 429);
  assert.equal((await patchLanguage(second)).status, 200);
});

test("parallel requests in a period cannot exceed the limit", async () => {
  const cookie = await api.register("parallel@example.com");
  await api.request("GET", "/usage/me", { cookie }); // Creates the period
  const results = await Promise.all(
    Array.from({ length: 8 }, () => patchLanguage(cookie)),
  );
  assert.equal(results.filter((r) => r.status === 200).length, 2);
  assert.equal(results.filter((r) => r.status === 429).length, 6);
});

test("parallel first requests share one period", async () => {
  for (let round = 0; round < 5; round++) {
    const email = `first-parallel-${round}@example.com`;
    const cookie = await api.register(email);
    const [patches, tokens] = await Promise.all([
      Promise.all(Array.from({ length: 6 }, () => patchLanguage(cookie))),
      Promise.all(Array.from({ length: 3 }, () => addTokens(cookie, 50, 0))),
      api.request("GET", "/usage/me", { cookie }),
    ]);
    assert.equal(patches.filter((r) => r.status === 200).length, 2);
    assert.equal(tokens.filter((r) => r.status === 200).length, 2);
    const { rows } = await api.query(
      `SELECT requests_used, tokens_used FROM usage_periods
       WHERE user_id = (SELECT id FROM users WHERE email = $1)`,
      [email],
    );
    assert.deepEqual(rows, [{ requests_used: 2, tokens_used: 100 }]);
  }
});

test("an ended period is replaced by a new one", async () => {
  const cookie = await api.register("renew@example.com");
  await patchLanguage(cookie);
  await patchLanguage(cookie);
  await api.query(
    `UPDATE usage_periods SET period_start = now() - interval '31 days',
       period_end = now() - interval '1 day'
     WHERE user_id = (SELECT id FROM users WHERE email = $1)`,
    ["renew@example.com"],
  );
  assert.equal((await patchLanguage(cookie)).status, 200);
  const { body } = await api.request("GET", "/usage/me", { cookie });
  assert.equal(body.requests_used, 1);
});

test("tokens can be used up to the limit but not past it", async () => {
  const cookie = await api.register("tokens@example.com");
  assert.equal((await addTokens(cookie, 60, 30)).body.remaining_tokens, 10);

  const over = await addTokens(cookie, 11, 0);
  assert.equal(over.status, 429);
  assert.equal(over.body.error.params.resource, "tokens");
  assert.equal(over.body.error.params.used, 90);

  assert.equal((await addTokens(cookie, 5, 5)).body.remaining_tokens, 0);
  assert.equal((await addTokens(cookie, -1, 5)).status, 400);
});

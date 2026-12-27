import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { PASSWORD, startApi, type TestApi } from "./helpers";

let api: TestApi;
before(async () => {
  api = await startApi();
});
after(() => api?.stop());

test("register creates a user and a session", async () => {
  const res = await api.request("POST", "/auth/register", {
    body: { email: "  New@Example.com ", password: PASSWORD },
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.user.email, "new@example.com");
  assert.equal(res.body.user.preferred_language, "sv");
  assert.match(res.setCookie!, /HttpOnly/);
  assert.match(res.setCookie!, /SameSite=Lax/);

  const me = await api.request("GET", "/auth/me", { cookie: res.cookie });
  assert.equal(me.status, 200);
  assert.deepEqual(me.body, res.body);
});

test("passwords are stored hashed", async () => {
  await api.register("hash@example.com");
  const { rows } = await api.query(
    "SELECT password_hash FROM users WHERE email = $1",
    ["hash@example.com"],
  );
  assert.match(rows[0].password_hash, /^\$2[aby]\$/);
});

test("register rejects invalid input", async () => {
  const bodies = [
    {},
    { email: "a@example.com" },
    { email: "not-an-email", password: PASSWORD },
    { email: "a@example.com", password: "123456789" },
    "{not json",
  ];
  for (const body of bodies) {
    const res = await api.request("POST", "/auth/register", { body });
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, "validation.invalid_request");
  }
});

test("register accepts a password of exactly 10 characters", async () => {
  const res = await api.request("POST", "/auth/register", {
    body: { email: "ten@example.com", password: "1234567890" },
  });
  assert.equal(res.status, 201);
});

test("register rejects an email that is taken, ignoring case", async () => {
  await api.register("taken@example.com");
  const res = await api.request("POST", "/auth/register", {
    body: { email: "TAKEN@example.com", password: PASSWORD },
  });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, "auth.email_taken");
});

test("parallel registrations of one email create one account", async () => {
  const results = await Promise.all(
    Array.from({ length: 4 }, () =>
      api.request("POST", "/auth/register", {
        body: { email: "race@example.com", password: PASSWORD },
      }),
    ),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409, 409]);
  for (const res of results.filter((r) => r.status === 409)) {
    assert.equal(res.body.error.code, "auth.email_taken");
    assert.equal(res.setCookie, null);
  }
});

test("login works with the right password only", async () => {
  await api.register("login@example.com");
  const ok = await api.request("POST", "/auth/login", {
    body: { email: "login@example.com", password: PASSWORD },
  });
  assert.equal(ok.status, 200);
  assert.ok(ok.cookie);

  const wrong = await api.request("POST", "/auth/login", {
    body: { email: "login@example.com", password: "wrong-password" },
  });
  const unknown = await api.request("POST", "/auth/login", {
    body: { email: "nobody@example.com", password: PASSWORD },
  });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.setCookie, null);
  // The same answer, so it does not reveal which emails have accounts
  assert.equal(unknown.status, 401);
  assert.deepEqual(unknown.body, wrong.body);
});

test("logout ends the session on the server", async () => {
  const cookie = await api.register("logout@example.com");
  const res = await api.request("POST", "/auth/logout", { cookie });
  assert.equal(res.status, 200);
  assert.match(res.setCookie!, /Max-Age=0/);

  const me = await api.request("GET", "/auth/me", { cookie });
  assert.equal(me.status, 401);
});

test("missing, unknown and malformed session cookies give 401", async () => {
  for (const cookie of [
    undefined,
    "regula_session=unknown",
    "regula_session=%",
  ]) {
    const res = await api.request("GET", "/auth/me", { cookie });
    assert.equal(res.status, 401, cookie);
    assert.equal(res.body.error.code, "auth.unauthorized");
  }
});

test("expired sessions are rejected", async () => {
  const cookie = await api.register("expired@example.com");
  await api.query(
    `UPDATE sessions SET expires_at = now() - interval '1 minute'
     WHERE user_id = (SELECT id FROM users WHERE email = $1)`,
    ["expired@example.com"],
  );
  const res = await api.request("GET", "/auth/me", { cookie });
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, "auth.session_expired");
});

test("disabled users are locked out", async () => {
  const cookie = await api.register("disabled@example.com");
  await api.query("UPDATE users SET status = 'disabled' WHERE email = $1", [
    "disabled@example.com",
  ]);
  const me = await api.request("GET", "/auth/me", { cookie });
  assert.equal(me.status, 403);
  const login = await api.request("POST", "/auth/login", {
    body: { email: "disabled@example.com", password: PASSWORD },
  });
  assert.equal(login.status, 403);
});

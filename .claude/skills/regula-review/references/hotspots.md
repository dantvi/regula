# Hotspots in regula

What to check for each part of the repo. Paths can move, so confirm them before
you cite them.

## Everywhere: the repo is public

- No keys, tokens, real email addresses or personal paths in code, tests, docs or
  fixtures. `.env` stays ignored; `.env.example` holds only empty or fake values.
- Anything secret that was committed is **blocking** even if a later commit
  removes it: it is in the history, so the key must be revoked.

## API (`apps/api/src`)

- **No framework.** `server.ts` matches paths by hand. A new route needs a method
  check, and `loadAuth` first if it touches user data. `requireQuota` if it costs
  something. Both answer the request themselves and return `false`: the handler
  must then `return`.
- **Input is untyped.** `parseJson<T>` only casts. Every field needs a runtime
  check, and the body can be `null`, an array or a string.
- **Errors.** Use `sendError` with a code from `ErrorCode` in `packages/shared`.
  Do not send internal messages to the client.
- **Awaits.** A promise without `await` escapes the error handler in `server.ts`
  and can stop the process. Event listeners and timers also run outside it.
- **Debug routes** are only reachable when `nodeEnv !== "production"`.
- **Logs** go through `logger`, never `console` (commands that print a result for
  a person, such as `search/run.ts`, are the exception). Passwords, cookies,
  tokens and query strings must not be logged. New secret fields need redaction in
  `packages/observability`.

## Races

Both of these have been real bugs here:

- **Read, then write** (counters, quotas): must hold a lock in the same
  transaction, as `lockCurrentUsagePeriod` in `usage/period.ts` does. A check
  outside the transaction does not count.
- **Check that it is missing, then insert**: must rely on a unique constraint and
  handle the conflict, as `handleRegister` does.

Ask for a test that runs the requests in parallel (`test/quota.test.ts`).

## Database (`apps/api/drizzle`, `src/db/schema`)

- Migrations are written by hand, since the snapshot history is incomplete.
  `db:generate` output should not be trusted. A schema change needs three things
  that agree: the schema file, the SQL file and an entry in `meta/_journal.json`
  with a later `when` than the one before.
- Never edit a migration that is on `main`. Add a new one.
- Does it work on a table that already has rows? `NOT NULL` without a default does
  not.
- Row types in `packages/shared` are written separately from the schema and can
  drift from it.

## Ingestion (`packages/ingestion`, `apps/api/src/ingest`)

The text is law. A missing or altered sentence is worse than a failed run.

- The parser must **fail loudly** on a page it does not understand. Look for
  content that is skipped without an error.
- General recommendations ("allmänna råd") are not binding. They must stay
  `general_recommendation` and never be mixed with provisions.
- Tables: each row must be readable on its own, with its column names. These have
  gone wrong before: rows such as "- Övriga fibrer" that lost the group above them,
  and cells across two columns that got the unit of the first. Test changes on
  AFS 2023:14 appendix 1, which has both.
- Lists: `--start: 22` in the source means that the first number shown is 23. Other
  text refers to these numbers, so one step off points to the wrong rule.
- A search that finds the right chunk says nothing about whether its text is
  right. Compare the stored text with the page.
- `fetchPage` only talks to `www.av.se`, with TLS verification on. av.se leaves
  out its intermediate certificate, which is why one is bundled. Turning off
  verification is **blocking**.
- A changed parser changes the checksums, so regulations are replaced and lose
  their vectors. The commit or PR should say that `ingest` and `embed` must run.

## Embeddings and search (`packages/rag`, `apps/api/src/search`)

- Vectors from different models cannot be compared. Every query filters on
  `embedding_model`, and `embedding` and `embedding_model` are set together.
- Search only returns regulations in force on the date. A new query needs the same
  filter.
- OpenAI: errors about billing or spending limits must not be retried. The API's
  own error text can quote part of the key, so it is not logged or passed on.
- `embed` must be safe to stop and run again.
- **A change that should improve search needs a measurement**, before and after,
  on questions with known answers. Reasonable ideas have made results worse here:
  combining vector search with word search was tried and lowered the ranking.
- Section text and questions are sent to OpenAI. Sending anything more, such as
  user data, is a decision for the developer.

## Web (`apps/web`)

- It calls `/api/*`, which `next.config.js` forwards to the API. Response shapes
  are not shared as types, so compare with what the handler sends, such as
  `{ user: { preferred_language } }`.
- Rules copied from the API, such as the minimum password length in
  `apps/api/src/constants.ts`, drift. The login page has been broken this way.

## Commands

The database must be running, and packages must be built before the API sees
changes in them.

```bash
pnpm --filter "./packages/*" build
pnpm test                          # everything
pnpm --filter @regula/api test     # one package; creates and drops its own databases
npx prettier --check --end-of-line auto <changed files>
```

To read the development database without being able to change it:

```bash
docker exec -e PGOPTIONS="-c default_transaction_read_only=on" regula-postgres \
  psql -U regula -d regula_dev -c "select identifier, version from documents"
```

# regula

> **Status: paused, work in progress.** Built: accounts, sessions, per-user quotas on PostgreSQL, structured logging, ingestion and semantic search of the AFS regulations, and answers with sources in the terminal. Not built yet: the chat in the API and web app, and the SCB integration.

Regula is meant to become a policy and data copilot for Swedish public regulations and statistics.

## Monorepo Structure

This project is organized as a public monorepo using pnpm workspaces:

- **apps/api**: Backend service. Auth, sessions, settings and quotas are built
- **apps/web**: Next.js/React frontend. A status page and a simple auth page
- **packages/config**: Configuration loader with validation
- **packages/shared**: Shared types and utilities
- **packages/rag**: Embedding models, and answers from search results
- **packages/ingestion**: Fetches and parses AFS, the Swedish work environment regulations
- **packages/scb**: SCB (Statistics Sweden) API integration (placeholder)
- **packages/observability**: Structured JSON logging. Tracing is not built
- **packages/evals**: Questions with known answers, and scoring

## Tech Stack

- **Database**: PostgreSQL + pgvector (local via Docker)
- **Backend**: Node.js + TypeScript
- **Frontend**: Next.js + React + styled-components
- **Monorepo**: pnpm workspaces

## Getting Started

### Prerequisites

- Node.js 20+
- pnpm 9+
- Docker and Docker Compose (for local database)

### Setup

1. **Install dependencies:**

```bash
pnpm install
```

2. **Set up environment variables:**

```bash
cp .env.example .env
```

3. **Start PostgreSQL (Docker):**

```bash
cd infra/docker
docker compose up -d
cd ../..
```

4. **Build all packages:**

```bash
pnpm -r build
```

5. **Run database migrations:**

```bash
pnpm --filter @regula/api db:migrate
```

6. **Run the API server:**

```bash
pnpm --filter @regula/api dev
```

7. **Run the web app (in a separate terminal):**

```bash
pnpm --filter @regula/web dev
```

### Ingesting the regulations

With the database migrated and the packages built:

```bash
pnpm --filter @regula/api ingest
```

This reads every AFS regulation in force from [av.se](https://www.av.se/arbetsmiljoarbete-och-inspektioner/publikationer/foreskrifter/) and stores it in `documents` and `chunks`, with one chunk per section (§). Long sections are split, and each row of a longer table becomes a chunk of its own with the column names. General recommendations ("allmänna råd") are not binding and get their own chunks, marked by `kind`. Regulations that have not changed are skipped, so it is safe to run again.

The printed version of a regulation takes precedence over the web version. Images are not stored, only their descriptions. `documents.repealed_from` is the first day a regulation no longer applies.

The site leaves out an intermediate certificate, so it is bundled in `packages/ingestion/src/certificate.ts`. If the site changes certificate issuer, fetching fails with a certificate error and that file needs updating.

### Embeddings and search

These commands call the OpenAI API and need `OPENAI_API_KEY` in `.env`. Create the vectors after ingesting, then search:

```bash
pnpm --filter @regula/api embed
pnpm --filter @regula/api search "När måste man ha hörselskydd?"
```

`embed` only handles chunks without a vector from the current model, so it is safe to stop and run again. Run it after each `ingest`, since a changed regulation loses its vectors. The section texts and search queries are sent to OpenAI.

The model is `text-embedding-3-large`, shortened to 1536 dimensions. Set `EMBEDDING_MODEL` to use another OpenAI model that supports that size, then run `embed` again. For another provider, implement `Embedder` in `packages/rag`.

Search only covers regulations that apply today. It warns if some of their chunks have no vector yet, since those cannot be found.

### Answers with sources

These commands also need `ANTHROPIC_API_KEY` in `.env`:

```bash
pnpm --filter @regula/api ask "När måste man ha hörselskydd?"
```

The question is searched as above, and Claude answers from the eight best sections. For limit values it also gets the codes and notes that the list refers to. Each claim is followed by its source. The question is sent to both OpenAI and Anthropic. Answers can be wrong and are not legal advice.

Set `ANSWER_MODEL` to use another Claude model. For another provider, implement `Answerer` in `packages/rag`.

To compare models, name them, or leave them out to compare Haiku, Sonnet and Opus:

```bash
pnpm --filter @regula/api eval claude-sonnet-5-6
```

This asks every question in `packages/evals` and costs about 1 US dollar for Sonnet and 3 for all three. It prints a summary and writes the answers to `artifacts/answers.md`. The program only checks sources and key facts, so read the answers too.

### Tests

With the database running and the packages built (steps 3 and 4 above):

```bash
pnpm test
```

The API tests create their own temporary databases on the server in `DATABASE_URL` and drop them afterwards. They do not touch the data in your development database.

### Logging

The API writes one JSON object per line to stdout, and errors to stderr. Set `LOG_LEVEL` in `.env` to `debug`, `info` (default), `warn`, `error` or `silent`. Health checks are logged at `debug`.

Every response has an `X-Request-Id` header that matches `request_id` in the log. Passwords, cookies and session tokens are redacted, and query strings are not logged.

### Database Management

**View database with Drizzle Studio:**

```bash
pnpm --filter @regula/api db:studio
```

**Stop database:**

```bash
cd infra/docker
docker compose down
```

**Wipe database and start fresh:**

```bash
cd infra/docker
docker compose down -v
docker compose up -d
cd ../..
pnpm --filter @regula/api db:migrate
```

### Auth testing

With the API running (`pnpm --filter @regula/api dev`), you can exercise auth with curl. The API uses a session cookie `regula_session` (HttpOnly, SameSite=Lax).

**Register**

```bash
curl -i -X POST http://localhost:3001/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"you@example.com","password":"yourpassword10","preferred_language":"en"}'
```

Use a password of at least 10 characters. Optional `preferred_language` is `sv` or `en` (default `sv`).

**Login**

```bash
curl -i -X POST http://localhost:3001/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"you@example.com","password":"yourpassword10"}'
```

Save the `Set-Cookie` header from the response to send the session on later requests.

**Me (with cookie jar)**

```bash
curl -c cookies.txt -X POST http://localhost:3001/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"you@example.com","password":"yourpassword10"}'

curl -b cookies.txt http://localhost:3001/auth/me
```

**Update language (PATCH settings)**

```bash
curl -b cookies.txt -X PATCH http://localhost:3001/settings \
  -H "Content-Type: application/json" \
  -d '{"preferred_language":"sv"}'
```

**Logout**

```bash
curl -b cookies.txt -X POST http://localhost:3001/auth/logout
```

### Quota and usage

Authenticated endpoints that consume quota (e.g. `PATCH /settings`) are limited per user per period. Defaults: 200 requests per 30 days. Configure in `.env`:

- `QUOTA_PERIOD_DAYS` (default: 30)
- `DEMO_REQUEST_LIMIT` (default: 200). Set to a small value (e.g. `2`) to test quota quickly.

**Check current usage (does not consume quota)**

```bash
curl -b cookies.txt http://localhost:3001/usage/me
```

Response shape: `period_start`, `period_end`, `request_limit`, `requests_used`, `remaining_requests`.

**Trigger quota (429)**

After login, call `PATCH /settings` until `remaining_requests` is 0, then one more request returns 429 with `quota.exceeded`:

```bash
curl -b cookies.txt -X PATCH http://localhost:3001/settings \
  -H "Content-Type: application/json" \
  -d '{"preferred_language":"en"}'
```

# AI Customer Support Agent

A support assistant that answers from your product documentation, cites what it
used, and hands over to a human when it cannot help.

Built for the Minimal AI Customer Support Agent full-stack challenge. Everything
in the brief is implemented; the notes below focus on the decisions that are not
obvious from the code.

---

## Run it

```bash
docker compose up
```

Then open **http://localhost:8080** and create an account.

That is the whole setup. No `.env` to write, no MongoDB Atlas account, and **no
AI API key**: without `OPENROUTER_API_KEY` the app runs on a built-in provider
that answers from the retrieved documentation. Retrieval, citations, streaming
and the rest of the product are fully exercised either way.

First boot takes about a minute while the embedding model (~23 MB) downloads.
It is cached in a volume, so later starts are immediate.

### With a real model

```bash
cp .env.example .env
# set OPENROUTER_API_KEY, then
docker compose up --build
```

An OpenRouter account is free: sign up with email, GitHub or Google, then
create a key at [openrouter.ai/keys](https://openrouter.ai/keys). No credits
need to be purchased to use the `:free` model ids this project defaults to.

Two things to know. The free tier allows **20 requests a minute and 50 a day,
pooled across the whole account**, which is why the app caches answers and
enforces a per-user daily cap. And some free endpoints stay unreachable until
the matching option is enabled under
[settings/privacy](https://openrouter.ai/settings/privacy), so check there
first if a `:free` model 404s.

### Local development

```bash
nvm use                                  # Node 26, pinned in .nvmrc
npm install
cp .env.example .env                     # set JWT_ACCESS_SECRET
docker run -d -p 27017:27017 mongo:8.0   # or point MONGODB_URI at Atlas
npm run dev
```

Client on 5173, server on 4000, with the client proxying `/api` so the browser
stays on one origin.

---

## What it does

**Authentication** — signup, login, logout with bcrypt-hashed passwords and
protected routes.

**Chat** — ask a question, watch the answer stream in, stop it mid-flight.
History is stored per user and survives a reload.

**Conversations** — multiple threads per user, auto-titled from the opening
question, with rename, delete and search.

**Grounded answers** — every reply is retrieved from a knowledge base and cites
the sections it used. Click a citation to read the source passage.

**Escalation** — ask for a human, or get visibly stuck twice, and the agent
opens a support ticket instead of continuing to guess.

**Admin dashboard** — `/admin`, role-gated. Latency, token spend, cache hit
rate, how often answers were grounded, and which documents the agent leans on.

---

## Design notes

### It is a support agent, not a chatbot

A model answering from memory will confidently invent a refund window. This one
retrieves from a seeded knowledge base (`server/src/modules/knowledge/data/`)
and answers only from what it finds. **If nothing clears the relevance
threshold, it says so and offers a handoff** rather than guessing. That refusal
is the feature.

Try asking "what is the capital of Peru?" to see it decline.

### Retrieval is hybrid, not vector-only

BM25 and local embeddings are run together and fused by reciprocal rank.

Pure vector search is weak on exactly the queries support actually gets. When
someone pastes `E_QUOTA_EXCEEDED`, an embedding maps that to roughly the same
place as any other short token, while exact term matching is decisive. Rank
fusion avoids having to put a BM25 score and a cosine similarity on a common
scale, which they are not.

Embeddings run **in-process** via `@huggingface/transformers`, so there is no
second API key and no per-query cost. If the model fails to load, retrieval
degrades to lexical rather than taking the assistant down.

Scores are computed in memory rather than with Atlas Vector Search, because the
app has to work against the bundled Mongo with zero external setup. At this
corpus size it is faster and simpler. Atlas Vector Search is the swap to make
when the corpus outgrows memory.

### Token handling

The brief says "handle auth token securely". The usual answer, a JWT in
`localStorage`, is readable by any injected script.

- **Access token** — 15 minutes, held in a module variable. Never in
  `localStorage` or `sessionStorage`. It dies with the tab.
- **Refresh token** — opaque, stored SHA-256-hashed, delivered as an
  `httpOnly; Secure; SameSite=Strict` cookie scoped to `/api/auth`.
- **Rotation with reuse detection** — each refresh issues a new token and
  revokes the old. Presenting an already-rotated token means the value leaked,
  so the **entire token family is revoked**.
- **Logout** revokes server-side, so it is a real logout.
- **CSRF** double-submit on cookie-bearing routes.

The refresh interceptor is single-flight. Firing one refresh per queued request
would present a token an earlier call already consumed and trip the server's own
reuse detection, signing the user out for doing nothing wrong.

### Ownership

Every conversation and message query filters on the user id taken from the
verified token, never from the path alone. A thread belonging to someone else
returns **404, not 403** — a 403 would confirm the id exists.
`Message.userId` is denormalised so ownership is checked in the same query that
loads the row, rather than fetched first and compared after.

### Two AI-specific risks

**Prompt injection.** Retrieved documentation and user text share a prompt with
the instructions, and the model cannot inherently tell them apart. Untrusted
spans are fenced in named blocks, the delimiter is neutralised inside them so a
payload cannot close the block early, and the system prompt states that fenced
content is data. This is mitigation, not a guarantee, which is why the assistant
is also given nothing worth hijacking: it reads a fixed corpus and writes
nothing.

**XSS through rendered markdown.** Model output is rendered as markdown, so an
assistant talked into emitting `<img onerror=...>` is a live injection vector.
Everything goes through an allowlist sanitiser.

### Surviving the provider

Free model ids get retired without notice, so a **fallback list** is sent rather
than one hardcoded id. On top of that: a 30s timeout, three retries with
exponential backoff on 429 and 5xx, and a circuit breaker so an outage costs one
failed request rather than a full timeout on every message.

Two OpenRouter details that break naive clients, both handled:

1. The stream carries `: OPENROUTER PROCESSING` keepalive comments. Handing one
   to `JSON.parse` throws and kills the response mid-answer.
2. **Mid-stream errors arrive as an ordinary chunk while the HTTP status stays 200.** Checking `res.ok` alone silently truncates the answer and reports
   success.

### Staying inside the free tier

Four layers, because 50 requests a day is tight enough to shape the design:

- **Mock provider** when no key is set, so the whole app and the entire test
  suite run on zero quota.
- **Response cache** keyed on the normalised question plus the retrieved chunk
  ids. Support traffic is repetitive, so this is a large real saving. Including
  the chunk ids means re-seeding the knowledge base drops stale answers.
- **Per-user daily cap**, so one client cannot drain a pooled account.
- **Rate limits**, tiered per route.

---

## Architecture

npm workspaces. `shared/` holds Zod schemas imported by **both** sides, so the
API contract cannot drift and is validated at runtime on both ends from one
definition.

```
client/     React 19, Vite, Tailwind 4, TanStack Query
server/     Node 26, Express 5, Mongoose 9
shared/     Zod contracts, the single source of truth
e2e/        Playwright, desktop and mobile
```

```
server/src/
├── config/      env (Zod-validated, fails fast at boot), logger
├── db/models/   User, RefreshToken, Conversation, Message, KnowledgeChunk, Ticket, ResponseCache
├── modules/     auth · chat · conversations · knowledge · metrics
├── ai/          provider interface · openrouter · mock · prompt assembly
└── middleware/  requireAuth · validate · rateLimit · requestId · errorHandler
```

`ai/provider.ts` is the seam that makes the app runnable without an account.
`openrouter.ts` and `mock.ts` implement the same interface.

### API

| Method | Route                        | Purpose                      |
| ------ | ---------------------------- | ---------------------------- |
| POST   | `/api/auth/signup`           | Create an account            |
| POST   | `/api/auth/login`            | Sign in                      |
| POST   | `/api/auth/refresh`          | Rotate tokens                |
| POST   | `/api/auth/logout`           | Revoke the session           |
| GET    | `/api/auth/me`               | Current user                 |
| POST   | `/api/chat/send`             | Ask, buffered                |
| POST   | `/api/chat/stream`           | Ask, streamed over SSE       |
| GET    | `/api/chat/history`          | Flat chat log, newest first  |
| GET    | `/api/chat/quota`            | Remaining messages today     |
| GET    | `/api/conversations`         | History, keyset paginated    |
| GET    | `/api/conversations/:id`     | One thread with its messages |
| PATCH  | `/api/conversations/:id`     | Rename                       |
| DELETE | `/api/conversations/:id`     | Delete                       |
| PATCH  | `/api/messages/:id/feedback` | Rate an answer               |
| GET    | `/api/metrics`               | Dashboard, admin only        |
| GET    | `/api/health`                | Liveness and database state  |

---

## Tests

```bash
npm test          # 127 unit and integration tests
npm run test:e2e  # 30 Playwright tests, desktop and mobile
npm run lint && npm run typecheck && npm run build
```

Integration tests run against an in-memory MongoDB and the mock provider, so
they need no services, no network and no API key.

Beyond the happy paths, the suite covers the things that actually go wrong:
replaying a rotated refresh token revokes the family, `alg: none` and
foreign-secret tokens are rejected, a bad password and an unknown email give
byte-identical responses, user A cannot read or delete user B's conversation, a
retried send does not duplicate a message, and a 500 leaks no stack trace.

The E2E suite asserts that **no token appears in browser storage** and that the
refresh cookie is unreadable from script.

### Bugs these tests caught

Worth listing, since they are the argument for having written them:

- Body-parser errors fell through to a 500 and leaked a stack trace in dev.
- The global `sanitizeFilter` guard was rewriting our own `$lt` cursor into a
  literal match, silently breaking pagination.
- Asking about "a refund" missed a page that says "refunds", so the tokenizer
  now folds plurals while leaving error codes intact.
- The mock provider was scraping the instruction block as if it were retrieved
  documentation and repeating the rules back at the user.
- **The CSRF cookie was scoped to `/api/auth`, and `document.cookie` only
  exposes cookies matching the current page path.** The client could not read it
  from `/chat`, so session restore failed and every reload silently signed the
  user out.
- Rename, delete, copy and the rating buttons only appeared on hover, making
  them unreachable on touch devices.
- The sidebar was mounted twice on phones, giving two dialogs and two inputs
  sharing one label.
- Validation surfaced the last failing rule, so a short password complained
  about a missing digit and said nothing about length.

---

## Deployment

Not deployed, since that needs your accounts. The pieces are ready: production
Dockerfiles, environment switching, and a CI pipeline.

**Server** (Render, Railway, Fly) — deploy `server/Dockerfile`, set
`MONGODB_URI` to an Atlas connection string, set a strong `JWT_ACCESS_SECRET`
(`openssl rand -base64 48`), set `CORS_ORIGINS` and `PUBLIC_APP_URL` to the
client's URL, and set `TRUST_PROXY=true`.

**Client** (Vercel, Netlify) — build `@support/client`, and point `/api` at the
server. Or deploy `client/Dockerfile`, which already proxies it.

`TRUST_PROXY` is off by default on purpose: trusting a forwarded header when
nothing sets it lets a caller spoof its own address and evade the rate limiters.
Turn it on only when something actually sits in front.

---

## Known limits

- The knowledge base is five seeded documents. Adding more is dropping markdown
  into `server/src/modules/knowledge/data/` and restarting; seeding is
  content-checksummed, so unchanged documents are not re-embedded.
- Retrieval scores the corpus in memory, which is the right call at this size
  and the wrong one at tens of thousands of chunks. Atlas Vector Search is the
  documented next step.
- Escalation creates a ticket and surfaces it to the user, but there is no agent
  inbox to work the queue from.
- Rate limiting is in-process, so it is per-instance. More than one replica
  needs a shared store.

# AI Customer Support Agent

A support assistant that answers from your product documentation, cites what it
used, and hands over to a human when it cannot help.

**Live demo:** _not deployed yet_

---

## Run it

```bash
docker compose up
```

Open **http://localhost:8080** and create an account.

No `.env` to write, no MongoDB Atlas account, and no AI API key. Without
`OPENROUTER_API_KEY` the app runs on a built-in provider that answers from the
retrieved documentation, so retrieval, citations and streaming all work either
way. First boot takes a minute while the embedding model (~23 MB) downloads.

**With a real model:** copy `.env.example` to `.env`, set `OPENROUTER_API_KEY`
from [openrouter.ai/keys](https://openrouter.ai/keys) (free, no card), then
`docker compose up --build`. The free tier allows 20 requests a minute and 50 a
day pooled across the account, which is why the app caches answers and caps
each user daily.

**Local development:**

```bash
nvm use && npm install
cp .env.example .env                     # set JWT_ACCESS_SECRET
docker run -d -p 27017:27017 mongo:8.0   # or point MONGODB_URI at Atlas
npm run dev
```

---

## What it does

- **Auth** — signup, login, logout, bcrypt-hashed passwords, protected routes
- **Chat** — streamed answers you can stop mid-flight, history per user
- **Conversations** — multiple threads, auto-titled, rename, delete, search
- **Grounded answers** — retrieved from a knowledge base with clickable citations
- **Escalation** — opens a support ticket instead of guessing
- **Admin dashboard** — `/admin`, role-gated: latency, spend, grounded rate

---

## Design notes

### It is a support agent, not a chatbot

A model answering from memory will confidently invent a refund window. This one
retrieves from a seeded knowledge base and answers only from what it finds. **If
nothing clears the relevance threshold it says so and offers a handoff** rather
than guessing. That refusal is the feature. Ask it the capital of Peru to see it
decline.

### Retrieval is hybrid, not vector-only

BM25 and local embeddings run together, fused by reciprocal rank.

Pure vector search is weak on exactly the queries support gets. When someone
pastes `E_QUOTA_EXCEEDED`, an embedding maps it to roughly the same place as any
other short token, while exact term matching is decisive. Rank fusion avoids
putting a BM25 score and a cosine similarity on a common scale, which they are
not.

Embeddings run in-process via `@huggingface/transformers`, so there is no second
API key and no per-query cost. If the model fails to load, retrieval degrades to
lexical rather than taking the assistant down.

### Token handling

The usual answer to "handle auth token securely", a JWT in `localStorage`, is
readable by any injected script.

- **Access token** — 15 minutes, held in a module variable, never in storage
- **Refresh token** — opaque, stored SHA-256-hashed, `httpOnly; Secure; SameSite=Strict`
- **Rotation with reuse detection** — replaying a rotated token revokes the entire family
- **Logout** revokes server-side; **CSRF** double-submit on cookie routes

The refresh interceptor is single-flight. One refresh per queued request would
present a token an earlier call already consumed and trip the server's own reuse
detection, signing the user out for doing nothing wrong.

### Ownership

Every query filters on the user id from the verified token, never the path
alone. A thread belonging to someone else returns **404, not 403** — a 403 would
confirm the id exists.

### Two AI-specific risks

**Prompt injection.** Retrieved docs and user text share a prompt with the
instructions. Untrusted spans are fenced, the delimiter is neutralised inside
them, and the system prompt states that fenced content is data. Mitigation, not
a guarantee, which is why the assistant has nothing worth hijacking: it reads a
fixed corpus and writes nothing.

**XSS via markdown.** Model output is rendered as markdown, so an assistant
talked into emitting `<img onerror=...>` is a live vector. Everything goes
through an allowlist sanitiser.

### Surviving the provider

Free model ids get retired without notice, so a fallback list is sent rather
than one hardcoded id, plus a 30s timeout, retries with backoff on 429/5xx, and
a circuit breaker.

Three things that break naive clients, all handled: keepalive comment lines that
crash `JSON.parse`; mid-stream errors that arrive as a normal chunk while the
HTTP status stays 200; and reasoning models that stream their thinking as
`delta.reasoning` while `content` stays empty, burning the token budget before
any answer appears.

---

## Architecture

npm workspaces. `shared/` holds Zod schemas imported by **both** sides, so the
API contract cannot drift.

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
npm test          # 139 unit and integration tests
npm run test:e2e  # 30 Playwright tests, desktop and mobile
```

Run the E2E suite against a server with **no** `OPENROUTER_API_KEY`, so it uses
the mock. Against a live model it takes fifteen minutes instead of thirty
seconds, because the free tier rate limits and the client backs off, and it
spends a day's quota doing it.

Integration tests run against an in-memory MongoDB and the mock provider, so
they need no services, no network and no API key.

Beyond the happy paths: replaying a rotated refresh token revokes the family,
`alg: none` and foreign-secret tokens are rejected, a bad password and an
unknown email give byte-identical responses, user A cannot touch user B's
conversation, a retried send does not duplicate a message, and a 500 leaks no
stack trace. The E2E suite asserts no token reaches browser storage and that the
refresh cookie is unreadable from script.

These caught real bugs, including a CSRF cookie scoped so narrowly the client
could not read it back, which silently signed users out on every reload.

---

## Known limits

- Retrieval scores the corpus in memory, which is right at five documents and
  wrong at tens of thousands. Atlas Vector Search is the next step.
- Escalation creates a ticket but there is no agent inbox to work the queue.
- Rate limiting is in-process, so multiple replicas need a shared store.

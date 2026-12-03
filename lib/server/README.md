# Finch backend and agent

The backend runs in Next.js Node route handlers. `DATABASE_URL` configures PostgreSQL; application-specific `finch_*` tables hold users, sessions, JSONB workspaces and quota buckets. Startup and first use initialize the schema idempotently under an advisory lock. Production uses `pg`; PGlite is a test dependency only.

## API

| Route | Behavior |
| --- | --- |
| `GET /api/health` | Process health only; does not probe the database or provider. |
| `POST /api/auth/register` | `{username, password, name?}`; create a Finch account and session. |
| `POST /api/auth/login` | `{username, password}`; verify credentials and create a new session. |
| `POST /api/auth/logout` | Revoke the current session and clear its cookie. |
| `GET /api/workspace` | `{user, state, version, aiConfigured, storageConfigured}`; anonymous clients receive null personal state. |
| `PUT /api/workspace` | `{state, version}`; validate and save only the authenticated owner's workspace. |
| `POST /api/review` | `{mode, month, question, state?, consent?}`; guided or bounded live review. |
| `POST /api/chat` | `{mode, currency, message, history?, consent: true}`; text-only planning and finance replies, plus optional suggestions for a client-side calculation. |

The compatibility `user.email` field contains the username, not a verified email address. There is no email requirement, external identity provider or password-reset service.

Writes require JSON and an Origin matching `APP_URL`, then `RENDER_EXTERNAL_URL`, or the request's own origin when neither is configured. Do not confuse `localhost` with `127.0.0.1` or change ports without updating a pinned `APP_URL`. Body limits apply while streaming even without Content-Length. General JSON requests are capped at 1.5 MB; auth routes use a smaller limit. Questions are bounded at 1,500 characters. Unexpected errors do not expose raw upstream responses or secrets.

## Authentication and storage

Passwords use salted asynchronous scrypt (`N=32768, r=8, p=3`), 12–128 characters with a 512-byte UTF-8 ceiling. At most two password derivations run concurrently per process. Missing usernames still perform password derivation to reduce timing differences.

Sessions contain 32 random bytes encoded as base64url. PostgreSQL stores their SHA-256 digests, not raw tokens. Sessions expire after seven days. Production uses a `__Host-` cookie with Path=/, Secure, HttpOnly and SameSite=Lax. Owner IDs are looked up from the session; client identity headers are not trusted.

Workspaces are validated JSONB snapshots. The first write inserts version 1; subsequent writes update only when the supplied version matches. A stale or conflicting write returns HTTP 409. Deleting finance records through the UI replaces the workspace with an empty state; it does not delete the account.

Auth throttles use fixed 15-minute buckets: 15 attempts per username, 40 per visitor and 120 globally. Registration also has a 50/day global bucket. Shared IPs can share a visitor quota. Render forwarding headers are only used when `RENDER=true`; other hosts use a shared anonymous identity until a trusted proxy strategy is added.

## Reviews and provider boundaries

Both `OPENROUTER_API_KEY` and configured PostgreSQL are required for live AI. PostgreSQL persists the quota counters. Without either, the endpoint returns `mode: guided` and calls no model provider. If the provider rejects the request or is unreachable, the endpoint returns the labeled guided review with a short availability note.

Personal mode reads the authenticated owner's saved ledger, ignores any replacement ledger submitted by the browser and requires `consent: true` for a live provider review. Demo mode validates the supplied fictional state. Selected transaction details and computed summaries may be sent to OpenRouter and its chosen provider. Account credentials and identity are not part of the prompts.

Finch includes the server-computed summary in the first model request. The model can use it directly or request transaction search, bill inspection, a comparison, a budget simulation or a summary for another month. Transaction search computes totals from every matching row and returns a bounded receipt sample. The API returns deterministic findings and totals alongside the model's explanation.

Each review allows five provider requests, twelve evidence steps including the initial summary, four tool requests per turn and 1,200 output tokens per request. Each provider request gets up to 30 seconds within the 80-second review budget. Live-review quotas are five anonymous attempts per visitor/day, twenty authenticated attempts/account/day and one hundred globally/day. They use fixed UTC-day PostgreSQL buckets. Failed provider attempts may consume quota. These are application controls, not provider-account billing guarantees.

The default model is `google/gemini-3-flash-preview`; `OPENROUTER_MODEL` can select another compatible tool-calling model. Keep the key server-side. Tools cannot save financial changes, move money, cancel subscriptions or send messages.

Ask Finch answers supported calculations and ledger questions locally. For broader questions, `/api/chat` can send up to four earlier user messages, the previous AI reply, the new message and the currency to the provider. Personal requests need a valid session and explicit consent. Workspace records and local calculation replies stay in Finch. The provider can suggest a lookup type or a one-time planning subject. Any detail must come from the user’s current message, and the browser decides whether it can run a supported calculation or show a draft. Changes to workspace records still require the user to approve a draft.

## Tests

```sh
node --experimental-strip-types --test lib/server/*.test.mjs
```

Tests execute the actual auth/workspace routes with PGlite-backed PostgreSQL SQL and use mocked model responses for loop behavior. They cover owner isolation, optimistic conflicts, concurrent quota increments, sessions/passwords, origin/body validation, consent, tool execution and provider failure handling. Remote hosting and real-provider behavior require separate smoke checks.

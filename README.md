# Finch — Your money, in the clear

A conversational personal-finance workspace. Use Ask Finch to make plans, track spending, compare scenarios and prepare changes to your ledger. Run a Money Review when you want a deeper investigation into what changed.

Built by Devesh Kumar Singh with Next.js, React, TypeScript and PostgreSQL.

[Source](https://github.com/deviantecho/finch) · [Live demo](https://finch-deviantecho.onrender.com) · [Agent evaluation](evals/README.md) · [CI checks](https://github.com/deviantecho/finch/actions/workflows/ci.yml)

The public application runs on Render with Neon PostgreSQL and OpenRouter tool-calling reviews.

In a paired Gemini benchmark, the revised agent passed 11 of 11 comparable tasks, up from 7 of 11. Median latency fell from 6.73 s to 2.82 s across the seven pairs where both versions answered. See the [benchmark scope and reproduction steps](evals/README.md).

**First visit:** the free Render web service sleeps after 15 idle minutes and can take about a minute to wake. Allow it to load before starting a demo. Personal records live in Neon PostgreSQL, outside the web service filesystem. [Render free-service behavior](https://render.com/docs/free#spinning-down-on-idle).

## Try the product

The **Demo** workspace starts with 74 fictional transactions across September–November 2026. November contains deliberately constructed examples: a food-spending increase, similar payments, an unclear merchant and unmatched confirmed bills. Demo edits stay in your browser.

1. Open November 2026 and inspect recorded balance, cash flow and recent activity.
2. Select **Review my money**. A live review uses model-selected tools when the server is configured; otherwise the interface clearly labels a rules-based guided review.
3. Follow a finding to its underlying transactions and inspect the investigation trail.
4. Try a question such as “What changes if my food budget is ₹6,000?” The agent previews a scenario; it does not save it.
5. Use **My workspace** to create a Finch account and start a separate, empty personal ledger.

The interface uses light blue surfaces, navy accents and a sidebar, a large balance and cash-flow composition, responsive forms and a traceable review workflow.

## Features

- Transaction create/edit/delete, search and combined month/type/category filters.
- Workspace currency selection with integer minor-unit calculations for income, expenses, refunds and transfers.
- Recurring monthly category budgets, confirmed bill schedules and manually tracked savings goals.
- CSV preview with explicit rejected rows and duplicate reconciliation; CSV export and validated JSON backup/restore.
- Account-scoped PostgreSQL persistence with optimistic versions to reject stale writes.
- Read-only AI tools for summaries, transaction evidence, recurring bills, month comparisons and budget scenarios.
- Visible tool traces and deterministic findings alongside the generated explanation.
- A conversational Money Plan that drafts category limits, savings targets, recurring schedules and transaction category fixes from ledger evidence.
- A self-contained fictional demo that works without a database or model key.

### Appearance and availability

Choose System, Light or Dark from the header or Settings. The preference stays in this browser. In the fictional demo, “today” is the last day of the selected ledger month and the planner prepares the following month. Personal workspaces use the local calendar date.

After a successful visit, supported browsers keep a copy of the public loading page and static assets for the home page. If the host is slow or unavailable, Ask Finch can still answer local questions about the demo. The service worker never caches account data or API replies. Use **Reconnect** when the connection returns. Personal workspaces and live model replies require the server. Finch never automatically resubmits a write after an interruption.

### Ask Finch

Finch opens to **Ask Finch**. Ask what you spent, what bills are due, whether a purchase fits or how much to save each month. Finch can also estimate a debt payoff from a balance, APR and monthly payment supplied in chat. Tell Finch what you spent or which monthly limit, bill or goal you want to change. It asks for missing details and shows ledger changes for you to approve.

For a one-off plan, try “Help me plan for shopping for a wedding.” Give Finch a spending cap and optional date. Then try “Reserve ₹5,500 for outfits.” Finch keeps your reservation and redistributes the rest of the cap. You can save the total as a savings goal.

For travel, Finch checks the cap against costs you provide. Share trip details together or one at a time. Finch shows what it captured and asks for the next missing detail. Try “What if my budget is just ₹30,000?”, then share a whole-trip quote or say what is already covered.

Choose **New plan** for a new objective. Finch brings forward saved income assumptions and spending preferences. Previously approved ledger records stay in place. Answer in your own words or choose **Draft from my ledger** to skip ahead.

Finch uses up to three recent completed calendar months, known bills, and spending recorded so far this month. It compares the proposed category limits and goal pace with the income you chose. When spending history is incomplete, it labels headroom as unknown. Possible bills require consistent payment evidence across three months. Category suggestions show similar payments from the ledger. Check the supporting records and approve the updates you want to apply together.

Saved preferences stay with the workspace and come back with its backup. The transcript stays in the open chat. **AI replies** handle broader questions and paraphrases. They are enabled in the fictional demo when the provider is configured, and opt-in for a personal workspace. Broader questions can send recent messages, the previous AI reply, and the workspace currency to OpenRouter. Finch runs ledger lookups and calculates scenarios locally, including those based on Gmail imports.

## Architecture

```mermaid
flowchart LR
  UI[React + TypeScript workspace] --> API[Next.js Node API routes]
  UI --> Demo[Browser-local fictional demo]
  API --> Auth[Finch accounts + opaque sessions]
  Auth --> PG[(PostgreSQL)]
  API --> Ledger[Validated account ledger]
  Ledger --> PG
  API --> Agent[Bounded tool-calling loop]
  Agent <--> Model[OpenRouter model provider]
  Agent --> Tools[Read-only deterministic finance tools]
  Tools --> Ledger
```

Next.js runs as a standalone Node application on Render's free plan in Singapore. The public deployment uses Neon PostgreSQL, which stores users, hashed session tokens, JSONB workspaces and rate-limit buckets. Application tables use the `finch_` prefix. Schema initialization is idempotent and serialized with a PostgreSQL advisory lock.

The model defaults to `google/gemini-3-flash-preview`, configurable through `OPENROUTER_MODEL`. This project orchestrates a pretrained model; it does not claim to train or fine-tune a financial model.

### What makes the review agentic?

Finch computes the selected month's summary before calling the model. The model can answer simple questions from that evidence in a single request. For questions that need investigation, it chooses a tool, reads the result and decides what to check next. The investigation trail shows the summary and the tools that ran successfully.

| Tool | Purpose |
| --- | --- |
| `get_financial_summary` | Get recorded totals, balance, budget headroom and unmatched bills for another month. |
| `search_transactions` | Get exact totals across all matches, including refunds, with optional merchant, category and date filters and up to 40 example receipts. |
| `inspect_recurring_bills` | Get due dates, net matched payments, unpaid amounts in the ledger and subscription payment changes. |
| `investigate_changes` | Compare total and category spending between adjacent months and check for possible duplicates. |
| `simulate_budget` | Preview an existing category limit, its overage and overall budget headroom. |

Execution is bounded to five provider requests and twelve evidence steps, including the initial summary. Each model turn can request up to four tools. Requests have a 1,200 output-token limit and up to 30 seconds within the 80-second review budget.

Tools cannot mutate the ledger, transfer money, cancel bills or contact anyone. Merchant descriptions are treated as untrusted data. Deterministic totals provide evidence, but the model can still explain that evidence incorrectly.

### Money and data semantics

Each workspace has one currency, selectable in **Settings → Workspace & privacy**. Amounts are stored in the currency’s smallest unit, and transaction type determines direction. Changing the currency of an existing ledger requires confirmation and keeps the recorded face amounts. Refunds reduce spending. Transfers between the accounts tracked together do not change consolidated income, spending or balance. Opening balance precedes recorded history. The displayed balance includes history through the selected month and is not a live bank balance.

Unmatched bills are confirmed schedules without enough matching transaction evidence. They may reflect incomplete records rather than missed payments. Matching uses merchant/category heuristics, allocates a payment once and accounts for refunds. Budgets repeat across months. Goal progress is separate bookkeeping and never moves money.

CSV accepts `YYYY-MM-DD` or `DD/MM/YYYY` dates. Finch exports include the currency code. Imports with a `Currency` column must match the open workspace. An untagged external CSV uses the workspace currency. Prefer explicit `Type` with positive `Amount`; without Type, negative amounts are expenses and nonnegative amounts are income. Imports use IDs or normalized date/type/amount/merchant fingerprints for duplicate candidates. Identical genuine purchases can be skipped; review the preview and add those manually. Files are bounded at 5 MB/10,000 transactions; the server additionally limits JSON requests to 1.5 MB, so some large personal-workspace imports require a smaller dataset.

## Local setup

Requires **Node.js 24** and npm. PostgreSQL and OpenRouter credentials are optional for the fictional demo.

```sh
npm ci
```

Copy `.env.example` to `.env.local`, then run:

```sh
npm run dev
```

Open **http://localhost:5173**. Next.js loads `.env.local` for development. Never commit the populated file.

| Configuration | Available behavior |
| --- | --- |
| No `DATABASE_URL` | Browser demo, local edits/imports/exports and guided reviews. Personal accounts unavailable. |
| `DATABASE_URL` only | Accounts and durable personal workspaces; guided reviews. |
| Database + `OPENROUTER_API_KEY` | Accounts, persistence and bounded live AI reviews. |

Live AI requires the database even for anonymous demo reviews because its quotas are persisted there. `APP_URL`, when set, must match the exact browser origin (scheme, host and port). Leave it empty in development to derive the request origin; on Render set it to the public HTTPS URL. A `localhost`/`127.0.0.1` or port mismatch correctly rejects writes.

Finch starts serving the demo immediately. The first database request initializes the schema, and a failed initialization can be retried on the next request. To initialize explicitly with a local environment file:

```sh
node --env-file=.env.local scripts/migrate-postgres.mjs
```

For a local standalone build:

```sh
npm run build
node --env-file=.env.local scripts/start-node.mjs
```

The standalone server defaults to port 10000. Set `PORT` and `APP_URL` consistently if using that mode. Plain `npm start` expects configuration in the process environment, as supplied by Render; it does not itself load `.env.local`.

## Accounts, privacy and limits

Finch uses its own username/password accounts. Usernames are normalized lowercase; passwords require 12–128 characters and are stored as salted scrypt hashes. Sessions use random opaque tokens; only token hashes are stored in PostgreSQL. Production cookies are host-scoped, `Secure`, `HttpOnly` and `SameSite=Lax`, with a seven-day lifetime. Logout revokes the current session. This demo has **no password recovery**.

Personal reads and writes derive ownership from the authenticated cookie, not a browser-supplied user ID. Writes require a matching Origin and JSON content type. Workspace updates include a version; an outdated version returns HTTP 409 instead of silently overwriting changes.

Live personal reviews require explicit provider-sharing consent. Relevant ledger details and the question are sent to OpenRouter and the selected provider. Passwords and account identity are not included in model prompts. Guided checks make no model-provider call. Personal records are not end-to-end encrypted; this is not an audited banking system. Deleting workspace records clears finance data, not the account and password.

### Import bank alerts from Gmail

The optional importer searches Gmail for bank, card and UPI transaction alerts in the selected month. It recognizes common debit, card spend and credit alerts in plain text or HTML when the alert clearly identifies the workspace currency. Finch uses merchant names, payment notes and your past categories for the same merchant to suggest a category. You can edit the category in the preview. Alerts with insufficient evidence start in Other. Tests use fictional HDFC-style alerts and fixtures for other bank layouts. A bank may use different templates or omit alerts for some transfers, so compare the imported ledger with your statement.

1. For personal testing, create a Personal mode project in Google Cloud, enable Gmail API and create a web OAuth client. Add `http://localhost` and `http://localhost:5173` under Authorized JavaScript origins for local development. [Personal mode](https://support.google.com/cloud/answer/13464323) · [Google OAuth client setup](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid)
2. Set `NEXT_PUBLIC_FINCH_GMAIL_CLIENT_ID` in `.env.local` and restart Finch. This is a client ID, so Next.js makes it available in the browser. The app does not need a Google client secret or your Gmail password.
3. In Finch, sign in and open **Transactions → Import Gmail** or **Settings → Imports & exports → Import Gmail**. Pick a month, click **Scan Gmail alerts**, and authorize the scan in Google. Review and import the entries you want to keep.

Google authorizes read-only access to the mailbox. Finch fetches up to 100 messages matching transaction terms in the selected month. The browser processes the email text and keeps the Google access token only for the scan. Finch stores confirmed transaction fields and a deduplication ID in your personal ledger. Workspaces containing Gmail imports use guided reviews, which keep email-derived records out of OpenRouter. You can disconnect Finch in your [Google Account connections](https://myaccount.google.com/connections) and delete imported entries in Finch.

A public Gmail connection requires an appropriately configured external OAuth app and Google's restricted-scope review where applicable. The public demo does not expose the Gmail connection without its own configured client. Finch's use of information from Google Workspace scopes is subject to Google's Limited Use requirements. [Gmail API scopes](https://developers.google.com/workspace/gmail/api/auth/scopes) · [Google Workspace user data policy](https://developers.google.com/workspace/workspace-api-user-data-developer-policy)

Live reviews and AI-assisted planning replies share quotas of five anonymous attempts per visitor/day, twenty authenticated attempts per account/day and one hundred globally/day. On Render, visitor identity uses the edge-provided address; on other hosts anonymous users share a quota. Counters use fixed UTC-day buckets in PostgreSQL. Failed provider attempts can consume allowance. Sign-in and registration have separate fixed-window throttles. The provider’s own account limits control spending.

## Deploy on Render

Use a Node web service connected to this repository and a durable PostgreSQL database. Set:

- Build command: `npm ci --include=dev && npm run build`
- Start command: `npm start`
- Optional HTTP health-check path: `/api/health`
- Runtime: Node 24
- Environment: `DATABASE_URL`, `APP_URL`; optionally `OPENROUTER_API_KEY` and `OPENROUTER_MODEL`

Use the database provider's connection string and required TLS parameters. Keep credentials in the host's secret environment settings. The server binds to `0.0.0.0` and the host-supplied `PORT` before any database connection is needed. The current public service uses Render's default TCP health check; `/api/health` was tested separately over HTTP. That endpoint checks process responsiveness, not database or model readiness. Confirm all three separately for a new deployment.

## Verification

```sh
npm test
npm run lint
npm run typecheck
npm run build
npx playwright install chromium
npm run test:browser
node scripts/smoke-test.mjs http://localhost:5173
```

`npm test` exercises the financial engine, import/export, agent loop with mocked provider responses, HTTP boundaries and actual auth/workspace routes. Database integration tests execute PostgreSQL SQL in PGlite (PostgreSQL in WebAssembly), not a mock SQL parser. Production uses the `pg` driver against remote PostgreSQL. The browser suite starts the production build with an unreachable test database. It covers chat, trip planning, dark mode, mobile layouts, offline reloads, rate limits, interrupted saves and a synthetic ledger of 10,000 records. [The agent evaluation](evals/README.md) runs separately with fictional ledgers and a live model.

The smoke script is read-only by default. Add `--review` to explicitly request one real model review when configured. Add `--auth` with `FINCH_SMOKE_USERNAME` and `FINCH_SMOKE_PASSWORD` for an existing test account; it signs in and revokes the new session afterward. It does not create an account. Automated provider tests use mocked responses; they do not measure model accuracy. Deployed database and provider behavior require separate smoke checks.

## Scope and source

Workspace currency settings, manual and CSV records, on-demand Gmail alerts with a configured client, and monthly schedules are supported. Direct bank and Google Pay sync, automatic payments, investment or tax advice, background polling, household sharing and password recovery are outside this version. Budgets are repeated category limits rather than historical budget snapshots. JSONB workspace replacement is deliberately simple; larger deployments would need granular mutations, pagination and a more normalized ledger.

The application is MIT licensed; third-party dependencies retain their own licenses. See [LICENSE](LICENSE).

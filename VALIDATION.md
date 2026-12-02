# Validation record

Documentation refreshed on 2 December 2026 (Asia/Calcutta) for the Next.js/Node/PostgreSQL version.

## Verified in this revision

| Check | Observed result | Scope |
| --- | --- | --- |
| `npm test` | 48 passed, 0 failed | Local automated run after the Node/PostgreSQL migration. |
| `npm run typecheck` | Passed | Application TypeScript, including the custom account UI and all finance pages. |
| `npm run lint` | Passed, 0 errors and 0 warnings | Full repository ESLint run after the release fixes. |

The final public deployment and its database/model configuration remain pending verification in this record. No deployed success, latency or accuracy result is claimed below.

## What the automated suite exercises

- Integer-paise conversion, refunds/transfers, historical balances and month boundaries.
- Confirmed bills, partial/refunded payments, ambiguous or overlapping schedules, and Unicode merchant identities.
- Validated backups and strict dates/timestamps; combined transaction filters.
- CSV quoting, dangerous spreadsheet prefixes, literal apostrophe round trips, signed imports, invalid rows, malformed quotes and duplicate reconciliation.
- Financial tool execution and non-mutating budget scenarios.
- Model/tool/result feedback with a mocked provider, bounded loops, missing-evidence answers and provider errors.
- Same-origin JSON boundaries, canonical-origin handling, streamed body limits and generic unexpected-error responses.
- Explicit provider-sharing consent for live personal reviews.
- Idempotent schema setup, owner isolation, optimistic versions and concurrent PostgreSQL quota increments.
- Actual registration/login/logout and workspace route handlers: salted hashes, opaque sessions, forged identity headers, duplicate/invalid cookies, expired sessions, production cookie attributes and auth throttling.
- Demo-only status when durable storage is not configured.

Database tests use PGlite, which executes PostgreSQL in WebAssembly in memory. This exercises SQL semantics and route integration, but does not test the production database network, TLS configuration, backup policy or host availability. Deployed persistence uses `pg` and remote PostgreSQL. Automated agent tests mock provider responses; they are not an LLM-accuracy benchmark.

## Repeatable checks

```sh
npm ci
npm test
npm run lint
npm run typecheck
npm run build
node scripts/smoke-test.mjs http://localhost:5173
```

Run the smoke script against an already-running app. For a configured public deployment:

```sh
node scripts/smoke-test.mjs https://finch-deviantecho.onrender.com
```

Use `--review` only when intentionally requesting a real provider call; it consumes an app allowance and may incur provider cost. Use `--auth` with `FINCH_SMOKE_USERNAME` and `FINCH_SMOKE_PASSWORD` for an existing synthetic test account; the script signs in and revokes that new session. Secrets must stay in the environment, never in committed commands or reports.

## Public-release checks still to record

- Public root and `/api/health` respond from the intended Render service.
- `/api/workspace` reports the intended storage and AI configuration without exposing personal data to anonymous clients.
- Account registration/login/logout work through HTTPS; a synthetic personal expense persists after reload and a new session.
- Stale workspace versions return HTTP 409; no unexpected identity-header authentication is accepted.
- A live review uses real tools over fictional data and displays the returned model/trace accurately, or guided mode is clearly labeled when intentionally unconfigured.
- Desktop and phone navigation, transaction editor, filter toolbar, import preview, bill recording, budget/goal edits and backup/restore remain usable after the final build.
- Unicode currency, minus signs, separators and ellipses render correctly in the release bundle.

Local prototype browser checks and earlier provider probes are not presented as evidence for the migrated public deployment. Add the final deployed revision, observed results and any failures here after verification.

## Boundaries

The demo dataset is fictional and its findings are intentionally constructed. Tests do not establish real-world savings, financial-loss prevention, independently judged model accuracy, universal bank-import compatibility or comprehensive security assurance. A process health response does not establish database or model readiness.

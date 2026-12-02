# Validation record

Public release verified on 2 December 2026 (Asia/Calcutta).

- Application: [finch-deviantecho.onrender.com](https://finch-deviantecho.onrender.com)
- Verified application revision: [`1c4f4255e29c7958a8e12bb7e5c76debfb52b497`](https://github.com/deviantecho/finch/commit/1c4f4255e29c7958a8e12bb7e5c76debfb52b497)
- Hosting: Render Node web service with Neon PostgreSQL
- CI: [successful GitHub Actions run](https://github.com/deviantecho/finch/actions/runs/46890919790)

Later documentation-only commits may follow this application revision; the observations below refer to the revision above.

## Verified in this revision

| Check | Observed result | Scope |
| --- | --- | --- |
| `npm test` | 48 passed, 0 failed | Local automated run after the Node/PostgreSQL migration. |
| `npm run typecheck` | Passed | Application TypeScript, including the custom account UI and all finance pages. |
| `npm run lint` | Passed, 0 errors and 0 warnings | Full repository ESLint run after the release fixes. |
| GitHub CI | Passed | Automated workflow for the linked application release. |
| Deployed API smoke | 10/10 passed | Public API boundaries and a real OpenRouter tool-based review. |
| Deployed account/persistence checks | 10/10 passed | Actual HTTPS authentication and Neon PostgreSQL persistence using synthetic accounts. |

The two deployed runs have different scopes and may exercise overlapping behavior; their counts are not presented as twenty unique scenarios. No latency benchmark or model-accuracy score is claimed.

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

## Observed public-release behavior

The public API smoke run passed all ten checks, including a real OpenRouter review over fictional data. The review executed finance tools and returned their computed results; it was not a mocked provider response or a guided-only fallback. The public workspace reports live AI availability. This is a functional smoke test, not a judgment of general model accuracy.

A separate ten-check run exercised the actual deployed account and Neon database path using two synthetic accounts. It verified production secure-cookie behavior, account isolation, an expense saved as JSONB and read back after logout and a new login, HTTP 409 for a stale workspace version, HTTP 400 when required personal-review consent was omitted, and rejection of revoked sessions. Both synthetic accounts and their test data were cleaned up afterward.

These checks establish that the process, authentication, database and provider paths worked during verification. They do not rely solely on the process-health endpoint and do not guarantee future availability.

## Browser and layout checks

The migrated local interface was inspected at a 1,440 px desktop width and a 390 px phone width. Responsive navigation and layout were checked, and adding/deleting an expense was exercised. Earlier text-encoding problems were corrected.

The public application was inspected through its rendered DOM: the page loaded, currency and separator characters were correct, and live AI availability was displayed. No final public screenshot was retained. The public browser observations are not represented as a complete visual regression test or as a fresh end-to-end recheck of every import, backup and editing workflow.

## Hosting behavior

This is a public demo on Render's free web-service plan in Singapore. Render documents that it sleeps after 15 minutes without incoming traffic and usually takes about one minute to restart on the next request. A cold start should not be confused with an application failure. The finance records are persisted separately in Neon PostgreSQL. [Render free-service documentation](https://render.com/docs/free#spinning-down-on-idle).

The service uses Render's default TCP health check. The HTTP `/api/health` endpoint was verified separately during the API smoke run.

## Boundaries

The demo dataset is fictional and its findings are intentionally constructed. Tests do not establish real-world savings, financial-loss prevention, independently judged model accuracy, universal bank-import compatibility or comprehensive security assurance. A process health response does not establish database or model readiness.

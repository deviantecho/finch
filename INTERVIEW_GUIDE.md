# Finch interview guide

## The problem in one sentence

“I wanted one place to understand my spending, keep recurring bills visible, and investigate changes without asking a model to invent the arithmetic.”

Start with this everyday pain point. The useful outcome is an explainable monthly review and an editable plan, not autonomous control of someone's money.

## A two-minute demo

Open the [public demo](https://finch-deviantecho.onrender.com) ahead of the interview: Render’s free web service sleeps after 15 idle minutes and may need about a minute to wake. [Hosting behavior](https://render.com/docs/free#spinning-down-on-idle).

1. Open the fictional November 2026 workspace. Show the recorded balance, income/spending chart and recent transactions. Explain that the balance comes from entered records, not a bank connection.
2. Open **Money review**. Ask “What changed in my spending, and what should I check first?” Run the review and point out whether the result is **live** or **guided**.
3. Read the investigation trail. Open supporting transactions for a finding. The demo deliberately contains ambiguous and duplicate-looking records; do not present them as confirmed fraud or real savings.
4. Ask “What changes if my food budget is ₹6,000?” Explain that the simulation is a preview, then show where a person edits the budget.
5. Show CSV preview and repeat-import deduplication using a small synthetic file. Explain that identical genuine purchases may require manual review.
6. Open a separate personal workspace. Describe account-scoped PostgreSQL records and how a version conflict prevents one tab from overwriting another.

If live AI is unavailable or quota-limited, say so and demonstrate the labeled deterministic checks. Do not present a guided result or a previously saved response as a fresh model run.

## Explain the architecture

**Frontend:** React/TypeScript in Next.js, Recharts, and a custom responsive charcoal/copper interface. Demo data is browser-local; personal data goes through the API.

**Backend:** Node route handlers validate requests, authenticate opaque session cookies and derive the workspace owner server-side. PostgreSQL holds users, hashed sessions, JSONB workspace state, versions and quota counters.

**Agent:** a pretrained model receives a question and five read-only tool definitions. The first request asks for a summary. Later turns choose relevant investigations, receive computed results, then produce an explanation. The server requires a successful summary for the requested month and limits the number of turns and calls.

**Finance engine:** amounts use integer paise. Refunds reduce expenses; internal transfers do not count as income or spending. Bills use deterministic matching, and budget simulations operate on a copy.

**Deployment:** a standalone Next.js Node server on Render with Neon PostgreSQL and server-side model credentials. Public API checks, a real tool-based review, and account/persistence checks passed for revision `1c4f425`. [GitHub CI passed](https://github.com/deviantecho/finch/actions/runs/46890919790); the [validation record](VALIDATION.md) distinguishes those checks from model-accuracy evaluation.

## Questions worth preparing for

| Question | A concrete answer |
| --- | --- |
| Why an agent instead of a chatbot? | Different questions require different evidence. The model selects tools, receives their results and decides what to inspect next. A single fixed prompt would not provide the same explicit execution trail. |
| Why not let the model add up transactions? | Monetary totals are deterministic code, testable in integer paise. The model explains computed evidence. |
| Why does the agent not change budgets itself? | A proposed plan and a saved record have different consequences. The tools only preview; a person controls mutations through the UI. |
| Is this RAG? | It is primarily structured tool use over a ledger, not a vector-search document pipeline. There is no vector database in this version. |
| Did you train an LLM? | No. Finch orchestrates a pretrained provider model and adds domain tools, validation, persistence and product workflows. |
| What prevents one account reading another? | Server-side session lookup determines the owner, and each workspace query is scoped to that owner. The API ignores client identity headers. |
| What if two tabs save together? | The update includes a version. Only the matching version is updated; a stale write gets HTTP 409 and a reload message. |
| What if the provider fails? | The API returns an error without pretending the review succeeded. A missing provider configuration instead selects an explicitly labeled guided mode. |
| What limits cost? | PostgreSQL-backed daily quotas, bounded turns/tool calls, token caps and timeouts. A provider-account spending cap is separate. |
| Can merchant text inject instructions? | It is labeled untrusted, and all exposed tools are read-only with validated arguments. These controls reduce impact; they do not prove the model is immune to prompt injection. |
| What would you change at larger scale? | Normalize ledger records, add pagination and granular writes, improve observability and recovery, and evaluate model explanations against independently reviewed cases. |

## Defensible résumé bullets

The deployed release is verified. Use these bullets with the linked live demo and source repository:

- Built and deployed Finch, a full-stack agentic finance workspace using Next.js, TypeScript and PostgreSQL, with expense imports, recurring-bill reconciliation, budgets and account-scoped persistence.
- Implemented a bounded LLM tool-calling workflow for spending investigation and budget simulation, backed by deterministic integer-money calculations, transaction evidence and visible execution traces.
- Added salted password hashing, opaque session authentication, optimistic concurrency, persisted quotas and integration tests covering ledger correctness, import reconciliation and failure paths.

The documented automated run passed 48 tests; the deployed API and account/persistence runs each passed ten checks. Explain their scope if quoting those counts. Synthetic demo cases do not establish model accuracy, user savings, prevented losses or production adoption.

## Explain your implementation

Be ready to walk through the finance engine, agent loop, account boundaries and product decisions. Distinguish Finch's application implementation from the open-source libraries it uses: Next.js handles the framework, Recharts draws charts, `pg` connects to PostgreSQL, and the provider supplies the pretrained model. Explain what you built around those capabilities and how you tested it.

## Limitations to own

Bill matching is heuristic and source records can be incomplete. The model's prose may be wrong even when tool totals are correct. Authentication has no password recovery. INR and monthly bills are the supported scope. Goal progress is separate bookkeeping. No bank synchronization, autonomous transfers or background bank polling exists. Testing covers specific scenarios; it is neither a comprehensive security audit nor proof of real-world financial outcomes.

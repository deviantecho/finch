# Finch interview guide

## The problem in one sentence

“I wanted one place to understand my spending, keep recurring bills visible, and investigate changes without asking a model to invent the arithmetic.”

Start with this everyday pain point. The useful outcome is an explainable monthly review and an editable plan, not autonomous control of someone's money.

## A two-minute demo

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

**Deployment:** a standalone Next.js Node server on Render with PostgreSQL and server-side model credentials. Check the current [validation record](VALIDATION.md) before claiming the public deployment has been verified.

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

Use the deployment wording only after the live release is verified.

- Built Finch, a full-stack agentic finance workspace using Next.js, TypeScript and PostgreSQL, with expense imports, recurring-bill reconciliation, budgets and account-scoped persistence.
- Implemented a bounded LLM tool-calling workflow for spending investigation and budget simulation, backed by deterministic integer-money calculations, transaction evidence and visible execution traces.
- Added salted password hashing, opaque session authentication, optimistic concurrency, persisted quotas and integration tests covering ledger correctness, import reconciliation and failure paths.

After release verification, the first bullet may begin “Built and deployed.” Add only test counts and measurements from a current run. Synthetic demo cases do not establish model accuracy, user savings, prevented losses or production adoption.

## Be precise about authorship

The current application uses standard open-source packages and application code developed and reworked for Finch. Earlier prototyping explored an expense-tracker foundation; the retained release replaced those functions and deployment scaffolding. Do not claim every dependency was written from scratch or that the project has independently certified clean-room provenance. Be ready to explain the current code and the decisions you made.

## Limitations to own

Bill matching is heuristic and source records can be incomplete. The model's prose may be wrong even when tool totals are correct. Authentication has no password recovery. INR and monthly bills are the supported scope. Goal progress is separate bookkeeping. No bank synchronization, autonomous transfers or background bank polling exists. Testing covers specific scenarios; it is neither a comprehensive security audit nor proof of real-world financial outcomes.

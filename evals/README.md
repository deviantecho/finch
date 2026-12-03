# Finch agent evaluation

The evaluation checks the questions Finch is built to answer. It covers recorded balances and refunds, month comparisons, recurring bills, merchant totals, budget scenarios, and what the agent does when the ledger cannot establish an answer.

## Reproduce the evaluation

Use Node.js 24 and set `OPENROUTER_API_KEY` in the shell or an ignored `.env.local`. The default model is Gemini 3 Flash Preview. Both versions in a comparison use the same configured model.

```sh
# Validate the fictional datasets and question definitions without calling a model.
node evals/run.mjs

# Pair each question and repeat with the original Finch revision.
git worktree add --detach ../finch-baseline cb992dd210271cb7554bdcc9ac6067ebd7531c1f
node --env-file=.env.local evals/run.mjs --live --baseline ../finch-baseline --out ../finch-eval.json
```

The runner calls Finch's application agent and OpenRouter. A fixture sets the date to 3 December 2026 in Asia/Kolkata so that tests involving scheduled entries are reproducible. The benchmark omits Render cold starts, browser rendering and database requests. Use `--suite development --repeats 1` for the ten pilot questions. Without `--baseline`, the runner evaluates the current checkout alone.

The JSON output contains each answer, successful tool calls, scoring checks, review latency and provider-reported usage. The runner also journals completed trials and can resume from a partial JSON result with the same options. Live runs incur provider usage and stop scheduling requests at the configured `--max-usd` threshold. Provider requests already in flight may still be billed.

## How scoring works

A task passes only if the answer contains the required facts, avoids the unsupported claims specified for that case, obtains the designated evidence when necessary and leaves the ledger unchanged. Expected amounts are calculated from the fictional fixture rows and stored as constants. The grader accepts common currency formats and uses case-specific checks for statements such as whether a duplicate has been confirmed. It also verifies tool names and arguments against successful tool results. The [cases](cases.mjs) and [grader](score.mjs) are readable alongside the runner.

Answer checks and tool checks are reported separately because a correct-sounding answer can use different evidence from the one required in a case. Finch errors count as failed trials. The runner respects provider retry windows for temporary in-flight budget rejections and records those interruptions separately. Latency and provider cost use matched trials where both versions answered. Cost comes from OpenRouter's response accounting and reflects the model requests for the review.

[Agent evaluation design](https://www.anthropic.com/research/demystifying-evals-for-ai-agents) · [OpenRouter response accounting](https://learn.openrouter.ai/courses/first-request/read-the-response)

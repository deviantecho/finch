# Finch agent evaluation

The evaluation checks the questions Finch is built to answer. It covers recorded balances and refunds, month comparisons, recurring bills, merchant totals, budget scenarios, and what the agent does when the ledger cannot establish an answer.

## Results on 3 December 2026

The original revision ([cb992dd](https://github.com/deviantecho/finch/commit/cb992dd210271cb7554bdcc9ac6067ebd7531c1f)) forced an extra model request for the first summary. The revised agent ([20d34f8](https://github.com/deviantecho/finch/commit/20d34f870d809dd5f5171b0c4832930e4dbfe50e)) supplies that summary up front and computes exact merchant totals, net bill matches, month changes and budget scenarios in application code.

| Gemini 3 Flash Preview | Original | Revised |
| --- | ---: | ---: |
| Tasks passing the rubric across 11 comparable cases | 7/11 | 11/11 |
| Median review latency across 7 pairs where both answered | 6.73 s | 2.82 s |
| Mean model requests across those 7 pairs | 2.86 | 1.57 |
| Mean input tokens across those 7 pairs | 6,757 | 2,339 |
| Mean model cost across those 7 pairs | $0.00442 | $0.00153 |

The four original failures hit Finch's investigation limit. On the seven matched answers, median latency fell 58% and mean provider charges fell 65%. OpenRouter exhausted its paid credits before the planned 24 cases and repeats finished. The comparison includes every completed pair before the credit interruption and reports infrastructure interruptions separately. This is a small application benchmark on fictional ledgers.

A separate run exercised all 24 scenarios on the free ERNIE 5.5 Flash Preview route. Nine of ten returned answers passed, and the provider rejected the other fourteen reviews with rate limits. The revised merchant tool correctly summed all 55 QuickRide entries in a case that exceeded the receipt sample size. An automated regression also checks exact totals at the 10,000-transaction workspace limit.

A local Qwen3-4B Q4_K_M run using llama.cpp b12957 on an RTX 4050 completed the suite with 0/24 task passes. The server answered simple control prompts, but the quantized setup frequently gave incorrect amounts or emitted tool requests as text. This result covers the tested local configuration. The main comparison and the deployed agent use Gemini 3 Flash Preview.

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

For a local compatibility run, start llama.cpp on loopback with Jinja tool parsing and reasoning off. Set the model alias to `qwen3-4b-q4`. The local route reports token counts without provider charges. [Qwen3-4B model files](https://huggingface.co/Qwen/Qwen3-4B-GGUF) · [llama.cpp tool calling](https://github.com/ggml-org/llama.cpp/blob/master/docs/function-calling.md)

```sh
node evals/run.mjs --live --local-port 11438 --model qwen3-4b-q4 --repeats 1 --out ../finch-eval-local.json
```

The JSON output contains each answer, successful tool calls, scoring checks, review latency and provider-reported usage. The runner also journals completed trials and can resume from a partial JSON result with the same options. Live runs incur provider usage and stop scheduling requests at the configured `--max-usd` threshold. Provider requests already in flight may still be billed.

## How scoring works

A task passes only if the answer contains the required facts, avoids the unsupported claims specified for that case, obtains the designated evidence when necessary and leaves the ledger unchanged. Expected amounts are calculated from the fictional fixture rows and stored as constants. The grader accepts common currency formats and uses case-specific checks for statements such as whether a duplicate has been confirmed. It also verifies tool names and arguments against successful tool results. The [cases](cases.mjs) and [grader](score.mjs) are readable alongside the runner.

Answer checks and tool checks are reported separately because a correct-sounding answer can use different evidence from the one required in a case. Finch errors count as failed trials. The runner respects provider retry windows for temporary in-flight budget rejections and records those interruptions separately. Latency and provider cost use matched trials where both versions answered. Cost comes from OpenRouter's response accounting and reflects the model requests for the review.

[Agent evaluation design](https://www.anthropic.com/research/demystifying-evals-for-ai-agents) · [OpenRouter response accounting](https://learn.openrouter.ai/courses/first-request/read-the-response)

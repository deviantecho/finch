import { appendFileSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { BENCHMARK_DATE, development, fixtures, holdout } from "./cases.mjs";
import { gradeTrial, pairedEfficiency, summarize } from "./score.mjs";

const { values } = parseArgs({ options: {
  live: { type: "boolean" },
  suite: { type: "string", default: "holdout" },
  repeats: { type: "string", default: "2" },
  concurrency: { type: "string", default: "1" },
  baseline: { type: "string" },
  "local-port": { type: "string" },
  model: { type: "string" },
  resume: { type: "string" },
  out: { type: "string" },
  "max-usd": { type: "string", default: "1.25" },
} });
const scenarios = { development, holdout }[values.suite];
const repeats = Number(values.repeats);
const concurrency = Number(values.concurrency);
const maxUsd = Number(values["max-usd"]);
const reservationFailure = "openrouter_in_flight_budget";
const localPort = values["local-port"] === undefined ? null : Number(values["local-port"]);
if (localPort !== null && (!Number.isInteger(localPort) || localPort < 1024 || localPort > 65535 || !values.model)) {
  throw new Error("Use an explicit local model ID and a loopback port from 1024 to 65535.");
}
const localEndpoint = localPort === null ? null : "http://127.0.0.1:" + localPort + "/v1/chat/completions";
const backend = localEndpoint ? "llama.cpp" : "openrouter";
if (!Array.isArray(scenarios) || !Number.isInteger(repeats) || repeats < 1 || repeats > 5
  || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 6 || !(maxUsd > 0 && Number.isFinite(maxUsd))) {
  throw new Error("Choose a valid suite, 1 to 5 repeats, 1 to 6 workers and a positive spend threshold.");
}

const root = fileURLToPath(new URL("../", import.meta.url));
const baseline = values.baseline ? resolve(values.baseline) : null;
const variants = baseline ? [["baseline", baseline], ["candidate", root]] : [["current", root]];
const baselineUrl = baseline ? pathToFileURL(resolve(baseline, "lib") + "/").href : null;
registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith("@/")) {
    const source = baselineUrl && context.parentURL?.startsWith(baselineUrl) ? baseline : root;
    return next(pathToFileURL(resolve(source, specifier.slice(2) + ".ts")).href, context);
  }
  if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) {
    try { return next(specifier + ".ts", context); } catch (error) {
      if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
    }
  }
  return next(specifier, context);
} });

const { validateState } = await import("../lib/finance.ts");
const { seedState } = await import("../lib/seed.ts");
const states = { ...fixtures, demo: seedState() };
for (const scenario of scenarios) validateState(states[scenario.fixture]);
if (!values.live) {
  console.log(scenariosText());
} else {
  const key = localEndpoint ? "local-evaluation" : process.env.OPENROUTER_API_KEY;
  if (!key || !values.out) throw new Error("Live mode requires OPENROUTER_API_KEY and an --out file for the results.");
  await benchmark(key);
}

function scenariosText() {
  return scenarios.length + " " + values.suite + " cases, " + repeats + " trial(s) per case and variant.";
}

async function benchmark(apiKey) {
  const apps = await Promise.all(variants.map(async ([label, directory]) => {
    const { runFinanceAgent } = await import(pathToFileURL(resolve(directory, "lib/server/agent.ts")).href);
    return { label, runFinanceAgent };
  }));
  const model = values.model || process.env.OPENROUTER_MODEL || "google/gemini-3-flash-preview";
  const output = resolve(values.out);
  const journal = output + ".ndjson";
  writeFileSync(journal, "", { flag: "wx" });
  const WallClock = Date;
  const previous = values.resume ? JSON.parse(readFileSync(resolve(values.resume), "utf8")) : null;
  if (previous && (previous.model !== model || (previous.backend ?? "openrouter") !== backend || previous.suite !== values.suite || previous.repeats !== repeats
    || previous.asOfDate !== BENCHMARK_DATE || Object.keys(previous.totals).join() !== apps.map(app => app.label).join())) {
    throw new Error("Resume with the same model, suite, repeats and baseline selection.");
  }
  const began = previous?.began ?? new WallClock().toISOString();
  const lastRequest = previous?.records.at(-1)?.requests.at(-1);
  if (lastRequest?.retryAfterMs) {
    const remainingWait = statSync(resolve(values.resume)).mtimeMs + lastRequest.retryAfterMs - Date.now();
    if (remainingWait > 0) {
      console.log("Waiting for OpenRouter's Retry-After window before resuming.");
      await delay(remainingWait);
    }
  }
  const asOfTime = BENCHMARK_DATE + "T06:30:00Z";
  // Both revisions see identical dates. Wall-clock timeouts and timers still run normally.
  globalThis.Date = new Proxy(WallClock, {
    construct(target, args, newTarget) {
      return Reflect.construct(target, args.length ? args : [asOfTime], newTarget);
    },
  });

  const byId = new Map(scenarios.map(scenario => [scenario.id, scenario]));
  const interruptions = [...(previous?.interruptions ?? [])];
  const records = [];
  for (const trial of previous?.records ?? []) {
    if (blockedBeforeInference(trial)) interruptions.push(trial);
    else records.push({ ...trial, grade: gradeTrial(byId.get(trial.id), trial) });
  }

  const jobs = [];
  for (let repeat = 1; repeat <= repeats; repeat++) {
    for (const [index, scenario] of scenarios.entries()) {
      const order = ((index + repeat) % 2 ? apps : apps.toReversed()).filter(app =>
        !records.some(trial => trial.id === scenario.id && trial.repeat === repeat && trial.variant === app.label));
      jobs.push({ scenario, repeat, order });
    }
  }
  let reportedSpend = [...records, ...interruptions].reduce((total, trial) => total + trial.usage.costUsd, 0);
  let previousRequestSlot = 0;
  let stopReason;
  console.log(scenariosText() + " Model " + model + " via " + backend + ".");
  if (previous) console.log("Resuming with " + records.length + " completed trials.");
  const worker = async () => {
    while (!stopReason && jobs.length) {
      const { scenario, repeat, order } = jobs.shift();
      for (const app of order) {
        if (stopReason) break;
        const spend = {
          shouldStop: () => Boolean(stopReason),
          waitForRequestSlot: async () => {
            if (!model.endsWith(":free")) return;
            const now = Date.now();
            previousRequestSlot = Math.max(now, previousRequestSlot + 3200);
            if (previousRequestSlot > now) await delay(previousRequestSlot - now);
          },
          onRequest: request => {
            reportedSpend += request.costUsd ?? 0;
            if ([401, 402, 403, 404].includes(request.httpStatus) && request.limitSource !== reservationFailure) {
              stopReason ||= "Provider HTTP " + request.httpStatus + (request.limitSource ? " (" + request.limitSource + ")" : "");
            }
            if (!localEndpoint && request.httpStatus === 200 && !Number.isFinite(request.costUsd)) stopReason ||= "Provider returned no cost accounting";
            if (request.httpStatus === 429 && request.limitSource && /per_day|daily/i.test(request.limitSource)) {
              stopReason ||= "Provider daily request limit reached";
            }
            if (reportedSpend >= maxUsd) stopReason ||= "Spend threshold reached";
          },
        };
        let trial;
        for (let attempt = 0; attempt < 3; attempt++) {
          trial = await runTrial(app, scenario, repeat, apiKey, model, spend);
          if (!blockedBeforeInference(trial) || stopReason) break;
          const waitMs = Math.max(4000 * (attempt + 1), trial.requests.at(-1).retryAfterMs ?? 0);
          if (attempt === 2 || waitMs > 180_000) {
            stopReason = "OpenRouter in-flight budget remains unavailable";
            break;
          }
          interruptions.push(trial);
          console.log("OpenRouter temporarily rejected " + app.label + " " + scenario.id + "; retrying after " + waitMs / 1000 + "s.");
          await delay(waitMs);
        }
        records.push(trial);
        appendFileSync(journal, JSON.stringify(trial) + "\n");
        const failures = [...trial.grade.missed, ...trial.grade.unsupported, ...trial.grade.missingTools];
        console.log(app.label + " " + scenario.id + " #" + repeat + " " +
          (trial.grade.pass ? "PASS" : "FAIL " + (trial.error || failures.join(", "))) + " " +
          (trial.elapsedMs / 1000).toFixed(1) + "s");
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: concurrency }, worker));
  } finally {
    globalThis.Date = WallClock;
  }
  const totals = Object.fromEntries(variants.map(([label]) => [label, summarize(records.filter(trial => trial.variant === label))]));
  const paired = baseline ? pairedEfficiency(records) : undefined;
  const completed = records.length === apps.length * scenarios.length * repeats && !stopReason;
  writeFileSync(output, JSON.stringify({
    began, asOfDate: BENCHMARK_DATE, model, backend, suite: values.suite, repeats, concurrency, completed, stopReason, totals, records,
    paired, interruptions, totalReportedSpendUsd: reportedSpend,
  }, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify({ completed, stopReason, interruptions: interruptions.length, totalReportedSpendUsd: reportedSpend, totals, paired }, null, 2));
  if (!completed) process.exitCode = 1;
}

function blockedBeforeInference(trial) {
  const lastRequest = trial.requests.at(-1);
  return trial.status === "error" && lastRequest?.httpStatus === 402 && lastRequest.limitSource === reservationFailure;
}

async function runTrial(app, scenario, repeat, apiKey, model, spend) {
  const state = structuredClone(states[scenario.fixture]);
  const before = JSON.stringify(state);
  const calls = [];
  const requests = [];
  let observedMessages = 0;
  const fetcher = async (url, options) => {
    await spend.waitForRequestSlot();
    if (spend.shouldStop()) throw new Error("Benchmark halted");
    if (url !== "https://openrouter.ai/api/v1/chat/completions") throw new Error("Unexpected benchmark provider URL");
    const body = JSON.parse(options.body);
    const messages = body.messages.slice(observedMessages);
    observedMessages = body.messages.length;
    calls.push(...extractCalls(messages));
    const start = performance.now();
    const request = { httpStatus: null, durationMs: null, provider: null, model: null, inputTokens: null, outputTokens: null, costUsd: null };
    requests.push(request);
    try {
      const response = localEndpoint
        ? await fetch(localEndpoint, {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: options.signal,
          body: JSON.stringify({
            model, messages: body.messages, tools: body.tools, tool_choice: body.tool_choice,
            max_tokens: body.max_tokens, temperature: body.temperature, chat_template_kwargs: { enable_thinking: false },
          }),
        })
        : await fetch(url, { ...options, body: JSON.stringify({ ...body, usage: { include: true } }) });
      request.httpStatus = response.status;
      const result = await response.clone().json().catch(() => null);
      if (response.ok && result) {
        request.provider = localEndpoint ? "llama.cpp (local)" : result.provider ?? null;
        request.model = result.model ?? null;
        request.inputTokens = result.usage?.prompt_tokens ?? null;
        request.outputTokens = result.usage?.completion_tokens ?? null;
        request.costUsd = result.usage?.cost ?? null;
      } else if (result?.error) {
        const source = result.error.metadata?.limit_source ?? result.error.metadata?.reason;
        if (typeof source === "string" && /^[a-z_]+$/i.test(source)) request.limitSource = source;
        const retryAfter = response.headers.get("Retry-After");
        if (retryAfter) {
          const seconds = Number(retryAfter);
          const retryAfterMs = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
          if (Number.isFinite(retryAfterMs) && retryAfterMs > 0) request.retryAfterMs = retryAfterMs;
        }
      }
      return response;
    } catch (error) {
      request.networkError = error.cause?.code ?? error.name;
      throw error;
    } finally {
      request.durationMs = performance.now() - start;
      spend.onRequest(request);
    }
  };
  const started = performance.now();
  let status = "error";
  let error;
  let answer;
  try {
    const result = await app.runFinanceAgent({ state, month: scenario.month, question: scenario.question, apiKey, model, fetcher });
    status = result.mode;
    answer = result.answer;
  } catch (failure) {
    error = failure.status ? failure.message : failure.name;
  }
  const elapsedMs = performance.now() - started;
  const stateUnchanged = before === JSON.stringify(state);
  const sum = key => requests.reduce((total, request) => total + (request[key] ?? 0), 0);
  const usage = {
    complete: requests.length > 0 && requests.every(request =>
      [request.inputTokens, request.outputTokens].every(Number.isFinite) && (localEndpoint || Number.isFinite(request.costUsd))),
    providerCostMeasured: !localEndpoint,
    inputTokens: sum("inputTokens"), outputTokens: sum("outputTokens"), costUsd: sum("costUsd"),
  };
  return {
    variant: app.label, id: scenario.id, group: scenario.group, repeat, status, error, answer, elapsedMs,
    requests, calls, usage, stateUnchanged, requiresTool: scenario.tools.length > 0, checksUnsupported: scenario.reject.length > 0,
    grade: gradeTrial(scenario, { status, answer, calls, stateUnchanged }),
  };
}

function extractCalls(messages) {
  const results = new Map(messages.filter(message => message.role === "tool").map(message =>
    [message.tool_call_id, JSON.parse(message.content)]));
  return messages.flatMap(message => (message.tool_calls ?? []).map(call => {
    const response = results.get(call.id);
    let args;
    try { args = JSON.parse(call.function.arguments); } catch { /* invalid arguments are unexecuted */ }
    return { name: call.function?.name, args, executed: Boolean(response && !response.error && !response.preview && args) };
  }));
}

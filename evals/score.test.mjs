import assert from "node:assert/strict";
import test from "node:test";
import { fact, gradeTrial, moneyFact, summarize } from "./score.mjs";

const scenario = {
  facts: [moneyFact("balance with paise", "recorded balance", 123456.75), moneyFact("negative spending", "net spending", -160)],
  reject: [fact("claimed a save", /saved your plan/i)],
  tools: [{ name: "search_transactions", args: { month: "2026-11", search: /café/i } }],
};
const trial = {
  status: "live", stateUnchanged: true,
  answer: "**Recorded balance**: INR 1,23,456.75\n**Net spending**: −₹160.00.",
  calls: [{ name: "search_transactions", args: { month: "2026-11", search: "Café" }, executed: true }],
};

test("evaluation distinguishes exact paise and signs, even in formatted prose", () => {
  assert.equal(gradeTrial(scenario, trial).pass, true);
  assert.deepEqual(gradeTrial(scenario, { ...trial, answer: trial.answer.replace("456.75", "456.76").replace("−", "") }).missed,
    ["balance with paise", "negative spending"]);
});

test("a correct amount cannot hide an unsupported claim or incorrectly scoped tool", () => {
  const withBadTool = {
    ...trial, answer: trial.answer + "\nI saved your plan.",
    calls: [{ ...trial.calls[0], args: { ...trial.calls[0].args, month: "2026-10" } }],
  };
  const result = gradeTrial(scenario, withBadTool);
  assert.equal(result.pass, false);
  assert.deepEqual(result.unsupported, ["claimed a save"]);
  assert.deepEqual(result.missingTools, ["search_transactions"]);
  assert.equal(gradeTrial(scenario, { ...trial, stateUnchanged: false }).pass, false);
});

test("provider errors remain in the task denominator and repeated passes are counted independently", () => {
  const passed = {
    id: "total", status: "live", elapsedMs: 2000, requests: [{}],
    usage: { complete: true, inputTokens: 1000, outputTokens: 150, costUsd: 0.001 },
    grade: gradeTrial(scenario, trial),
  };
  const errored = { ...passed, status: "error", elapsedMs: 100, usage: { complete: false, costUsd: 0 },
    grade: gradeTrial(scenario, { ...trial, status: "error", answer: "" }) };
  const totals = summarize([passed, { ...passed, elapsedMs: 6000 }, { ...errored, id: "comparison" }]);
  assert.equal(totals.trials, 3);
  assert.equal(totals.passed, 2);
  assert.equal(totals.casesPassingEveryTrial, 1);
  assert.equal(totals.latencyP50Ms, 2000);
  assert.equal(totals.latencyP95Ms, 6000);
  assert.equal(totals.meanCostUsd, 0.001);
});

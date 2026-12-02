import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Use Node's built-in TS stripping; resolve the same project aliases as Next.
registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith("@/")) return next(new URL(`../../${specifier.slice(2)}.ts`, import.meta.url).href, context);
  if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) {
    try { return next(`${specifier}.ts`, context); } catch { /* standard resolution reports final error */ }
  }
  return next(specifier, context);
} });

const { executeFinanceTool, runFinanceAgent } = await import("./agent.ts");
const { emptyState } = await import("../finance.ts");
const state = emptyState();
state.transactions = [
  { id: "income", type: "income", amount: 100000, category: "salary", description: "Stipend", date: "2026-11-01", createdAt: "2026-11-01T00:00:00Z" },
  { id: "expense", type: "expense", amount: 20000, category: "food", description: "Groceries", date: "2026-11-02", createdAt: "2026-11-02T00:00:00Z" },
  { id: "refund", type: "refund", amount: 5000, category: "food", description: "Grocery refund", date: "2026-11-03", createdAt: "2026-11-03T00:00:00Z" },
  { id: "transfer", type: "transfer", amount: 50000, category: "other", description: "Own account", date: "2026-11-03", createdAt: "2026-11-03T00:00:00Z" },
];
state.budgets = [{ id: "food-budget", category: "food", limit: 30000 }];
const call = (name, args, id = "call-1") => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });
const reply = message => Response.json({ choices: [{ message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }] });

test("summary tool uses verified ledger calculations and excludes transfers", () => {
  const { data } = executeFinanceTool("get_financial_summary", { month: "2026-11" }, state);
  assert.equal(data.expense.paise, 15000);
  assert.equal(data.balance.paise, 85000);
  assert.equal(data.income.formatted, "₹1,000");
});

test("budget scenario computes a preview without mutating original state", () => {
  const before = JSON.stringify(state);
  const { data } = executeFinanceTool("simulate_budget", { month: "2026-11", category: "food", newLimitPaise: 25000 }, state);
  assert.equal(data.saved, false);
  assert.equal(data.remainingBudget, "₹100");
  assert.equal(JSON.stringify(state), before);
  assert.throws(() => executeFinanceTool("simulate_budget", { month: "2026-11", category: "food", newLimitPaise: -1 }, state));
});

test("unknown tools and invalid months fail closed", () => {
  assert.throws(() => executeFinanceTool("delete_transactions", { month: "2026-11" }, state));
  assert.throws(() => executeFinanceTool("get_financial_summary", { month: "2026-13" }, state));
});

test("agent executes tool calls and sends real evidence back to model", async () => {
  const requests = [];
  const responses = [
    reply({ role: "assistant", content: null, tool_calls: [call("get_financial_summary", { month: "2026-11" })] }),
    reply({ role: "assistant", content: null, tool_calls: [call("search_transactions", { month: "2026-11", category: "food" }, "call-2")] }),
    reply({ role: "assistant", content: "Your net food spending is ₹150. Review your grocery receipts." }),
  ];
  const result = await runFinanceAgent({ state, month: "2026-11", question: "Review food spending", apiKey: "test-key", fetcher: async (_url, options) => { requests.push(JSON.parse(options.body)); return responses.shift(); } });
  assert.equal(result.mode, "live");
  assert.equal(result.steps.length, 2);
  assert.equal(result.computedSummary.expense, 15000);
  assert.equal(requests[0].tool_choice.function.name, "get_financial_summary");
  const evidence = JSON.parse(requests[2].messages.find(m => m.tool_call_id === "call-2").content);
  assert.equal(evidence.totalMatches, 2);
  assert.equal(evidence.transactions[0].id, "refund");
});

test("provider errors never masquerade as a live review", async () => {
  await assert.rejects(runFinanceAgent({ state, month: "2026-11", question: "Review", apiKey: "test-key", fetcher: async () => new Response("provider detail containing sensitive content", { status: 401 }) }), error => error.status === 503 && !error.message.includes("sensitive"));
});

test("a tool-free answer is rejected as unverified", async () => {
  await assert.rejects(runFinanceAgent({ state, month: "2026-11", question: "Review", apiKey: "test-key", fetcher: async () => reply({ role: "assistant", content: "Everything looks great" }) }), error => error.status === 502);
});

test("tool loop is bounded even if the model keeps requesting tools", async () => {
  let calls = 0;
  await assert.rejects(runFinanceAgent({ state, month: "2026-11", question: "Review", apiKey: "test-key", fetcher: async () => { calls++; return reply({ role: "assistant", tool_calls: [call("get_financial_summary", { month: "2026-11" }, `call-${calls}`)] }); } }), error => error.status === 502);
  assert.equal(calls, 5);
});

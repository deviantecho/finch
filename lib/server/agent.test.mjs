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

const { runFinanceAgent } = await import("./agent.ts");
const { executeFinanceTool } = await import("./finance-tools.ts");
const { emptyState, validateState } = await import("../finance.ts");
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
  assert.equal(data.netSpending, "₹150");
  assert.equal(data.recordedClosingBalance, "₹850");
  assert.equal(data.income, "₹1,000");
  assert.equal(data.categoryNetSpending.food, "₹150");
});

test("budget scenario computes a preview without mutating original state", () => {
  const before = JSON.stringify(state);
  const { data } = executeFinanceTool("simulate_budget", { month: "2026-11", category: "food", newLimitPaise: 25000 }, state);
  assert.equal(data.saved, false);
  assert.equal(data.remainingBudget, "₹100");
  const zero = executeFinanceTool("simulate_budget", { month: "2026-11", category: "food", newLimitPaise: 0 }, state).data;
  assert.equal(zero.categoryOverBy, "₹150");
  assert.equal(JSON.stringify(state), before);
  assert.throws(() => executeFinanceTool("simulate_budget", { month: "2026-11", category: "food", newLimitPaise: -1 }, state));
});

test("agent tools disclose denomination and use the workspace minor unit in scenarios", () => {
  const workspace = { ...state, currency: "JPY" };
  const summary = executeFinanceTool("get_financial_summary", { month: "2026-11" }, workspace).data;
  assert.equal(summary.currency, "JPY");
  assert.equal(summary.minorUnitsPerUnit, 1);
  assert.equal(summary.recordedClosingBalance, "¥85,000");
  assert.equal(summary.budgetGuidance.categories[0].monthlyLimit, "¥30,000");
  const args = { month: "2026-11", category: "food", newLimitMinor: 25000 };
  const result = executeFinanceTool("simulate_budget", args, workspace).data;
  assert.equal(result.proposedLimit, "¥25,000");
  assert.equal(result.categoryHeadroom, "¥10,000");
  assert.throws(() => executeFinanceTool("simulate_budget", { ...args, newLimitMinor: undefined, newLimitPaise: 25000 }, workspace));
  assert.equal(workspace.budgets[0].limit, 30000);
});

test("unknown tools and invalid months fail closed", () => {
  assert.throws(() => executeFinanceTool("delete_transactions", { month: "2026-11" }, state));
  assert.throws(() => executeFinanceTool("get_financial_summary", { month: "2026-13" }, state));
});

test("agent executes tool calls and sends real evidence back to model", async () => {
  const requests = [];
  const responses = [
    reply({ role: "assistant", content: null, tool_calls: [call("search_transactions", { month: "2026-11", category: "food" }, "call-2")] }),
    reply({ role: "assistant", content: "Your net food spending is ₹150. Review your grocery receipts." }),
  ];
  const result = await runFinanceAgent({ state, month: "2026-11", question: "Review food spending", apiKey: "test-key", fetcher: async (_url, options) => { requests.push(JSON.parse(options.body)); return responses.shift(); } });
  assert.equal(result.mode, "live");
  assert.equal(result.steps.length, 2);
  assert.equal(result.computedSummary.expense, 15000);
  assert.equal(requests[0].tool_choice, "auto");
  const evidence = JSON.parse(requests[1].messages.find(m => m.tool_call_id === "call-2").content);
  assert.equal(evidence.totalMatches, 2);
  assert.equal(evidence.transactions[0].id, "refund");
});

test("provider errors never masquerade as a live review", async () => {
  await assert.rejects(runFinanceAgent({ state, month: "2026-11", question: "Review", apiKey: "test-key", fetcher: async () => new Response("provider detail containing sensitive content", { status: 401 }) }), error => error.status === 503 && !error.message.includes("sensitive"));
});

test("deterministic evidence is present before the first model request so a simple question takes one round", async () => {
  let requests = 0;
  const result = await runFinanceAgent({
    state, month: "2026-11", question: "How much did I spend?", apiKey: "test-key",
    fetcher: async (_url, options) => {
      requests++;
      const body = JSON.parse(options.body);
      const input = JSON.parse(body.messages.find(message => message.role === "user").content);
      assert.equal(input.question, "How much did I spend?");
      assert.equal(input.selectedMonthSummary.month, "2026-11");
      assert.equal(input.selectedMonthSummary.netSpending, "₹150");
      return reply({ role: "assistant", content: "Your recorded net spending was ₹150." });
    },
  });
  assert.equal(requests, 1);
  assert.equal(result.steps.length, 1);
  assert.equal(result.computedSummary.expense, 15000);
});

test("an empty provider reply is rejected even with a precomputed summary", async () => {
  await assert.rejects(runFinanceAgent({ state, month: "2026-11", question: "Review", apiKey: "test-key", fetcher: async () => reply({ role: "assistant", content: " " }) }), error => error.status === 502);
});

test("tool loop is bounded even if the model keeps requesting tools", async () => {
  let calls = 0;
  await assert.rejects(runFinanceAgent({ state, month: "2026-11", question: "Review", apiKey: "test-key", fetcher: async () => { calls++; return reply({ role: "assistant", tool_calls: [call("get_financial_summary", { month: "2026-11" }, `call-${calls}`)] }); } }), error => error.status === 502);
  assert.equal(calls, 5);
});

test("merchant totals cover more than 40 rows and date filters include both endpoints", () => {
  const transactions = [
    ...Array.from({ length: 52 }, (_, index) => ({
      ...state.transactions[1], id: "purchase-" + index, description: "Late Café receipt", amount: 1234, date: "2026-11-02",
    })),
    ...Array.from({ length: 3 }, (_, index) => ({
      ...state.transactions[2], id: "refund-" + index, description: "Late Café refund", amount: 120, date: "2026-11-03",
    })),
    { ...state.transactions[1], id: "later", description: "Late Café extra", date: "2026-11-04" },
    { ...state.transactions[3], description: "Late Café savings" },
  ];
  const ledger = { ...state, transactions };
  const query = { month: "2026-11", search: "late café", startDate: "2026-11-02", endDate: "2026-11-03" };
  const { data } = executeFinanceTool("search_transactions", query, ledger);
  assert.equal(data.totalMatches, 56);
  assert.equal(data.transactions.length, 12);
  assert.equal(data.sampleTruncated, true);
  assert.deepEqual(data.totalsForAllMatches, { income: "₹0", expensesBeforeRefunds: "₹641.68", refunds: "₹3.60", netSpending: "₹638.08" });
  const aggregate = executeFinanceTool("search_transactions", { ...query, limit: 0 }, ledger).data;
  assert.deepEqual(aggregate.totalsForAllMatches, data.totalsForAllMatches);
  assert.equal(aggregate.transactions.length, 0);
  assert.throws(() => executeFinanceTool("search_transactions", { ...query, endDate: "2026-12-03" }, ledger), /inside the selected month/);
  assert.throws(() => executeFinanceTool("search_transactions", { ...query, endDate: "2026-11-01" }, ledger), /Start date/);
});

test("bill evidence shows net matched partial payments and clamps schedules to the last day", () => {
  const bill = { id: "fiber", name: "Fiber", amount: 90000, day: 31, category: "housing", active: true };
  const transactions = [
    { ...state.transactions[1], category: "housing", description: "Fiber payment", date: "2028-02-02", amount: 65000 },
    { ...state.transactions[2], category: "housing", description: "Fiber refund", date: "2028-02-03", amount: 10000 },
    { ...state.transactions[1], id: "wrong-category", category: "other", description: "Fiber payment", date: "2028-02-04", amount: 90000 },
  ];
  const { data } = executeFinanceTool("inspect_recurring_bills", { month: "2028-02" }, { ...state, transactions, bills: [bill, { ...bill, id: "inactive", active: false }] });
  assert.equal(data.confirmedScheduleCount, 1);
  assert.deepEqual(data.confirmedSchedules[0], {
    name: "Fiber", category: "housing", dueDate: "2028-02-29", scheduled: "₹900", netMatchedPayment: "₹550",
    unmatchedAmount: "₹350", matchingRecordCount: 2,
  });
  assert.equal(data.unmatchedTotal, "₹350");
});

test("merchant totals stay exact at the 10,000-transaction workspace limit", () => {
  const types = [
    { count: 8400, type: "expense", amount: 1234 },
    { count: 1300, type: "refund", amount: 156 },
    { count: 300, type: "transfer", amount: 789 },
  ];
  const transactions = types.flatMap(({ count, type, amount }) => Array.from({ length: count }, (_, index) => ({
    id: type + "-" + index, type, amount, category: "other", description: "Synthetic merchant " + "x".repeat(340),
    date: "2026-11-20", createdAt: "2026-11-20T10:00:00Z",
  })));
  const ledger = validateState({ ...emptyState(), transactions });
  const { data } = executeFinanceTool("search_transactions", { month: "2026-11", search: "Synthetic merchant", limit: 40 }, ledger);
  assert.equal(data.totalMatches, 10000);
  assert.equal(data.totalsForAllMatches.expensesBeforeRefunds, "₹1,03,656");
  assert.equal(data.totalsForAllMatches.refunds, "₹2,028");
  assert.equal(data.totalsForAllMatches.netSpending, "₹1,01,628");
  assert.equal(data.transactions.length, 40);
  assert.ok(JSON.stringify(data).length < 24000);
});

test("monthly change evidence computes the net difference across a new year", () => {
  const transactions = [
    { ...state.transactions[1], date: "2025-12-31", amount: 10000 },
    { ...state.transactions[1], id: "jan-spend", date: "2026-01-02", amount: 10500 },
    { ...state.transactions[2], date: "2026-01-05", amount: 3000 },
  ];
  const { data } = executeFinanceTool("investigate_changes", { month: "2026-01" }, { ...state, transactions });
  assert.equal(data.comparedWith, "2025-12");
  assert.deepEqual(data.totalNetSpending, { previous: "₹100", current: "₹75", delta: "-₹25" });
  assert.deepEqual(data.changes, [{ category: "food", previousNet: "₹100", currentNet: "₹75", delta: "-₹25" }]);
});

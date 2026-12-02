import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({ resolve(specifier, context, next) {
  if (specifier.startsWith("@/")) return next(new URL(`../../${specifier.slice(2)}.ts`, import.meta.url).href, context);
  if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) {
    try { return next(`${specifier}.ts`, context); } catch { /* Let standard resolution report the error. */ }
  }
  return next(specifier, context);
} });

const { budgetAsOfDate, buildBudgetGuidance } = await import("./budget-guidance.ts");
const { executeFinanceTool, runFinanceAgent } = await import("./agent.ts");
const { emptyState } = await import("../finance.ts");
const expense = (id, amount, date = "2028-02-10", extra = {}) => ({ id, type: "expense", amount, category: "food", description: `Synthetic ${id}`, date, createdAt: `${date}T12:00:00Z`, ...extra });
const budget = (limit, category = "food") => ({ id: `budget-${category}`, category, limit });
const stateWith = (transactions = [], budgets = [budget(290000)]) => ({ ...emptyState(), transactions, budgets });

test("budget as-of dates use India midnight, including leap-day rollover", () => {
  assert.equal(budgetAsOfDate(new Date("2028-02-29T18:29:59Z")), "2028-02-29");
  assert.equal(budgetAsOfDate(new Date("2028-02-29T18:30:00Z")), "2028-03-01");
});

test("current-month observations include today but exclude later expenses, refunds and income", () => {
  const state = stateWith([
    expense("earlier", 20000), expense("today", 5000, "2028-02-15"),
    expense("refund-today", 3000, "2028-02-15", { type: "refund" }),
    expense("transfer", 99999, "2028-02-14", { type: "transfer" }),
    expense("income", 100000, "2028-02-01", { type: "income", category: "salary" }),
    expense("future-expense", 60000, "2028-02-16"),
    expense("future-refund", 50000, "2028-02-20", { type: "refund" }),
    expense("future-income", 900000, "2028-02-28", { type: "income", category: "salary" }),
    expense("other-month", 100, "2028-03-01"),
  ]);
  const result = buildBudgetGuidance(state, "2028-02", "2028-02-15");
  assert.equal(result.referenceStatus, "current");
  assert.equal(result.planningMonth, "2028-02");
  assert.equal(result.observedRecordCount, 5);
  assert.equal(result.futureDatedRecordCount, 3);
  assert.equal(result.categories[0].observedNetSpending.paise, 22000);
  assert.deepEqual(result.largestRecordedExpenses.map(row => row.id), ["earlier", "today"]);
});

test("past reference spending supplies evidence for the current planning month", () => {
  const state = stateWith([expense("past", 40000, "2028-01-10"), expense("current", 90000, "2028-02-10")]);
  const result = buildBudgetGuidance(state, "2028-01", "2028-02-15");
  assert.equal(result.referenceMonth, "2028-01");
  assert.equal(result.referenceStatus, "past");
  assert.equal(result.planningMonth, "2028-02");
  assert.equal(result.daysInPlanningMonth, 29);
  assert.equal(result.observedRecordCount, 1);
  assert.equal(result.categories[0].observedNetSpending.paise, 40000);
  assert.equal(result.categories[0].weeklyPlanningGuide.paise, 70000);
});

test("future reference months have no observed spending even when dated records exist", () => {
  const state = stateWith([
    expense("planned-expense", 500000, "2028-03-01"),
    expense("planned-refund", 10000, "2028-03-02", { type: "refund" }),
  ], [budget(310000)]);
  const result = buildBudgetGuidance(state, "2028-03", "2028-02-15");
  assert.equal(result.referenceStatus, "future");
  assert.equal(result.planningMonth, "2028-03");
  assert.equal(result.observedRecordCount, 0);
  assert.equal(result.futureDatedRecordCount, 2);
  assert.equal(result.categories[0].observedNetSpending.paise, 0);
  assert.equal(result.categories[0].overBy.paise, 0);
  assert.equal(result.categories[0].weeklyPlanningGuide.paise, 70000);
  assert.deepEqual(result.largestRecordedExpenses, []);
});

test("weekly guides use full calendar months and round down to whole paise", () => {
  const leap = buildBudgetGuidance(stateWith(), "2028-02", "2028-02-29");
  const ordinary = buildBudgetGuidance(stateWith(), "2027-02", "2027-02-28");
  const tiny = buildBudgetGuidance(stateWith([], [budget(100)]), "2028-03", "2028-03-31");
  assert.equal(leap.daysInPlanningMonth, 29); assert.equal(leap.categories[0].weeklyPlanningGuide.paise, 70000);
  assert.equal(ordinary.daysInPlanningMonth, 28); assert.equal(ordinary.categories[0].weeklyPlanningGuide.paise, 72500);
  assert.equal(tiny.daysInPlanningMonth, 31); assert.equal(tiny.categories[0].weeklyPlanningGuide.paise, 22);
  const firstDay = buildBudgetGuidance(stateWith(), "2028-02", "2028-02-01");
  assert.equal(firstDay.categories[0].weeklyPlanningGuide.paise, leap.categories[0].weeklyPlanningGuide.paise);
});

test("refund credits and transfers do not inflate configured limits or weekly guides", () => {
  const state = stateWith([
    expense("purchase", 20000), expense("credit", 35000, "2028-02-11", { type: "refund" }),
    expense("transfer", 1000000, "2028-02-12", { type: "transfer" }),
    expense("income", 2000000, "2028-02-13", { type: "income" }),
  ]);
  const result = buildBudgetGuidance(state, "2028-02", "2028-02-15");
  assert.equal(result.categories[0].observedNetSpending.paise, -15000);
  assert.equal(result.categories[0].overBy.paise, 0);
  assert.equal(result.categories[0].monthlyLimit.paise, 290000);
  assert.equal(result.categories[0].weeklyPlanningGuide.paise, 70000);
  assert.deepEqual(result.largestRecordedExpenses.map(row => row.id), ["purchase"]);
});

test("zero limits and missing observations remain explicit without invented allowance", () => {
  const zero = buildBudgetGuidance(stateWith([expense("purchase", 12345)], [budget(0)]), "2028-02", "2028-02-15");
  assert.equal(zero.categories[0].overBy.paise, 12345);
  assert.equal(zero.categories[0].weeklyPlanningGuide.paise, 0);
  const empty = buildBudgetGuidance(stateWith(), "2028-02", "2028-02-15");
  assert.equal(empty.observedRecordCount, 0);
  assert.equal(empty.categories[0].observedNetSpending.paise, 0);
  assert.equal(empty.categories[0].monthlyLimit.paise, 290000);
  assert.deepEqual(empty.largestRecordedExpenses, []);
  assert.deepEqual(empty.unbudgetedSpending, []);
});

test("missing budgets identify only positive observed unbudgeted spending", () => {
  const state = stateWith([
    expense("food", 20000), expense("food-refund", 5000, "2028-02-11", { type: "refund" }),
    expense("shopping-credit", 8000, "2028-02-10", { type: "refund", category: "shopping" }),
    expense("salary", 100000, "2028-02-01", { type: "income", category: "salary" }),
    expense("movement", 50000, "2028-02-01", { type: "transfer", category: "other" }),
    expense("future", 40000, "2028-02-16", { category: "entertainment" }),
  ], []);
  const result = buildBudgetGuidance(state, "2028-02", "2028-02-15");
  assert.deepEqual(result.categories, []);
  assert.deepEqual(result.unbudgetedSpending.map(row => [row.category, row.observedNetSpending.paise]), [["food", 15000]]);
  assert.deepEqual(result.largestRecordedExpenses, []);
});

test("priority evidence follows category overrun and keeps frozen input unchanged", () => {
  const state = stateWith([
    expense("food-small", 1000), expense("shopping-large", 101000, "2028-02-10", { category: "shopping" }),
    expense("food-largest", 5000), expense("food-medium", 4000), expense("food-third", 2000),
  ], [budget(100000, "shopping"), budget(10000)]);
  const original = JSON.stringify(state);
  function freeze(value) { if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); } }
  freeze(state);
  const result = buildBudgetGuidance(state, "2028-02", "2028-02-15");
  assert.deepEqual(result.categories.map(row => [row.category, row.overBy.paise]), [["food", 2000], ["shopping", 1000]]);
  assert.deepEqual(result.largestRecordedExpenses.map(row => row.id), ["food-largest", "food-medium", "food-third"]);
  assert.equal(JSON.stringify(state), original);
});

test("summary evidence distinguishes full ledger totals from as-of budget observations", () => {
  const state = stateWith([expense("observed", 20000), expense("future", 60000, "2028-02-20")]);
  const { data } = executeFinanceTool("get_financial_summary", { month: "2028-02" }, state, "2028-02-15");
  assert.equal(data.expense.paise, 80000);
  assert.equal(data.budgetGuidance.categories[0].observedNetSpending.paise, 20000);
  assert.equal(data.budgetGuidance.futureDatedRecordCount, 1);
  assert.equal(data.budgetGuidance.asOfDate, "2028-02-15");
  assert.equal(data.budgetGuidance.daysInPlanningMonth, 29);
  assert.equal(typeof data.budgetGuidance.daysInPlanningMonth, "number");
});

test("mandatory summary result sends budget guidance into the actual model conversation", async () => {
  const state = stateWith([expense("baseline", 15000, "2000-01-10")], [budget(30000)]);
  const requests = [];
  const replies = [
    { role: "assistant", tool_calls: [{ id: "summary-1", type: "function", function: { name: "get_financial_summary", arguments: '{"month":"2000-01"}' } }] },
    { role: "assistant", content: "Review your category ceiling before optional purchases and check your ledger each week." },
  ];
  const result = await runFinanceAgent({ state, month: "2000-01", question: "What can I do to stay within my budgets?", apiKey: "test-key", fetcher: async (_url, options) => {
    requests.push(JSON.parse(options.body));
    return Response.json({ choices: [{ message: replies.shift(), finish_reason: "stop" }] });
  } });
  assert.equal(requests[0].tool_choice.function.name, "get_financial_summary");
  const toolMessage = requests[1].messages.find(message => message.tool_call_id === "summary-1");
  const evidence = JSON.parse(toolMessage.content);
  assert.equal(evidence.budgetGuidance.referenceMonth, "2000-01");
  assert.equal(evidence.budgetGuidance.categories[0].monthlyLimit.paise, 30000);
  assert.equal(evidence.budgetGuidance.categories[0].observedNetSpending.paise, 15000);
  assert.deepEqual(evidence.budgetGuidance, buildBudgetGuidance(state, "2000-01", evidence.budgetGuidance.asOfDate));
  assert.equal(result.mode, "live");
  assert.equal(result.steps.length, 1);
});

test("malformed months and impossible as-of dates are rejected", () => {
  assert.throws(() => buildBudgetGuidance(stateWith(), "2028-13", "2028-02-15"));
  assert.throws(() => buildBudgetGuidance(stateWith(), "2028-02", "2028-02-30"));
  assert.throws(() => buildBudgetGuidance(stateWith(), "2028-02", "not-a-date"));
});

import { money, outstandingBills, reviewFinance, summary, validDate, type FinanceState } from "@/lib/finance";
import { budgetAsOfDate, buildBudgetGuidance } from "./budget-guidance";

export type AgentStep = { name: string; detail: string };
type ToolArgs = Record<string, unknown>;
const monthParameter = { type: "string", description: "YYYY-MM" };

export const financeTools = [
  {
    type: "function", function: {
      name: "get_financial_summary",
      description: "Get income, net spending by category, recorded balance, budget totals and bill totals for another month. The selected month's summary is already supplied.",
      parameters: { type: "object", properties: { month: monthParameter }, required: ["month"], additionalProperties: false },
    },
  },
  {
    type: "function", function: {
      name: "search_transactions",
      description: "Find receipts or compute exact totals across all matches, even when the receipt sample is truncated. Omit type for net spending so refunds are included.",
      parameters: {
        type: "object",
        properties: {
          month: monthParameter,
          category: { type: "string" },
          type: { type: "string", enum: ["income", "expense", "refund", "transfer"] },
          search: { type: "string", description: "Substring of the recorded merchant description" },
          startDate: { type: "string", description: "Inclusive YYYY-MM-DD in the requested month" },
          endDate: { type: "string", description: "Inclusive YYYY-MM-DD in the requested month" },
          limit: { type: "integer", minimum: 0, maximum: 40, description: "Receipt sample size (default 12; use 0 for totals alone)" },
        },
        required: ["month"], additionalProperties: false,
      },
    },
  },
  {
    type: "function", function: {
      name: "inspect_recurring_bills",
      description: "Get active bills, due dates, net matched payments, unmatched amounts, and subscription payment changes. Use name to narrow a large schedule.",
      parameters: {
        type: "object", properties: { month: monthParameter, name: { type: "string", description: "Optional substring of the confirmed bill name" } },
        required: ["month"], additionalProperties: false,
      },
    },
  },
  {
    type: "function", function: {
      name: "investigate_changes",
      description: "Compare total and category net spending with the previous calendar month and check possible duplicate payments. Request the later month.",
      parameters: { type: "object", properties: { month: monthParameter }, required: ["month"], additionalProperties: false },
    },
  },
  {
    type: "function", function: {
      name: "simulate_budget",
      description: "Preview a change to one existing category limit. Compute the exact category overage and overall budget headroom. Nothing is saved.",
      parameters: {
        type: "object",
        properties: {
          month: monthParameter,
          category: { type: "string", description: "Existing category key" },
          newLimitPaise: { type: "integer", minimum: 0, maximum: 100_000_000, description: "New limit in whole paise (100 paise = ₹1)" },
        },
        required: ["month", "category", "newLimitPaise"], additionalProperties: false,
      },
    },
  },
];

export function financialSummary(state: FinanceState, month: string, asOfDate: string) {
  const calculated = summary(state, month);
  const guide = buildBudgetGuidance(state, month, asOfDate);
  return {
    calculated,
    data: {
      month,
      recordCount: guide.observedRecordCount + guide.futureDatedRecordCount,
      income: money(calculated.income),
      netSpending: money(calculated.expense),
      refunds: money(calculated.refunds),
      recordedClosingBalance: money(calculated.balance),
      categoryNetSpending: Object.fromEntries(Object.entries(calculated.categoryTotals).map(([category, amount]) => [category, money(amount)])),
      budgetTotal: state.budgets.length ? money(calculated.budgetTotal) : null,
      remainingBudget: state.budgets.length ? money(calculated.remainingBudget) : null,
      unmatchedBillsTotal: money(calculated.upcomingTotal),
      recordedBalanceAfterUnmatchedBills: money(calculated.availableAfterBills),
      budgetGuidance: {
        asOfDate,
        referenceStatus: guide.referenceStatus,
        planningMonth: guide.planningMonth,
        observedRecordCount: guide.observedRecordCount,
        futureDatedRecordCount: guide.futureDatedRecordCount,
        observedTotalSpending: guide.observedTotalSpending.formatted,
        categories: guide.categories.map(category => ({
          category: category.category,
          monthlyLimit: category.monthlyLimit.formatted,
          observedNetSpending: category.observedNetSpending.formatted,
          overBy: category.overBy.formatted,
          weeklyPlanningGuide: category.weeklyPlanningGuide.formatted,
        })),
        unbudgetedSpending: guide.unbudgetedSpending.map(category => ({
          category: category.category, observedNetSpending: category.observedNetSpending.formatted,
        })),
        largestRecordedExpenses: guide.largestRecordedExpenses.map(entry => ({
          ...entry, merchant: entry.merchant.slice(0, 160), amount: entry.amount.formatted,
        })),
      },
    },
    step: { name: "Calculated your money picture", detail: "Checked " + month + " totals and budget guides using integer-paise arithmetic; transfers excluded." },
  };
}

function filterText(value: unknown, field: string) {
  if (value === undefined) return "";
  if (typeof value !== "string" || value.length > 120) throw new Error("Invalid " + field + " filter");
  return value.trim().toLowerCase();
}

function searchTransactions(args: ToolArgs, state: FinanceState, month: string) {
  const category = filterText(args.category, "category");
  const type = filterText(args.type, "type");
  const search = filterText(args.search, "merchant");
  if (type && !["income", "expense", "refund", "transfer"].includes(type)) throw new Error("Invalid transaction type");
  const { startDate, endDate } = args;
  for (const date of [startDate, endDate]) {
    if (date !== undefined && (!validDate(date) || !date.startsWith(month))) throw new Error("Search dates must be valid and inside the selected month");
  }
  if (typeof startDate === "string" && typeof endDate === "string" && startDate > endDate) throw new Error("Start date must precede or equal end date");
  const limit = args.limit ?? 12;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 0 || limit > 40) throw new Error("Receipt limit must be an integer from 0 to 40");
  const matches = state.transactions.filter(t => t.date.startsWith(month)
    && (!category || t.category === category)
    && (!type || t.type === type)
    && (typeof startDate !== "string" || t.date >= startDate)
    && (typeof endDate !== "string" || t.date <= endDate)
    && (!search || t.description.toLowerCase().includes(search)));
  const totals = summary({ ...state, transactions: matches, bills: [], budgets: [] }, month);
  const transactions = matches.sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit).map(t => ({
    id: t.id, date: t.date, merchant: t.description.slice(0, 160), category: t.category, type: t.type, amount: money(t.amount),
  }));
  return {
    data: {
      month, startDate, endDate, totalMatches: matches.length,
      totalsForAllMatches: {
        income: money(totals.income), expensesBeforeRefunds: money(totals.expense + totals.refunds),
        refunds: money(totals.refunds), netSpending: money(totals.expense),
      },
      sampleTruncated: transactions.length < matches.length, transactions,
    },
    step: { name: "Inspected transaction evidence", detail: "Checked " + matches.length + " matching records for " + month + " and showed " + transactions.length + " receipts." },
  };
}

function inspectBills(args: ToolArgs, state: FinanceState, month: string) {
  const name = filterText(args.name, "bill name");
  const schedules = outstandingBills(state, month).filter(bill => bill.name.toLowerCase().includes(name));
  const billNames = new Map(schedules.map(bill => ["price-" + bill.id, bill.name]));
  const transactions = new Map(state.transactions.map(transaction => [transaction.id, transaction]));
  const paymentChanges = reviewFinance(state, month).findings.flatMap(finding => {
    const bill = billNames.get(finding.id);
    const current = transactions.get(finding.transactionIds[0]);
    const previous = transactions.get(finding.transactionIds[1]);
    return bill && current && previous ? [{
      bill, currentDate: current.date, currentPayment: money(current.amount),
      previousDate: previous.date, previousPayment: money(previous.amount),
      paymentIncrease: money(current.amount - previous.amount),
    }] : [];
  });
  return {
    data: {
      month, confirmedScheduleCount: schedules.length,
      confirmedSchedules: schedules.sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 24).map(bill => ({
        name: bill.name, category: bill.category, dueDate: bill.dueDate, scheduled: money(bill.amount),
        netMatchedPayment: money(bill.paid), unmatchedAmount: money(bill.remaining), matchingRecordCount: bill.transactionIds.length,
      })),
      unmatchedTotal: money(schedules.reduce((total, bill) => total + bill.remaining, 0)),
      paymentChangeCount: paymentChanges.length, paymentChanges: paymentChanges.slice(0, 12),
    },
    step: { name: "Checked bills and recurring patterns", detail: "Reviewed " + schedules.length + " active schedules and their matching payment evidence." },
  };
}

function investigateChanges(state: FinanceState, month: string) {
  const previousDate = new Date(month + "-01T12:00:00Z");
  previousDate.setUTCMonth(previousDate.getUTCMonth() - 1);
  const previous = previousDate.toISOString().slice(0, 7);
  const current = summary(state, month);
  const before = summary(state, previous);
  const categories = [...new Set([...Object.keys(current.categoryTotals), ...Object.keys(before.categoryTotals)])];
  const changes = categories.map(category => {
    const previousNet = before.categoryTotals[category] ?? 0;
    const currentNet = current.categoryTotals[category] ?? 0;
    return { category, previousNet, currentNet, delta: currentNet - previousNet };
  }).sort((a, b) => b.delta - a.delta);
  const duplicates = reviewFinance(state, month).findings.filter(finding => finding.id.startsWith("duplicate-"));
  return {
    data: {
      month, comparedWith: previous,
      changes: changes.map(({ category, previousNet, currentNet, delta }) => ({
        category, previousNet: money(previousNet), currentNet: money(currentNet), delta: money(delta),
      })),
      totalNetSpending: { previous: money(before.expense), current: money(current.expense), delta: money(current.expense - before.expense) },
      possibleDuplicateGroups: duplicates.length,
      duplicateRule: "Same date, normalized description, type and amount. Exact matches may be separate purchases.",
      duplicateExamples: duplicates.slice(0, 5).map(finding => ({ detail: finding.detail, transactionIds: finding.transactionIds.slice(0, 4) })),
    },
    step: { name: "Investigated spending changes", detail: "Compared " + month + " with " + previous + " and checked for possible duplicates." },
  };
}

function simulateBudget(args: ToolArgs, state: FinanceState, month: string) {
  const { category, newLimitPaise } = args;
  if (typeof category !== "string" || typeof newLimitPaise !== "number" || !Number.isSafeInteger(newLimitPaise) || newLimitPaise < 0 || newLimitPaise > 100_000_000) {
    throw new Error("Invalid budget scenario");
  }
  const budget = state.budgets.find(item => item.category === category);
  if (!budget) throw new Error("Choose an existing budget category");
  const updated = { ...state, budgets: state.budgets.map(item => item.id === budget.id ? { ...item, limit: newLimitPaise } : item) };
  const projected = summary(updated, month);
  const net = projected.categoryTotals[category] ?? 0;
  return {
    data: {
      saved: false, month, category, oldLimit: money(budget.limit), proposedLimit: money(newLimitPaise),
      categoryNetSpending: money(net), categoryOverBy: money(Math.max(0, net - newLimitPaise)),
      categoryHeadroom: money(Math.max(0, newLimitPaise - net)),
      revisedTotalBudget: money(projected.budgetTotal), remainingBudget: money(projected.remainingBudget),
    },
    step: { name: "Tested a budget scenario", detail: category + " limit of " + money(newLimitPaise) + " previewed." },
  };
}

export function executeFinanceTool(name: string, args: ToolArgs, state: FinanceState, asOfDate = budgetAsOfDate()): { data: unknown; step: AgentStep } {
  if (typeof args.month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(args.month) || !validDate(args.month + "-01")) {
    throw new Error("month must be YYYY-MM from 1900 through 2199");
  }
  const month = args.month;
  switch (name) {
    case "get_financial_summary": return financialSummary(state, month, asOfDate);
    case "search_transactions": return searchTransactions(args, state, month);
    case "inspect_recurring_bills": return inspectBills(args, state, month);
    case "investigate_changes": return investigateChanges(state, month);
    case "simulate_budget": return simulateBudget(args, state, month);
    default: throw new Error("Unknown tool. Choose a listed read-only finance tool.");
  }
}

import { DEFAULT_CURRENCY, money, summary, validDate, type FinanceState } from "@/lib/finance";

export function budgetAsOfDate(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Read-only planning evidence. A weekly guide is never an available-cash estimate. */
export function buildBudgetGuidance(state: FinanceState, month: string, asOfDate = budgetAsOfDate()) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !validDate(asOfDate)) throw new Error("Invalid budget guidance period");
  const amount = (minorUnits: number) => ({
    minorUnits, formatted: money(minorUnits, state.currency), ...(state.currency === DEFAULT_CURRENCY ? { paise: minorUnits } : {}),
  });
  const currentMonth = asOfDate.slice(0, 7);
  const referenceStatus = month < currentMonth ? "past" : month === currentMonth ? "current" : "future";
  const planningMonth = referenceStatus === "past" ? currentMonth : month;
  const [year, calendarMonth] = planningMonth.split("-").map(Number);
  const daysInPlanningMonth = new Date(Date.UTC(year, calendarMonth, 0)).getUTCDate();
  const datedRecords = state.transactions.filter(t => t.date.startsWith(month));
  const observedRecords = datedRecords.filter(t => t.date <= asOfDate);
  const observed = summary({ ...state, transactions: observedRecords }, month);
  const categories = state.budgets.map(budget => {
    const spent = observed.categoryTotals[budget.category] ?? 0;
    return {
      category: budget.category,
      monthlyLimit: amount(budget.limit),
      observedNetSpending: amount(spent),
      overBy: amount(Math.max(0, spent - budget.limit)),
      weeklyPlanningGuide: amount(Math.floor(budget.limit * 7 / daysInPlanningMonth)),
    };
  }).sort((a, b) => b.overBy.minorUnits - a.overBy.minorUnits || b.observedNetSpending.minorUnits - a.observedNetSpending.minorUnits || a.category.localeCompare(b.category));
  const budgetedCategories = new Set(state.budgets.map(b => b.category));
  const unbudgetedSpending = Object.entries(observed.categoryTotals)
    .filter(([category, spent]) => !budgetedCategories.has(category) && spent > 0)
    .map(([category, spent]) => ({ category, observedNetSpending: amount(spent) }));
  const priorityCategory = categories[0]?.category;
  const largestRecordedExpenses = observedRecords
    .filter(t => t.type === "expense" && t.category === priorityCategory)
    .sort((a, b) => b.amount - a.amount || b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
    .slice(0, 3)
    .map(t => ({ id: t.id, category: t.category, merchant: t.description, date: t.date, amount: amount(t.amount) }));

  return {
    asOfDate, timeZone: "Asia/Kolkata", referenceMonth: month, referenceStatus, planningMonth, daysInPlanningMonth,
    observedRecordCount: observedRecords.length,
    futureDatedRecordCount: datedRecords.length - observedRecords.length,
    observedTotalSpending: amount(observed.expense),
    configuredTotalBudget: amount(observed.budgetTotal),
    categories, unbudgetedSpending, largestRecordedExpenses,
    assumptions: [
      "Limits are the currently configured recurring monthly budgets, not a record of historical budget settings.",
      "Observed spending excludes records dated after the as-of date; refunds reduce spending and transfers are excluded. Missing records are not zero real-world spending.",
      "The weekly guide is monthly limit × 7 ÷ calendar days in the planning month, rounded down to the currency’s smallest unit. It is a full-month average planning pace, not an extra allowance or remaining cash. Check actual month-to-date spending against the monthly ceiling before using it.",
      "A past reference month supplies lessons for the planning month; its unused budget is not current available money. A future reference month has no observed spending yet.",
      "OverBy is the reduction in future comparable spending needed to meet the same limit, not money already saved. Refund credits do not raise the configured limit.",
      "Recategorizing or removing a confirmed duplicate ledger entry changes reporting, not cash. Do not assume a disputed payment will be refunded. All amounts remain counted until records actually change.",
    ],
  };
}

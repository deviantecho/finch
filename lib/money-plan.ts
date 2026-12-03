import { MAX_MONEY, SPENDING_CATEGORIES, normalizeDescription, outstandingBills, reviewFinance, validatePlanProfile, validateState, type Bill, type FinanceState, type Finding, type Goal, type PlanProfile, type Transaction } from './finance';

const FLEXIBLE_CATEGORIES = new Set(['shopping', 'entertainment', 'subscriptions']);
const MAX_CUT_SHARE = 0.15;
const GENERIC_MERCHANTS = new Set(['bank payment', 'card payment', 'upi payment', 'unknown', 'cash', 'transfer']);
const HABITS = [
  { title: 'Food delivery and takeout', category: 'food', terms: /\b(?:food delivery|takeout|takeaway|swiggy|zomato|uber eats)\b/i },
  { title: 'Coffee and cafés', category: 'food', terms: /\b(?:coffee|caf[eé])(?:\s|$)/iu },
  { title: 'Rides and taxis', category: 'transport', terms: /\b(?:ride|taxi|cab|uber|ola|rapido)\b/i },
  { title: 'Movies and live events', category: 'entertainment', terms: /\b(?:movie|cinema|concert|live music)\b/i },
];

export type PlanAction =
  | { id: string; kind: 'budget'; category: string; limit: number; previous: number | null; usual: number; flexible: boolean }
  | { id: string; kind: 'goal'; goal: Omit<Goal, 'id'>; existingId?: string }
  | { id: string; kind: 'bill'; bill: Omit<Bill, 'id'>; evidence: Transaction[] }
  | { id: string; kind: 'category'; entry: Transaction; category: string; evidence: Transaction[] };

export function shiftMonth(month: string, offset: number) {
  const date = new Date(`${month}-01T12:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

function monthsApart(start: string, end: string) {
  const toIndex = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5));
  return toIndex(end) - toIndex(start);
}

type Period = { income: number; hasSpending: boolean; spending: Map<string, number> };

function aggregate(rows: Transaction[]): Period {
  const result: Period = { income: 0, hasSpending: false, spending: new Map() };
  for (const row of rows) {
    if (row.type === 'income') result.income += row.amount;
    if (row.type !== 'expense' && row.type !== 'refund') continue;
    const category = SPENDING_CATEGORIES.includes(row.category) ? row.category : 'other';
    const movement = row.type === 'expense' ? row.amount : -row.amount;
    result.hasSpending ||= row.type === 'expense';
    result.spending.set(category, (result.spending.get(category) ?? 0) + movement);
  }
  return result;
}

function ledgerContext(state: FinanceState, asOf: string) {
  const month = asOf.slice(0, 7);
  const historyMonths = [-3, -2, -1].map(offset => shiftMonth(month, offset));
  const transactions = state.transactions.filter(entry => entry.date <= asOf && entry.date >= `${historyMonths[0]}-01`);
  const byMonth = new Map<string, Transaction[]>();
  for (const entry of transactions) {
    const period = entry.date.slice(0, 7);
    const list = byMonth.get(period) ?? [];
    list.push(entry);
    byMonth.set(period, list);
  }
  const completed = historyMonths.filter(period => byMonth.has(period)).map(period => aggregate(byMonth.get(period)!));
  const spendingHistory = completed.filter(period => period.hasSpending);
  const incomeHistory = completed.map(period => period.income);
  const incomes = incomeHistory.filter(value => value > 0).sort((a, b) => a - b);
  const middle = Math.floor(incomes.length / 2);
  const typicalIncome = incomes.length ? Math.floor((incomes[middle] + incomes[Math.floor((incomes.length - 1) / 2)]) / 2) : null;
  const usual = new Map(SPENDING_CATEGORIES.map(category => [category, spendingHistory.length
    ? Math.max(0, Math.ceil(spendingHistory.reduce((total, period) => total + (period.spending.get(category) ?? 0), 0) / spendingHistory.length)) : 0]));
  return { month, historyMonths, byMonth, transactions, spendingMonths: spendingHistory.length, incomeMonths: incomes.length, typicalIncome,
    lowIncome: incomes.length ? Math.min(...incomeHistory) : null, usual, current: aggregate(byMonth.get(month) ?? []) };
}

function merchantName(entry: Transaction) {
  const name = normalizeDescription(entry.description);
  return name && !GENERIC_MERCHANTS.has(name) ? name : '';
}

function billCandidates(state: FinanceState, context: ReturnType<typeof ledgerContext>): Extract<PlanAction, { kind: 'bill' }>[] {
  const groups = new Map<string, Transaction[]>();
  const periods = new Set(context.historyMonths);
  for (const entry of context.transactions) {
    if (entry.type !== 'expense' || !['housing', 'subscriptions'].includes(entry.category) || !periods.has(entry.date.slice(0, 7))) continue;
    const merchant = merchantName(entry);
    if (!merchant || entry.description.length > 100) continue;
    const key = JSON.stringify([entry.category, merchant]);
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }
  const candidates: Extract<PlanAction, { kind: 'bill' }>[] = [];
  for (const entries of groups.values()) {
    if (entries.length !== 3 || new Set(entries.map(entry => entry.date.slice(0, 7))).size !== 3) continue;
    const last = entries.reduce((latest, entry) => entry.date > latest.date ? entry : latest);
    const merchant = merchantName(last);
    if (state.bills.some(bill => {
      const name = normalizeDescription(bill.name);
      return name && (` ${merchant} `.includes(` ${name} `) || ` ${name} `.includes(` ${merchant} `));
    })) continue;
    const days = entries.map(entry => Number(entry.date.slice(8)));
    const values = entries.map(entry => entry.amount);
    if (Math.max(...days) - Math.min(...days) > 4 || Math.max(...values) > Math.min(...values) * 1.15) continue;
    candidates.push({ id: `bill-${last.id}`, kind: 'bill', bill: { name: last.description, amount: last.amount, day: Number(last.date.slice(8)), category: last.category, active: true }, evidence: entries });
  }
  return candidates.slice(0, Math.min(4, 100 - state.bills.length));
}

function categoryCandidates(context: ReturnType<typeof ledgerContext>): PlanAction[] {
  const history = new Map<string, Transaction[]>();
  const unknown: Transaction[] = [];
  for (const entry of context.transactions) {
    if (entry.type !== 'expense') continue;
    const merchant = merchantName(entry);
    if (!merchant) continue;
    if (entry.category === 'other') { unknown.push(entry); continue; }
    if (!SPENDING_CATEGORIES.includes(entry.category)) continue;
    const matches = history.get(merchant) ?? [];
    matches.push(entry);
    history.set(merchant, matches);
  }
  const suggestions: PlanAction[] = [];
  for (const entry of unknown.sort((a, b) => b.date.localeCompare(a.date))) {
    const evidence = (history.get(merchantName(entry)) ?? []).filter(match => match.date <= entry.date);
    if (new Set(evidence.map(match => match.date)).size < 2 || new Set(evidence.map(match => match.category)).size !== 1) continue;
    suggestions.push({ id: `category-${entry.id}`, kind: 'category', entry, category: evidence[0].category, evidence: evidence.slice(-3) });
    if (suggestions.length === 6) break;
  }
  return suggestions;
}

function spendingHabits(transactions: Transaction[]) {
  return HABITS.flatMap(habit => {
    const rows = transactions.filter(entry => entry.category === habit.category && (entry.type === 'expense' || entry.type === 'refund') && habit.terms.test(normalizeDescription(entry.description)));
    const purchaseCount = rows.filter(entry => entry.type === 'expense').length;
    const total = rows.reduce((sum, entry) => sum + (entry.type === 'expense' ? entry.amount : -entry.amount), 0);
    return purchaseCount >= 2 && total > 0 ? [{ title: habit.title, purchaseCount, total, ids: rows.map(entry => entry.id) }] : [];
  }).sort((a, b) => b.total - a.total).slice(0, 3);
}

function goalProjection(state: FinanceState, profile: PlanProfile, month: string) {
  if (!profile.goalName) return null;
  const matches = state.goals.filter(goal => normalizeDescription(goal.name) === normalizeDescription(profile.goalName!));
  const existing = matches.length === 1 ? matches[0] : undefined;
  const target = profile.goalTarget ?? existing?.target;
  if (!target) return null;
  const targetMonth = profile.goalMonth ?? existing?.targetMonth;
  const goal = { name: existing?.name ?? profile.goalName, target, saved: existing?.saved ?? 0, ...(targetMonth ? { targetMonth } : {}) };
  const remaining = Math.max(0, target - goal.saved);
  const months = targetMonth && targetMonth >= month ? monthsApart(month, targetMonth) + 1 : null;
  const monthly = months === null ? null : Math.ceil(remaining / months);
  const changed = !existing || existing.target !== goal.target || existing.targetMonth !== goal.targetMonth;
  const action: PlanAction | null = changed && matches.length < 2 && (existing || state.goals.length < 100)
    ? { id: 'savings-goal', kind: 'goal', goal, existingId: existing?.id } : null;
  return { ...goal, remaining, monthly, months, action, ambiguous: matches.length > 1 };
}

/** Draft changes from recorded behavior and stated preferences. All values are integer minor units. */
export function buildMoneyPlan(state: FinanceState, profile: PlanProfile, asOf: string) {
  const context = ledgerContext(state, asOf);
  const { month, usual, current, spendingMonths, typicalIncome, lowIncome } = context;
  const income = profile.incomeMode === 'entered' ? profile.monthlyIncome ?? null
    : profile.incomeMode === 'variable' ? lowIncome : profile.incomeMode === 'unknown' ? null : typicalIncome;
  const fixed = new Map<string, number>();
  const bills = outstandingBills({ ...state, transactions: context.transactions }, month);
  const possibleBills = billCandidates(state, context);
  for (const bill of [...bills, ...possibleBills.map(candidate => candidate.bill)]) {
    const category = SPENDING_CATEGORIES.includes(bill.category) ? bill.category : 'other';
    fixed.set(category, (fixed.get(category) ?? 0) + bill.amount);
  }
  const budgets = new Map(state.budgets.map(budget => [budget.category, budget.limit]));
  const rows = SPENDING_CATEGORIES.map(category => {
    const observed = usual.get(category) ?? 0;
    const committed = fixed.get(category) ?? 0;
    const spent = Math.max(0, current.spending.get(category) ?? 0);
    const floor = Math.max(spent, committed);
    const previous = budgets.get(category) ?? null;
    const baseline = Math.max(floor, observed, previous ?? 0);
    const flexible = FLEXIBLE_CATEGORIES.has(category) && !profile.protectedCategories?.includes(category);
    return { category, observed, committed, floor, previous, baseline, flexible };
  });
  const projectedSpending = rows.reduce((total, row) => total + row.baseline, 0);
  const goal = goalProjection(state, profile, month);
  const canEstimate = income !== null && spendingMonths > 0;
  let needed = canEstimate ? Math.max(0, projectedSpending + (goal?.monthly ?? 0) - income) : 0;
  const actions: PlanAction[] = [];
  for (const row of rows.sort((a, b) => b.observed - a.observed)) {
    if (!row.baseline || row.category === 'other' || row.baseline > MAX_MONEY) continue;
    if (!spendingMonths && !row.committed) continue;
    const capacity = row.flexible ? Math.min(Math.floor(row.observed * MAX_CUT_SHARE), row.baseline - row.floor) : 0;
    const limit = row.baseline - Math.min(needed, capacity);
    if (row.previous === null || limit < row.previous) {
      actions.push({ id: `budget-${row.category}`, kind: 'budget', category: row.category, limit, previous: row.previous, usual: row.observed, flexible: limit < row.baseline });
      needed -= row.baseline - limit;
    }
  }
  if (goal?.action) actions.push(goal.action);
  actions.push(...possibleBills, ...categoryCandidates(context));

  const referenceMonth = [...context.byMonth.keys()].sort().reverse().find(period =>
    context.byMonth.get(period)!.some(entry => entry.type === 'expense' || entry.type === 'refund')) ?? month;
  const observedReference = aggregate(context.byMonth.get(referenceMonth) ?? []).spending;
  const findings = context.transactions.length ? reviewFinance({ ...state, transactions: context.transactions }, referenceMonth).findings
    .filter(finding => finding.id.startsWith('duplicate-') || finding.id === 'clarify-other' || finding.id.startsWith('change-') || finding.id.startsWith('budget-')).slice(0, 5) : [];
  const habits = spendingHabits(context.byMonth.get(referenceMonth) ?? []);
  const topCategories = [...usual.entries()].map(([category, typical]) => ({ category, amount: typical || Math.max(0, current.spending.get(category) ?? 0) }))
    .filter(row => row.amount > 0).sort((a, b) => b.amount - a.amount).slice(0, 4);
  return { month, referenceMonth, historyMonths: context.historyMonths, transactionCount: context.transactions.length,
    typicalIncome, incomeMonths: context.incomeMonths, spendingMonths, income, canEstimate, projectedSpending,
    recordedThisMonth: [...current.spending.values()].reduce((total, amount) => total + amount, 0),
    observedReference, rows, goal, topCategories, bills, findings, habits, actions };
}

export type MoneyPlan = ReturnType<typeof buildMoneyPlan>;

export function draftCashFlow(plan: MoneyPlan, selected: ReadonlySet<string>) {
  const limits = new Map(plan.actions.flatMap(action => action.kind === 'budget' && selected.has(action.id) ? [[action.category, action.limit] as const] : []));
  const spending = plan.rows.reduce((total, row) => total + (limits.get(row.category) ?? row.baseline), 0);
  const headroom = plan.canEstimate && plan.income !== null ? plan.income - spending : null;
  return { spending, headroom, limits };
}

export function planActionFinding(action: Extract<PlanAction, { kind: 'bill' | 'category' }>, detail: string): Finding {
  return { id: action.id, title: action.kind === 'bill' ? action.bill.name : action.entry.description, detail, severity: 'info',
    transactionIds: action.kind === 'category' ? [action.entry.id, ...action.evidence.map(entry => entry.id)] : action.evidence.map(entry => entry.id) };
}

export function applyMoneyPlan(state: FinanceState, profile: PlanProfile, plan: MoneyPlan, selected: ReadonlySet<string>, createId = () => crypto.randomUUID()) {
  const next = { ...state, budgets: [...state.budgets], bills: [...state.bills], goals: [...state.goals], transactions: [...state.transactions], planProfile: validatePlanProfile(profile) };
  for (const action of plan.actions) {
    if (!selected.has(action.id)) continue;
    switch (action.kind) {
      case 'budget': {
        const index = next.budgets.findIndex(item => item.category === action.category);
        if (index < 0) next.budgets.push({ id: createId(), category: action.category, limit: action.limit });
        else next.budgets[index] = { ...next.budgets[index], limit: action.limit };
        break;
      }
      case 'goal': {
        const index = next.goals.findIndex(item => item.id === action.existingId);
        if (index < 0) next.goals.push({ id: createId(), ...action.goal });
        else next.goals[index] = { ...action.goal, id: next.goals[index].id };
        break;
      }
      case 'bill': next.bills.push({ id: createId(), ...action.bill }); break;
      case 'category': next.transactions = next.transactions.map(entry => entry.id === action.entry.id ? { ...entry, category: action.category } : entry); break;
    }
  }
  return validateState(next);
}

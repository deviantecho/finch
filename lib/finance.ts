export type TransactionType = 'income' | 'expense' | 'transfer' | 'refund';
export interface Transaction { id: string; type: TransactionType; amount: number; category: string; description: string; date: string; createdAt: string }
export interface Budget { id: string; category: string; limit: number }
export interface Bill { id: string; name: string; amount: number; day: number; category: string; active: boolean }
export interface Goal { id: string; name: string; target: number; saved: number }
export interface Audit { id: string; date: string; action: string; detail: string }
export interface FinanceState { transactions: Transaction[]; budgets: Budget[]; bills: Bill[]; goals: Goal[]; audit: Audit[]; currency: 'INR'; openingBalance: number }
export const CATEGORIES = ['food', 'shopping', 'transport', 'housing', 'subscriptions', 'health', 'education', 'entertainment', 'other', 'salary', 'freelance'];
export const CATEGORY_COLORS: Record<string, string> = {
  food: '#39775f', shopping: '#98634b', transport: '#417b8e', housing: '#668047',
  subscriptions: '#78658d', health: '#9a5570', education: '#526c94', entertainment: '#9b6d35',
  other: '#63736b', salary: '#357451', freelance: '#53798a',
};
const MAX_MONEY = 100_000_000_000;
export const emptyState = (): FinanceState => ({ transactions: [], budgets: [], bills: [], goals: [], audit: [], currency: 'INR', openingBalance: 0 });

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string, max = 500): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`${label} is missing or too long.`);
  return value.trim();
}
function amount(value: unknown, label: string, allowZero = true): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < (allowZero ? 0 : 1) || value > MAX_MONEY) throw new Error(`${label} must be a valid whole number of paise.`);
  return value;
}
export function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === value && value >= '1900-01-01' && value <= '2199-12-31';
}
export function validTimestamp(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value) && validDate(value.slice(0, 10)) && !Number.isNaN(Date.parse(value));
}
function monthValue(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Choose a valid month.');
  return month;
}
function category(value: unknown): string {
  if (typeof value !== 'string' || !CATEGORIES.includes(value)) throw new Error('Unknown transaction category.');
  return value;
}
function uniqueIds<T extends { id: string }>(items: T[], label: string): T[] {
  if (new Set(items.map((x) => x.id)).size !== items.length) throw new Error(`${label} contains duplicate IDs.`);
  return items;
}
export function validateState(data: unknown): FinanceState {
  const s = record(data, 'Backup');
  if (s.currency !== 'INR') throw new Error('This version supports INR only.');
  const list = (key: string, maximum: number): unknown[] => {
    if (!Array.isArray(s[key]) || s[key].length > maximum) throw new Error(`${key} must be a list of at most ${maximum} items.`);
    return s[key] as unknown[];
  };
  const transactions = uniqueIds(list('transactions', 10000).map((value): Transaction => {
    const t = record(value, 'Transaction');
    if (!['income', 'expense', 'transfer', 'refund'].includes(String(t.type))) throw new Error('Invalid transaction type.');
    if (!validDate(t.date)) throw new Error('Invalid transaction date.');
    const createdAt = text(t.createdAt, 'Created at', 64);
    if (!validTimestamp(createdAt)) throw new Error('Invalid creation timestamp; use ISO format with a timezone.');
    return { id: text(t.id, 'Transaction ID', 100), type: t.type as TransactionType, amount: amount(t.amount, 'Transaction amount', false), category: category(t.category), description: text(t.description, 'Description'), date: t.date, createdAt };
  }), 'Transactions');
  const budgets = uniqueIds(list('budgets', 100).map((value): Budget => { const b = record(value, 'Budget'); return { id: text(b.id, 'Budget ID', 100), category: category(b.category), limit: amount(b.limit, 'Budget limit') }; }), 'Budgets');
  if (new Set(budgets.map((b) => b.category)).size !== budgets.length) throw new Error('Only one budget per category is supported.');
  const bills = uniqueIds(list('bills', 100).map((value): Bill => {
    const b = record(value, 'Bill');
    if (!Number.isInteger(b.day) || Number(b.day) < 1 || Number(b.day) > 31 || typeof b.active !== 'boolean') throw new Error('Invalid bill schedule.');
    return { id: text(b.id, 'Bill ID', 100), name: text(b.name, 'Bill name', 100), amount: amount(b.amount, 'Bill amount', false), day: Number(b.day), category: category(b.category), active: b.active };
  }), 'Bills');
  const goals = uniqueIds(list('goals', 100).map((value): Goal => { const g = record(value, 'Goal'); return { id: text(g.id, 'Goal ID', 100), name: text(g.name, 'Goal name', 100), target: amount(g.target, 'Goal target', false), saved: amount(g.saved, 'Goal saved') }; }), 'Goals');
  const audit = uniqueIds(list('audit', 2000).map((value): Audit => { const a = record(value, 'History'); const date = text(a.date, 'History date', 64); if (!validTimestamp(date)) throw new Error('Invalid history timestamp; use ISO format with a timezone.'); return { id: text(a.id, 'History ID', 100), date, action: text(a.action, 'History action', 100), detail: text(a.detail, 'History detail', 1000) }; }), 'History');
  return { transactions, budgets, bills, goals, audit, currency: 'INR', openingBalance: amount(s.openingBalance, 'Opening balance') };
}
export function toMinor(value: string): number {
  const input = value.trim().replace(/^₹\s*/, '');
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(input)) throw new Error('Enter a positive amount with up to two decimal places.');
  const [whole, decimal = ''] = input.replaceAll(',', '').split('.');
  const result = Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
  return amount(result, 'Amount', false);
}
export function money(paise: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: paise % 100 === 0 ? 0 : 2 }).format(paise / 100);
}
type Selection = { search?: string; type?: string; category?: string; month?: string };
type TestTransaction = (transaction: Transaction) => boolean;

function makeSelectionTests(selection: Selection): TestTransaction[] {
  const checks: TestTransaction[] = [];
  const { type, category, month, search } = selection;
  if (type && type !== 'all') checks.push((entry) => entry.type === type);
  if (category && category !== 'all') checks.push((entry) => entry.category === category);
  if (month) checks.push((entry) => entry.date.substring(0, 7) === month);
  if (search) {
    const needle = search.toLowerCase();
    checks.push((entry) => entry.description.toLowerCase().includes(needle) || entry.category.toLowerCase().includes(needle));
  }
  return checks;
}

/** Preserves both input ordering and the original transaction objects. */
export function filterTransactions(transactions: Transaction[], selection: Selection = {}): Transaction[] {
  const checks = makeSelectionTests(selection);
  const selected: Transaction[] = [];
  for (const transaction of transactions) {
    let keep = true;
    for (const check of checks) {
      if (!check(transaction)) { keep = false; break; }
    }
    if (keep) selected.push(transaction);
  }
  return selected;
}

export function normalizeDescription(value: string): string { return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim(); }
export function transactionFingerprint(t: Transaction): string { return `${t.date}|${t.type}|${t.amount}|${normalizeDescription(t.description) || t.description.normalize('NFKC').trim().toLowerCase()}`; }
export function outstandingBills(state: FinanceState, month: string) {
  monthValue(month);
  const lastDay = new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate();
  const bills = state.bills.filter((b) => b.active);
  const allocated = new Map<string, Transaction[]>();
  // A payment can satisfy only one schedule. Prefer the most specific merchant,
  // then the nearest due day. Tied matches remain unresolved for user review.
  for (const t of filterTransactions(state.transactions, { month })) {
    if (t.type !== 'expense' && t.type !== 'refund') continue;
    const description = ` ${normalizeDescription(t.description)} `;
    const candidates = bills.map(bill => ({ bill, merchant: normalizeDescription(bill.name), distance: Math.abs(Number(t.date.slice(8)) - Math.min(lastDay, bill.day)) }))
      .filter(({ bill, merchant }) => merchant && t.category === bill.category && description.includes(` ${merchant} `))
      .sort((a, b) => b.merchant.length - a.merchant.length || a.distance - b.distance);
    const winner = candidates[0];
    if (!winner) continue;
    if (candidates[1] && candidates[1].merchant.length === winner.merchant.length && candidates[1].distance === winner.distance) continue;
    allocated.set(winner.bill.id, [...(allocated.get(winner.bill.id) || []), t]);
  }
  return bills.map((bill) => {
    const matches = allocated.get(bill.id) || [];
    const paid = Math.max(0, matches.reduce((sum, t) => sum + (t.type === 'refund' ? -t.amount : t.amount), 0));
    return { ...bill, dueDate: `${month}-${String(Math.min(lastDay, bill.day)).padStart(2, '0')}`, paid, remaining: Math.max(0, bill.amount - paid), transactionIds: matches.map((t) => t.id) };
  });
}
/** An expense contribution is negative for a refund and zero for money movement. */
function netSpend(entry: Transaction): number {
  switch (entry.type) {
    case 'expense': return entry.amount;
    case 'refund': return -entry.amount;
    default: return 0;
  }
}

function balanceMovement(entry: Transaction): number {
  switch (entry.type) {
    case 'income':
    case 'refund': return entry.amount;
    case 'expense': return -entry.amount;
    case 'transfer': return 0;
  }
}

export function summary(state: FinanceState, month: string) {
  monthValue(month);
  let income = 0;
  let expense = 0;
  let refunds = 0;
  let balance = state.openingBalance;
  const categoryAmounts = new Map<string, number>();

  for (const entry of state.transactions) {
    const period = entry.date.substring(0, 7);
    if (period > month) continue;
    balance += balanceMovement(entry);
    if (period !== month) continue;

    if (entry.type === 'income') income += entry.amount;
    if (entry.type === 'refund') refunds += entry.amount;
    if (entry.type === 'expense' || entry.type === 'refund') {
      const contribution = netSpend(entry);
      expense += contribution;
      categoryAmounts.set(entry.category, (categoryAmounts.get(entry.category) ?? 0) + contribution);
    }
  }

  let budgetTotal = 0;
  for (const plan of state.budgets) budgetTotal += plan.limit;
  let upcomingTotal = 0;
  for (const obligation of outstandingBills(state, month)) upcomingTotal += obligation.remaining;

  return {
    income,
    expense,
    refunds,
    balance,
    budgetTotal,
    remainingBudget: budgetTotal - expense,
    upcomingTotal,
    availableAfterBills: balance - upcomingTotal,
    categoryTotals: Object.fromEntries(categoryAmounts) as Record<string, number>,
  };
}

export function monthlyTrend(state: FinanceState): { month: string; income: number; expense: number }[] {
  const periods = new Map<string, { month: string; income: number; expense: number }>();
  for (const entry of state.transactions) {
    const month = entry.date.substring(0, 7);
    let bucket = periods.get(month);
    if (!bucket) {
      bucket = { month, income: 0, expense: 0 };
      periods.set(month, bucket);
    }
    if (entry.type === 'income') bucket.income += entry.amount;
    bucket.expense += netSpend(entry);
  }

  const months = Array.from(periods.keys()).sort();
  const result: { month: string; income: number; expense: number }[] = [];
  for (let index = Math.max(0, months.length - 6); index < months.length; index += 1) {
    result.push({ ...periods.get(months[index])! });
  }
  return result;
}

export interface Finding { id: string; title: string; detail: string; severity: 'info' | 'warning' | 'success'; transactionIds: string[] }
export interface FinanceReview { summary: string; findings: Finding[]; tools: { name: string; detail: string }[] }
export function reviewFinance(state: FinanceState, month: string): FinanceReview {
  const current = summary(state, month);
  const tx = filterTransactions(state.transactions, { month });
  const findings: Finding[] = [];
  const previousDate = new Date(`${month}-01T12:00:00Z`); previousDate.setUTCMonth(previousDate.getUTCMonth() - 1);
  const previousMonth = previousDate.toISOString().slice(0, 7);
  const previous = summary(state, previousMonth);
  const groups = new Map<string, Transaction[]>();
  for (const t of tx) { const key = transactionFingerprint(t); groups.set(key, [...(groups.get(key) || []), t]); }
  for (const entries of groups.values()) if (entries.length > 1) findings.push({ id: `duplicate-${entries[0].id}`, title: 'Possible duplicate payment', detail: `${entries.length} records share the date, description and ${money(entries[0].amount)} amount for ${entries[0].description}. They may be separate purchases; review before removing anything.`, severity: 'warning', transactionIds: entries.map((t) => t.id) });
  for (const budget of state.budgets) {
    const spent = current.categoryTotals[budget.category] || 0;
    if (spent > budget.limit) findings.push({ id: `budget-${budget.id}`, title: `${budget.category[0].toUpperCase() + budget.category.slice(1)} is over budget`, detail: `${money(spent)} net spending against ${money(budget.limit)} planned, a difference of ${money(spent - budget.limit)}. Refunds are included.`, severity: 'warning', transactionIds: tx.filter((t) => t.category === budget.category && (t.type === 'expense' || t.type === 'refund')).map((t) => t.id) });
  }
  for (const [cat, spent] of Object.entries(current.categoryTotals)) {
    const before = previous.categoryTotals[cat] || 0;
    if (before > 0 && spent > before * 1.3 && spent - before >= 50000) findings.push({ id: `change-${cat}`, title: `${cat[0].toUpperCase() + cat.slice(1)} spending increased`, detail: `${money(spent)} in ${month}, compared with ${money(before)} in ${previousMonth} (${Math.round((spent / before - 1) * 100)}% higher). These are totals for each month's recorded data, not a prediction.`, severity: 'info', transactionIds: tx.filter((t) => t.category === cat && t.type !== 'transfer').map((t) => t.id) });
  }
  const unknown = tx.filter((t) => t.type === 'expense' && t.category === 'other');
  if (unknown.length) findings.push({ id: 'clarify-other', title: `${unknown.length} payment${unknown.length === 1 ? '' : 's'} could use a category`, detail: `Review ${unknown.slice(0, 3).map((t) => `${t.description} (${money(t.amount)})`).join(', ')}. A category can improve your budget picture; a merchant name alone does not prove the purpose.`, severity: 'info', transactionIds: unknown.map((t) => t.id) });
  const unpaid = outstandingBills(state, month).filter((b) => b.remaining > 0);
  if (unpaid.length) findings.push({ id: 'upcoming-bills', title: `${money(current.upcomingTotal)} in unmatched bills`, detail: `${unpaid.map((b) => `${b.name}: ${money(b.remaining)} due ${b.dueDate}`).join('; ')}. No full matching payment was found in this month's records. Confirm actual payment status before acting.`, severity: 'warning', transactionIds: unpaid.flatMap((b) => b.transactionIds) });
  for (const bill of state.bills.filter((b) => b.active && b.category === 'subscriptions')) {
    const merchant = normalizeDescription(bill.name);
    const match = (t: Transaction) => t.type === 'expense' && t.category === bill.category && !!merchant && ` ${normalizeDescription(t.description)} `.includes(` ${merchant} `);
    const now = tx.filter(match).sort((a, b) => b.date.localeCompare(a.date))[0];
    const prior = filterTransactions(state.transactions, { month: previousMonth }).filter(match).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (now && prior && now.amount > prior.amount) findings.push({ id: `price-${bill.id}`, title: `${bill.name} payment increased`, detail: `Latest payment was ${money(now.amount)}, compared with ${money(prior.amount)} last month. Check whether your plan, usage or pricing changed.`, severity: 'info', transactionIds: [now.id, prior.id] });
  }
  if (tx.length && !findings.length) findings.push({ id: 'review-clear', title: 'No review flags in these records', detail: 'No flags found in the available records. Budget and bill checks depend on the budgets and recurring bills you configure; unrecorded activity is not covered.', severity: 'success', transactionIds: [] });
  const description = tx.length ? `${tx.length} transactions reviewed for ${month}. Net spending is ${money(current.expense)}; ${money(current.upcomingTotal)} of confirmed bills remains unmatched. Recorded balance after those bills: ${money(current.availableAfterBills)}. This estimate excludes unrecorded spending and unconfirmed future income.` : `No transactions recorded for ${month}. Add expenses or import a CSV to start your review.`;
  return { summary: description, findings, tools: [{ name: 'query_transactions', detail: `Read ${tx.length} records for ${month}; transfers excluded from spending.` }, { name: 'calculate_budget', detail: 'Calculated totals using integer paise and subtracted recorded refunds.' }, { name: 'compare_periods', detail: `Compared recorded totals with ${previousMonth}.` }, { name: 'check_bills', detail: `Matched payments against ${state.bills.filter((b) => b.active).length} confirmed recurring bills.` }, { name: 'inspect_duplicates', detail: 'Compared dates, amounts, types and normalized descriptions without deleting records.' }] };
}

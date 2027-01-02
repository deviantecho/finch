export type TransactionType = 'income' | 'expense' | 'transfer' | 'refund';
export interface Transaction { id: string; type: TransactionType; amount: number; category: string; description: string; date: string; createdAt: string }
export interface Budget { id: string; category: string; limit: number }
export interface Bill { id: string; name: string; amount: number; day: number; category: string; active: boolean }
export interface Goal { id: string; name: string; target: number; saved: number; targetMonth?: string }
export interface Audit { id: string; date: string; action: string; detail: string }
export const PLAN_PRIORITIES = ['budget', 'saving', 'transactions', 'bills'] as const;
export const PLAN_INCOME_MODES = ['recorded', 'variable', 'entered', 'unknown'] as const;
export interface PlanProfile {
  priority?: typeof PLAN_PRIORITIES[number];
  incomeMode?: typeof PLAN_INCOME_MODES[number];
  monthlyIncome?: number;
  protectedCategories?: string[];
  goalName?: string;
  goalTarget?: number;
  goalMonth?: string;
}
export interface FinanceState { transactions: Transaction[]; budgets: Budget[]; bills: Bill[]; goals: Goal[]; audit: Audit[]; currency: string; openingBalance: number; planProfile?: PlanProfile }
export const CATEGORIES = ['food', 'shopping', 'transport', 'housing', 'subscriptions', 'health', 'education', 'entertainment', 'other', 'salary', 'freelance'];
export const SPENDING_CATEGORIES = CATEGORIES.filter(category => category !== 'salary' && category !== 'freelance');
export const CATEGORY_COLORS: Record<string, string> = {
  food: '#376a9e', shopping: '#98634b', transport: '#417b8e', housing: '#666a9a',
  subscriptions: '#78658d', health: '#9a5570', education: '#526c94', entertainment: '#9b6d35',
  other: '#657587', salary: '#345f96', freelance: '#53798a',
};
export const MAX_MONEY = 100_000_000_000;
export const DEFAULT_CURRENCY = 'INR';
// Older WebViews can format currencies but do not expose a list of codes.
export const CURRENCIES = Intl.supportedValuesOf?.('currency') ?? (
  'AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HRK HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SLL SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XCG XDR XOF XPF XSU YER ZAR ZMW ZWG ZWL'
).split(' ');
const currencyCodes = new Set(CURRENCIES);
const currencyNames = Intl.DisplayNames && new Intl.DisplayNames('en', { type: 'currency' });
const currencyFormats = new Map<string, { format: Intl.NumberFormat; digits: number; symbol: string }>();
export const emptyState = (): FinanceState => ({ transactions: [], budgets: [], bills: [], goals: [], audit: [], currency: DEFAULT_CURRENCY, openingBalance: 0 });

export function isSupportedCurrency(value: unknown): value is string {
  return typeof value === 'string' && currencyCodes.has(value);
}

export function currencyName(currency: string) { return currencyNames?.of(currency) ?? currency; }

function currencyFormat(currency: string) {
  const cached = currencyFormats.get(currency);
  if (cached) return cached;
  if (!isSupportedCurrency(currency)) throw new Error('Choose a supported workspace currency.');
  const format = new Intl.NumberFormat(currency === DEFAULT_CURRENCY ? 'en-IN' : 'en-US', {
    style: 'currency', currency, trailingZeroDisplay: 'stripIfInteger',
  });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  const symbol = format.formatToParts(0).find(part => part.type === 'currency')?.value ?? currency;
  const options = { format, digits, symbol };
  currencyFormats.set(currency, options);
  return options;
}

export function currencySymbol(currency: string) { return currencyFormat(currency).symbol; }
export function minorUnitScale(currency: string) { return 10 ** currencyFormat(currency).digits; }

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object.`);
  return value as Record<string, unknown>;
}
function text(value: unknown, label: string, max = 500): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`${label} is missing or too long.`);
  return value.trim();
}
function amount(value: unknown, label: string, allowZero = true): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < (allowZero ? 0 : 1) || value > MAX_MONEY) throw new Error(`${label} must be a valid amount in the currency’s smallest unit.`);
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
function planMonth(value: unknown): string {
  if (typeof value !== 'string' || !validDate(`${value}-01`)) throw new Error('Choose a valid target month.');
  return value;
}
export function validatePlanProfile(value: unknown): PlanProfile {
  const data = record(value, 'Money plan preferences');
  const profile: PlanProfile = {};
  if (data.priority !== undefined) {
    if (!PLAN_PRIORITIES.includes(data.priority as typeof PLAN_PRIORITIES[number])) throw new Error('Choose a planning priority.');
    profile.priority = data.priority as typeof PLAN_PRIORITIES[number];
  }
  if (data.incomeMode !== undefined) {
    if (!PLAN_INCOME_MODES.includes(data.incomeMode as typeof PLAN_INCOME_MODES[number])) throw new Error('Choose how to estimate income.');
    profile.incomeMode = data.incomeMode as typeof PLAN_INCOME_MODES[number];
  }
  if (data.monthlyIncome !== undefined && profile.incomeMode === 'entered') profile.monthlyIncome = amount(data.monthlyIncome, 'Planning income');
  if (data.protectedCategories !== undefined) {
    if (!Array.isArray(data.protectedCategories) || data.protectedCategories.length > SPENDING_CATEGORIES.length || data.protectedCategories.some(item => !SPENDING_CATEGORIES.includes(item))) throw new Error('Choose valid spending categories.');
    profile.protectedCategories = [...new Set(data.protectedCategories as string[])];
  }
  if (data.goalName !== undefined) profile.goalName = text(data.goalName, 'Goal name', 100);
  if (data.goalTarget !== undefined) profile.goalTarget = amount(data.goalTarget, 'Goal target', false);
  if (data.goalMonth !== undefined) profile.goalMonth = planMonth(data.goalMonth);
  return profile;
}
export function validateState(data: unknown): FinanceState {
  const s = record(data, 'Backup');
  if (!isSupportedCurrency(s.currency)) throw new Error('Choose a supported workspace currency.');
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
  const goals = uniqueIds(list('goals', 100).map((value): Goal => {
    const g = record(value, 'Goal');
    return { id: text(g.id, 'Goal ID', 100), name: text(g.name, 'Goal name', 100), target: amount(g.target, 'Goal target', false), saved: amount(g.saved, 'Goal saved'), ...(g.targetMonth === undefined ? {} : { targetMonth: planMonth(g.targetMonth) }) };
  }), 'Goals');
  const audit = uniqueIds(list('audit', 2000).map((value): Audit => { const a = record(value, 'History'); const date = text(a.date, 'History date', 64); if (!validTimestamp(date)) throw new Error('Invalid history timestamp; use ISO format with a timezone.'); return { id: text(a.id, 'History ID', 100), date, action: text(a.action, 'History action', 100), detail: text(a.detail, 'History detail', 1000) }; }), 'History');
  return { transactions, budgets, bills, goals, audit, currency: s.currency, openingBalance: amount(s.openingBalance, 'Opening balance'), ...(s.planProfile === undefined ? {} : { planProfile: validatePlanProfile(s.planProfile) }) };
}

export function toMinor(value: string, currency = DEFAULT_CURRENCY, allowZero = false): number {
  const { digits, symbol } = currencyFormat(currency);
  const trimmed = value.trim();
  const prefix = [currency, symbol].find(token => trimmed.startsWith(token));
  const input = prefix ? trimmed.slice(prefix.length).trimStart() : trimmed;
  const validNumber = /^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d+)?$/;
  const formatError = digits ? `Enter an amount in ${currency} with up to ${digits} decimal places.` : `Enter a whole amount in ${currency}.`;
  if (!validNumber.test(input)) throw new Error(formatError);
  const [whole, decimal = ''] = input.replaceAll(',', '').split('.');
  if (decimal.length > digits) throw new Error(formatError);
  const result = Number(whole) * 10 ** digits + Number(decimal.padEnd(digits, '0'));
  return amount(result, 'Amount', allowZero);
}

export function decimalAmount(value: number, currency = DEFAULT_CURRENCY): string {
  const { digits } = currencyFormat(currency);
  const scale = 10 ** digits;
  const absolute = Math.abs(value);
  const fraction = digits ? `.${String(absolute % scale).padStart(digits, '0')}` : '';
  return `${value < 0 ? '-' : ''}${Math.trunc(absolute / scale)}${fraction}`;
}

export function money(value: number, currency = DEFAULT_CURRENCY): string {
  const { format, digits } = currencyFormat(currency);
  return format.format(value / 10 ** digits);
}

/** Change the unit used for a single workspace with exact decimal rescaling. */
export function changeWorkspaceCurrency(state: FinanceState, currency: string): FinanceState {
  if (currency === state.currency) return state;
  const from = minorUnitScale(state.currency);
  const to = minorUnitScale(currency);
  const multiplier = Math.max(1, to / from);
  const divisor = Math.max(1, from / to);
  function rescale(value: number) {
    if (value % divisor) throw new Error(`${currency} cannot express some of the recorded decimal amounts. Edit those amounts before switching.`);
    const result = value / divisor * multiplier;
    if (result > MAX_MONEY) throw new Error(`Some recorded amounts exceed Finch’s limit for ${currency}.`);
    return result;
  }
  return {
    ...state, currency, openingBalance: rescale(state.openingBalance),
    transactions: state.transactions.map(entry => ({ ...entry, amount: rescale(entry.amount) })),
    budgets: state.budgets.map(entry => ({ ...entry, limit: rescale(entry.limit) })),
    bills: state.bills.map(entry => ({ ...entry, amount: rescale(entry.amount) })),
    goals: state.goals.map(entry => ({ ...entry, target: rescale(entry.target), saved: rescale(entry.saved) })),
    ...(state.planProfile ? { planProfile: {
      ...state.planProfile,
      ...(state.planProfile.monthlyIncome === undefined ? {} : { monthlyIncome: rescale(state.planProfile.monthlyIncome) }),
      ...(state.planProfile.goalTarget === undefined ? {} : { goalTarget: rescale(state.planProfile.goalTarget) }),
    } } : {}),
  };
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
  const merchants = bills.map(bill => ({ bill, merchant: normalizeDescription(bill.name), day: Math.min(lastDay, bill.day) }));
  const allocated = new Map<string, Transaction[]>();
  // A payment can satisfy only one schedule. Prefer the most specific merchant,
  // then the nearest due day. Tied matches remain unresolved for user review.
  for (const t of filterTransactions(state.transactions, { month })) {
    if (t.type !== 'expense' && t.type !== 'refund') continue;
    const description = ` ${normalizeDescription(t.description)} `;
    const day = Number(t.date.slice(8));
    const candidates = merchants
      .filter(({ bill, merchant }) => merchant && t.category === bill.category && description.includes(` ${merchant} `))
      .map(({ bill, merchant, day: due }) => ({ bill, merchant, distance: Math.abs(day - due) }))
      .sort((a, b) => b.merchant.length - a.merchant.length || a.distance - b.distance);
    const winner = candidates[0];
    if (!winner) continue;
    if (candidates[1] && candidates[1].merchant.length === winner.merchant.length && candidates[1].distance === winner.distance) continue;
    const group = allocated.get(winner.bill.id);
    if (group) group.push(t);
    else allocated.set(winner.bill.id, [t]);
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
  const displayMoney = (value: number) => money(value, state.currency);
  const current = summary(state, month);
  const tx = filterTransactions(state.transactions, { month });
  const findings: Finding[] = [];
  const previousDate = new Date(`${month}-01T12:00:00Z`); previousDate.setUTCMonth(previousDate.getUTCMonth() - 1);
  const previousMonth = previousDate.toISOString().slice(0, 7);
  const previous = summary(state, previousMonth);
  const minimumIncrease = state.currency === DEFAULT_CURRENCY ? 50_000 : Math.max(1, Math.ceil(previous.expense / 100));
  const groups = new Map<string, Transaction[]>();
  for (const t of tx) {
    const key = transactionFingerprint(t);
    const matches = groups.get(key);
    if (matches) matches.push(t);
    else groups.set(key, [t]);
  }
  for (const entries of groups.values()) if (entries.length > 1) findings.push({ id: `duplicate-${entries[0].id}`, title: 'Possible duplicate payment', detail: `${entries.length} records share the date, description and ${displayMoney(entries[0].amount)} amount for ${entries[0].description}. They may be separate purchases; review before removing anything.`, severity: 'warning', transactionIds: entries.map((t) => t.id) });
  for (const budget of state.budgets) {
    const spent = current.categoryTotals[budget.category] || 0;
    if (spent > budget.limit) findings.push({ id: `budget-${budget.id}`, title: `${budget.category[0].toUpperCase() + budget.category.slice(1)} is over budget`, detail: `${displayMoney(spent)} net spending against ${displayMoney(budget.limit)} planned, a difference of ${displayMoney(spent - budget.limit)}. Refunds are included.`, severity: 'warning', transactionIds: tx.filter((t) => t.category === budget.category && (t.type === 'expense' || t.type === 'refund')).map((t) => t.id) });
  }
  for (const [cat, spent] of Object.entries(current.categoryTotals)) {
    const before = previous.categoryTotals[cat] || 0;
    if (before > 0 && spent > before * 1.3 && spent - before >= minimumIncrease) findings.push({ id: `change-${cat}`, title: `${cat[0].toUpperCase() + cat.slice(1)} spending increased`, detail: `${displayMoney(spent)} in ${month}, compared with ${displayMoney(before)} in ${previousMonth} (${Math.round((spent / before - 1) * 100)}% higher). These are totals for each month's recorded data, not a prediction.`, severity: 'info', transactionIds: tx.filter((t) => t.category === cat && t.type !== 'transfer').map((t) => t.id) });
  }
  const unknown = tx.filter((t) => t.type === 'expense' && t.category === 'other');
  if (unknown.length) findings.push({ id: 'clarify-other', title: `${unknown.length} payment${unknown.length === 1 ? '' : 's'} could use a category`, detail: `Review ${unknown.slice(0, 3).map((t) => `${t.description} (${displayMoney(t.amount)})`).join(', ')}. A category can improve your budget picture; a merchant name alone does not prove the purpose.`, severity: 'info', transactionIds: unknown.map((t) => t.id) });
  const unpaid = outstandingBills(state, month).filter((b) => b.remaining > 0);
  if (unpaid.length) findings.push({ id: 'upcoming-bills', title: `${displayMoney(current.upcomingTotal)} in unmatched bills`, detail: `${unpaid.map((b) => `${b.name}: ${displayMoney(b.remaining)} due ${b.dueDate}`).join('; ')}. No full matching payment was found in this month's records. Confirm actual payment status before acting.`, severity: 'warning', transactionIds: unpaid.flatMap((b) => b.transactionIds) });
  for (const bill of state.bills.filter((b) => b.active && b.category === 'subscriptions')) {
    const merchant = normalizeDescription(bill.name);
    const match = (t: Transaction) => t.type === 'expense' && t.category === bill.category && !!merchant && ` ${normalizeDescription(t.description)} `.includes(` ${merchant} `);
    const now = tx.filter(match).sort((a, b) => b.date.localeCompare(a.date))[0];
    const prior = filterTransactions(state.transactions, { month: previousMonth }).filter(match).sort((a, b) => b.date.localeCompare(a.date))[0];
    if (now && prior && now.amount > prior.amount) findings.push({ id: `price-${bill.id}`, title: `${bill.name} payment increased`, detail: `Latest payment was ${displayMoney(now.amount)}, compared with ${displayMoney(prior.amount)} last month. Check whether your plan, usage or pricing changed.`, severity: 'info', transactionIds: [now.id, prior.id] });
  }
  if (tx.length && !findings.length) findings.push({ id: 'review-clear', title: 'No review flags in these records', detail: 'No flags found in the available records. Budget and bill checks depend on the budgets and recurring bills you configure; unrecorded activity is not covered.', severity: 'success', transactionIds: [] });
  const description = tx.length ? `${tx.length} transactions reviewed for ${month}. Net spending is ${displayMoney(current.expense)}; ${displayMoney(current.upcomingTotal)} of confirmed bills remains unmatched. Recorded balance after those bills: ${displayMoney(current.availableAfterBills)}. This estimate excludes unrecorded spending and unconfirmed future income.` : `No transactions recorded for ${month}. Add expenses or import a CSV to start your review.`;
  return { summary: description, findings, tools: [{ name: 'query_transactions', detail: `Read ${tx.length} records for ${month}; transfers excluded from spending.` }, { name: 'calculate_budget', detail: 'Calculated totals in the currency’s smallest unit and subtracted recorded refunds.' }, { name: 'compare_periods', detail: `Compared recorded totals with ${previousMonth}.` }, { name: 'check_bills', detail: `Matched payments against ${state.bills.filter((b) => b.active).length} confirmed recurring bills.` }, { name: 'inspect_duplicates', detail: 'Compared dates, amounts, types and normalized descriptions without deleting records.' }] };
}

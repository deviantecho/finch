import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

// Uses Node's own TypeScript erasure, so financial tests need no test framework
// or running app. Data URLs resolve the two local module imports for native ESM.
const source = (name: string) => readFileSync(new URL(`./${name}.ts`, import.meta.url), 'utf8');
const moduleURL = (value: string) => `data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(value)).toString('base64')}`;
const financeURL = moduleURL(source('finance'));
const finance = await import(financeURL) as typeof import('./finance');
const csv = await import(moduleURL(source('csv').replace("'./finance'", JSON.stringify(financeURL)))) as typeof import('./csv');
const seed = await import(moduleURL(source('seed').replace("'./finance'", JSON.stringify(financeURL)))) as typeof import('./seed');
const tx = (overrides: Partial<import('./finance').Transaction> = {}): import('./finance').Transaction => ({ id: 'one', type: 'expense', amount: 10000, category: 'food', description: 'Lunch', date: '2026-11-10', createdAt: '2026-11-10T12:00:00Z', ...overrides });

test('money is converted to integer paise without floating point addition', () => {
  assert.equal(finance.toMinor('0.10') + finance.toMinor('0.20'), 30);
  assert.equal(finance.toMinor('₹1,23,456.78'), 12345678);
  assert.equal(finance.toMinor('1,234,567.89'), 123456789);
  for (const value of ['0', '-1', '1.001', 'NaN', '1e3', '1,2', '1.2.3', '9999999999999999999']) assert.throws(() => finance.toMinor(value));
});
test('workspace amounts use the correct precision for dollars, yen and dinars', () => {
  assert.equal(finance.toMinor('$123.45', 'USD'), 12345);
  assert.equal(finance.toMinor('12,345', 'JPY'), 12345);
  assert.equal(finance.toMinor('KWD 12.345', 'KWD'), 12345);
  assert.equal(finance.toMinor('0', 'JPY', true), 0);
  assert.throws(() => finance.toMinor('12.01', 'JPY'), /whole amount/);
  assert.throws(() => finance.toMinor('₹123.45', 'USD'), /USD/);
  assert.throws(() => finance.toMinor('12.3456', 'KWD'), /three|3 decimal/);
  assert.equal(finance.decimalAmount(12345, 'USD'), '123.45');
  assert.equal(finance.decimalAmount(12345, 'JPY'), '12345');
  assert.equal(finance.decimalAmount(12345, 'KWD'), '12.345');
  assert.equal(finance.money(12345, 'USD'), '$123.45');
  assert.equal(finance.money(12345, 'JPY'), '¥12,345');
  assert.match(finance.money(12345, 'KWD'), /^KWD\s12\.345$/);
});

test('switching currency preserves recorded numbers and rejects any loss of precision', () => {
  const original = {
    ...finance.emptyState(),
    openingBalance: 10050,
    transactions: [tx({ amount: 1250 })],
    budgets: [{ id: 'food-budget', category: 'food', limit: 5000 }],
    bills: [{ id: 'bill', name: 'Internet', category: 'housing', amount: 15075, day: 1, active: true }],
    goals: [{ id: 'goal', name: 'Emergency fund', target: 100000, saved: 1000 }],
  };
  const changed = finance.changeWorkspaceCurrency(original, 'KWD');
  assert.equal(changed.currency, 'KWD');
  assert.equal(changed.openingBalance, 100500);
  assert.equal(changed.transactions[0].amount, 12500);
  assert.equal(changed.budgets[0].limit, 50000);
  assert.equal(changed.bills[0].amount, 150750);
  assert.deepEqual([changed.goals[0].target, changed.goals[0].saved], [1000000, 10000]);
  assert.deepEqual(finance.validateState(changed), changed);
  assert.deepEqual(finance.changeWorkspaceCurrency(changed, 'INR'), original);
  assert.throws(() => finance.changeWorkspaceCurrency(original, 'JPY'), /cannot express/);
  assert.equal(finance.changeWorkspaceCurrency({ ...finance.emptyState(), openingBalance: 4500 }, 'JPY').openingBalance, 45);
  assert.equal(original.transactions[0].amount, 1250);
  assert.equal(original.currency, 'INR');
});

test('guided review displays amounts from the active workspace', () => {
  const state = {
    ...finance.emptyState(),
    currency: 'USD',
    transactions: [tx({ id: 'before', date: '2026-10-10', amount: 2000 }), tx({ amount: 3000 })],
    budgets: [{ id: 'food-budget', category: 'food', limit: 2500 }],
  };
  const result = finance.reviewFinance(state, '2026-11');
  assert.match(result.summary, /Net spending is \$30/);
  assert.match(result.findings.find(finding => finding.id === 'budget-food-budget')?.detail ?? '', /difference of \$5/);
  assert.match(result.findings.find(finding => finding.id === 'change-food')?.detail ?? '', /compared with \$20/);
});

test('refunds reduce expense and transfers never count as spending or income', () => {
  const state = finance.emptyState();
  state.openingBalance = 10000;
  state.transactions = [tx({ id: 'salary', type: 'income', amount: 100000 }), tx({ id: 'spend', amount: 20000 }), tx({ id: 'refund', type: 'refund', amount: 5000 }), tx({ id: 'transfer', type: 'transfer', amount: 70000 })];
  const result = finance.summary(state, '2026-11');
  assert.equal(result.income, 100000); assert.equal(result.expense, 15000); assert.equal(result.refunds, 5000); assert.equal(result.balance, 95000);
  assert.equal(result.categoryTotals.food, 15000);
  assert.deepEqual(finance.monthlyTrend(state), [{ month: '2026-11', income: 100000, expense: 15000 }]);
});
test('selected-month balances exclude later transactions but include earlier history', () => {
  const state = finance.emptyState();
  state.transactions = [tx({ id: 'earlier', date: '2026-10-10', type: 'income', amount: 30000 }), tx({ id: 'current', amount: 10000 }), tx({ id: 'future', date: '2026-12-10', amount: 20000 })];
  assert.equal(finance.summary(state, '2026-11').balance, 20000);
  assert.equal(finance.summary(state, '2026-11').expense, 10000);
});
test('confirmed payments remove outstanding bills and partial payments reduce them', () => {
  const state = finance.emptyState();
  state.bills = [{ id: 'rent', name: 'Rent', amount: 1200000, day: 31, category: 'housing', active: true }];
  state.transactions = [tx({ category: 'housing', description: 'Rent apartment', amount: 500000 })];
  const result = finance.outstandingBills(state, '2026-11')[0];
  assert.equal(result.remaining, 700000); assert.equal(result.dueDate, '2026-11-30');
  state.transactions.push(tx({ id: 'second', category: 'housing', description: 'Rent apartment', amount: 700000 }));
  assert.equal(finance.summary(state, '2026-11').upcomingTotal, 0);
  state.bills[0].active = false;
  assert.deepEqual(finance.outstandingBills(state, '2026-11'), []);
});
test('bill matching uses category and whole merchant words, not unrelated substrings', () => {
  const state = finance.emptyState();
  state.bills = [{ id: 'rent', name: 'Rent', amount: 1200000, day: 2, category: 'housing', active: true }];
  state.transactions = [tx({ description: 'Parent gift', category: 'housing', amount: 1200000 }), tx({ id: 'wrongcat', description: 'Rent costume', category: 'entertainment', amount: 1200000 })];
  assert.equal(finance.summary(state, '2026-11').upcomingTotal, 1200000);
});
test('backup validation rejects malformed money, invalid dates and duplicate IDs', () => {
  const state = finance.emptyState(); state.transactions = [tx()];
  assert.deepEqual(finance.validateState(state), state);
  for (const patch of [{ amount: 1.25 }, { amount: -1 }, { date: '2026-02-30' }, { category: 'made-up' }]) assert.throws(() => finance.validateState({ ...state, transactions: [tx(patch)] }));
  assert.throws(() => finance.validateState({ ...state, transactions: [tx(), tx()] }));
  assert.throws(() => finance.validateState({ ...state, currency: 'ZZZ' }));
  assert.throws(() => finance.validateState({ ...state, bills: [{ id: 'b', name: 'Bill', amount: 100, day: 0, category: 'other', active: true }] }));
});
test('CSV round trip preserves quoted descriptions, refunds and integer money', () => {
  const transactions = [tx({ description: 'Lunch, "special"\nwith friends', amount: 12345 }), tx({ id: 'ref', type: 'refund', amount: 345 })];
  const result = csv.parseCSV(csv.exportCSV(transactions));
  assert.deepEqual(result.errors, []); assert.deepEqual(result.transactions, transactions);
});
test('CSV export neutralizes spreadsheet formulas and round trips descriptions', () => {
  const transaction = tx({ description: '=HYPERLINK("https://example.com")' });
  const output = csv.exportCSV([transaction]);
  assert.ok(output.includes("'=HYPERLINK"));
  assert.equal(csv.parseCSV(output).transactions[0].description, transaction.description);
});
test('CSV signed imports and semicolon-delimited files are supported', () => {
  const result = csv.parseCSV('Date;Amount;Description\n10/11/2026;-42.50;Lunch\n11/11/2026;100.00;Payment');
  assert.deepEqual(result.errors, []); assert.equal(result.transactions[0].amount, 4250); assert.equal(result.transactions[0].type, 'expense'); assert.equal(result.transactions[1].type, 'income');
});
test('CSV reports invalid rows rather than creating incorrect transactions', () => {
  const result = csv.parseCSV('Date,Type,Amount,Description\n2026-02-30,expense,42,Lunch\n2026-11-10,expense,-42,Lunch\n2026-11-10,expense,42.999,Lunch\n2026-11-10,expense,42,Lunch');
  assert.equal(result.errors.length, 3); assert.equal(result.transactions.length, 1);
  assert.equal(csv.parseCSV('Date,Amount,Description\n2026-11-10,1,"unclosed').transactions.length, 0);
});
test('repeated imports skip matching IDs and normalized transaction fingerprints', () => {
  const existing = [tx()];
  const result = csv.mergeImported(existing, [tx({ id: 'different', description: '  LUNCH  ' }), tx({ id: 'one', description: 'Changed description' }), tx({ id: 'new', amount: 20000 }), tx({ id: 'newer', amount: 20000 })]);
  assert.equal(result.duplicates, 3); assert.equal(result.transactions.length, 2);
  assert.equal(existing.length, 1);
});
test('demo is valid and produces evidence for duplicate, increase and missing bills', () => {
  const state = seed.seedState();
  assert.ok(state.transactions.length >= 50); finance.validateState(state);
  const review = finance.reviewFinance(state, '2026-11');
  for (const prefix of ['duplicate-', 'budget-', 'change-food', 'price-bill-spotify', 'upcoming-bills', 'clarify-other']) assert.ok(review.findings.some((f) => f.id.startsWith(prefix)), prefix);
  const ids = new Set(state.transactions.map((t) => t.id));
  for (const finding of review.findings) for (const id of finding.transactionIds) assert.ok(ids.has(id));
  assert.equal(finance.summary(state, '2026-11').upcomingTotal, 129800);
});
test('filters combine search, month, category and type without changing data', () => {
  const state = seed.seedState();
  const result = finance.filterTransactions(state.transactions, { month: '2026-11', search: 'food delivery', category: 'food', type: 'expense' });
  assert.equal(result.length, 3); assert.ok(result.every((t) => t.date.startsWith('2026-11')));
});

test('a clear review does not imply budgets or bills were configured', () => {
  const state = finance.emptyState(); state.transactions = [tx()];
  const clear = finance.reviewFinance(state, '2026-11').findings.find(f => f.id === 'review-clear');
  assert.ok(clear);
  assert.match(clear.detail, /depend on the budgets and recurring bills you configure/);
  assert.doesNotMatch(clear.detail, /within your category budgets|bills have matching payments/);
});

test('Unicode merchant identities remain distinct during import and bill matching', () => {
  const tea = tx({ description: 'चाय', id: 'tea' });
  const milk = tx({ description: 'दूध', id: 'milk' });
  assert.notEqual(finance.transactionFingerprint(tea), finance.transactionFingerprint(milk));
  assert.equal(csv.mergeImported([tea], [milk]).transactions.length, 2);
  assert.notEqual(finance.transactionFingerprint(tx({ description: '🍵' })), finance.transactionFingerprint(tx({ description: '🥛' })));
  const state = finance.emptyState(); state.transactions = [tea];
  state.bills = [{ id: 'milk-bill', name: 'दूध', category: 'food', amount: 10000, day: 10, active: true }];
  assert.equal(finance.outstandingBills(state, '2026-11')[0].remaining, 10000);
});

test('one payment cannot satisfy multiple overlapping bill schedules', () => {
  const state = finance.emptyState();
  state.bills = [{ id: 'generic', name: 'Netflix', amount: 50000, day: 10, category: 'subscriptions', active: true }, { id: 'specific', name: 'Netflix Premium', amount: 50000, day: 10, category: 'subscriptions', active: true }];
  state.transactions = [tx({ description: 'Netflix Premium', category: 'subscriptions', amount: 50000 })];
  const bills = finance.outstandingBills(state, '2026-11');
  assert.equal(bills[0].paid, 0); assert.equal(bills[1].paid, 50000);
  assert.equal(finance.summary(state, '2026-11').upcomingTotal, 50000);
  state.bills[1].name = 'Netflix';
  assert.equal(finance.summary(state, '2026-11').upcomingTotal, 100000);
});

test('a refunded bill payment no longer counts as fully paid', () => {
  const state = finance.emptyState();
  state.bills = [{ id: 'netflix', name: 'Netflix', amount: 50000, day: 10, category: 'subscriptions', active: true }];
  state.transactions = [tx({ description: 'Netflix', category: 'subscriptions', amount: 50000 }), tx({ id: 'refund', description: 'Netflix refund', category: 'subscriptions', amount: 10000, type: 'refund' })];
  assert.equal(finance.outstandingBills(state, '2026-11')[0].remaining, 10000);
});

test('Finch CSV escapes literal apostrophes and formula-like IDs without changing them', () => {
  for (const description of ["'=SUM(1)", "'ordinary merchant", '+merchant', '@merchant', '=SUM(1)']) {
    const original = tx({ description, id: '=custom-id' });
    const parsed = csv.parseCSV(csv.exportCSV([original]));
    assert.deepEqual(parsed.errors, []); assert.deepEqual(parsed.transactions, [original]);
  }
  const external = csv.parseCSV("Date,Type,Amount,Description\n2026-11-10,expense,42,'=a literal merchant");
  assert.equal(external.transactions[0].description, "'=a literal merchant");
});

test('CSV preserves denomination and rejects a mismatched currency code or legacy export', () => {
  for (const currency of ['USD', 'JPY', 'KWD']) {
    const entry = tx({ amount: 12345 });
    const exported = csv.exportCSV([entry], currency);
    assert.deepEqual(csv.parseCSV(exported, currency), { transactions: [entry], errors: [] });
    const rejected = csv.parseCSV(exported, 'INR');
    assert.equal(rejected.transactions.length, 0);
    assert.match(rejected.errors[0], new RegExp('Found ' + currency));
  }
  const entry = tx({ amount: 12345 });
  const legacyExport = csv.exportCSV([entry]).replaceAll(/,"(?:Currency|INR)"(?=\r?\n|$)/g, '');
  assert.deepEqual(csv.parseCSV(legacyExport).transactions, [entry]);
  assert.match(csv.parseCSV(legacyExport, 'USD').errors[0], /Found INR/);
  const untagged = 'Date,Amount,Description\n2026-11-10,-125,Cafe';
  assert.equal(csv.parseCSV(untagged, 'JPY').transactions[0].amount, 125);
  assert.match(csv.parseCSV(untagged.replace('125', '125.5'), 'JPY').errors[0], /whole amount/);
});

test('CSV rejects stray text following a closed quoted cell', () => {
  const result = csv.parseCSV('Date,Amount,Description\n2026-11-10,-42,"Lunch"junk');
  assert.equal(result.transactions.length, 0); assert.equal(result.errors.length, 1);
});

test('history validation rejects rolled-over calendar dates and ambiguous timestamps', () => {
  const state = finance.emptyState();
  const entry = { id: 'history-1', date: '2026-11-01T12:00:00.000Z', action: 'Added expense', detail: 'Test expense' };
  assert.equal(finance.validateState({ ...state, audit: [entry] }).audit.length, 1);
  for (const date of ['2026-02-30T12:00:00Z', '12', '2026-11-01', '2026-11-01T25:00:00Z']) {
    assert.throws(() => finance.validateState({ ...state, audit: [{ ...entry, date }] }));
  }
  assert.throws(() => finance.validateState({ ...state, audit: [entry, entry] }));
});

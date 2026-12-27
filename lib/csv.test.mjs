import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    if (['./finance', './csv'].includes(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});

const { exportCSV, mergeImported, parseCSV } = await import('./csv.ts');

test('parseCSV reads quoted fields, signed amounts, and DD/MM/YYYY dates', () => {
  const { transactions, errors } = parseCSV([
    'Date,Amount,Description,Category',
    '05/12/2026,-250.50,"Coffee, large ""oat"" latte",food',
    '2026-12-06,50000,Salary,salary',
  ].join('\n'));
  assert.deepEqual(errors, []);
  assert.equal(transactions.length, 2);
  assert.equal(transactions[0].date, '2026-12-05');
  assert.equal(transactions[0].type, 'expense');
  assert.equal(transactions[0].amount, 25050);
  assert.equal(transactions[0].description, 'Coffee, large "oat" latte');
  assert.equal(transactions[1].type, 'income');
  assert.equal(transactions[1].amount, 5000000);
});

test('parseCSV accepts semicolon-delimited bank exports', () => {
  const { transactions, errors } = parseCSV(
    'Date;Type;Amount;Description\n2026-12-05;expense;199;Metro card',
  );
  assert.deepEqual(errors, []);
  assert.equal(transactions[0].amount, 19900);
  assert.equal(transactions[0].category, 'other');
});

test('parseCSV reports row errors without dropping valid rows', () => {
  const { transactions, errors } = parseCSV([
    'Date,Type,Amount,Description,Category',
    '2026-12-05,expense,100,Valid row,food',
    '2026-13-40,expense,100,Bad date,food',
    '2026-12-06,expense,-100,Negative with type,food',
    '2026-12-07,expense,100,Unknown category,spaceships',
  ].join('\n'));
  assert.equal(transactions.length, 1);
  assert.equal(errors.length, 3);
  assert.match(errors[0], /^Row 3: Date must be/);
  assert.match(errors[1], /^Row 4: When Type is supplied/);
  assert.match(errors[2], /^Row 5: Unknown category 'spaceships'/);
});

test('parseCSV rejects malformed quoting and missing required columns', () => {
  assert.deepEqual(
    parseCSV('Date,Amount,Description\n2026-12-05,100,"unclosed').errors,
    ['CSV contains an unclosed quoted field.'],
  );
  assert.match(
    parseCSV('Date,Description\n2026-12-05,Coffee').errors[0],
    /^Required columns: Date, Amount, Description\./,
  );
  assert.deepEqual(
    parseCSV('Date,Amount,Description').errors,
    ['Add a header and at least one transaction row.'],
  );
});

test('exportCSV round-trips through parseCSV, including formula-like text', () => {
  const original = [{
    id: 'txn-1',
    type: 'expense',
    amount: 12345,
    category: 'food',
    description: '=SUM(A1:A2), "quoted"',
    date: '2026-12-05',
    createdAt: '2026-12-05T10:00:00.000Z',
  }];
  const exported = exportCSV(original);
  assert.ok(exported.startsWith('\uFEFF'));
  assert.ok(exported.includes(`"'=SUM(A1:A2), ""quoted"""`));
  const { transactions, errors } = parseCSV(exported);
  assert.deepEqual(errors, []);
  assert.deepEqual(transactions, original);
});

test('parseCSV enforces the workspace currency column', () => {
  const { transactions, errors } = parseCSV(
    'Date,Amount,Description,Currency\n2026-12-05,100,Coffee,USD',
    'INR',
  );
  assert.equal(transactions.length, 0);
  assert.match(errors[0], /Expected INR in the Currency column\. Found USD\./);
});

test('mergeImported skips duplicates by id and by fingerprint', () => {
  const existing = [{
    id: 'a', type: 'expense', amount: 10000, category: 'food',
    description: 'Coffee', date: '2026-12-05', createdAt: '2026-12-05T10:00:00.000Z',
  }];
  const incoming = [
    { ...existing[0], description: 'Different text, same id' },
    { ...existing[0], id: 'b' },
    { ...existing[0], id: 'c', amount: 20000, description: 'Tea' },
  ];
  const { transactions, duplicates } = mergeImported(existing, incoming);
  assert.equal(duplicates, 2);
  assert.deepEqual(transactions.map((t) => t.id), ['a', 'c']);
});

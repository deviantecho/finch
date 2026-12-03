import { CATEGORIES, DEFAULT_CURRENCY, decimalAmount, toMinor, transactionFingerprint, validDate, validTimestamp, type Transaction, type TransactionType } from './finance';

function csvRows(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '');
  if (source.length > 5_000_000) throw new Error('CSV is too large. Maximum size is 5 MB.');
  const firstLine = source.split(/\r?\n/, 1)[0];
  const delimiter = firstLine.includes(';') && !firstLine.includes(',') ? ';' : ',';
  const rows: string[][] = []; let row: string[] = []; let field = ''; let quoted = false; let closedQuote = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '"') {
      if (quoted && source[i + 1] === '"') { field += '"'; i++; }
      else if (!quoted && (field.length > 0 || closedQuote)) throw new Error('Malformed CSV quote.');
      else { quoted = !quoted; if (!quoted) closedQuote = true; }
    } else if (!quoted && char === delimiter) { row.push(field); field = ''; closedQuote = false; }
    else if (!quoted && (char === '\n' || char === '\r')) {
      if (char === '\r' && source[i + 1] === '\n') i++;
      row.push(field); if (row.some((x) => x.trim())) rows.push(row); row = []; field = ''; closedQuote = false;
    } else if (!quoted && closedQuote) throw new Error('Unexpected text after a closing CSV quote.');
    else field += char;
  }
  if (quoted) throw new Error('CSV contains an unclosed quoted field.');
  row.push(field); if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}
export function parseCSV(text: string, currency = DEFAULT_CURRENCY): { transactions: Transaction[]; errors: string[] } {
  let rows: string[][];
  try { rows = csvRows(text); } catch (error) { return { transactions: [], errors: [(error as Error).message] }; }
  if (rows.length < 2) return { transactions: [], errors: ['Add a header and at least one transaction row.'] };
  if (rows.length > 10001) return { transactions: [], errors: ['Import at most 10,000 transactions at a time.'] };
  const headers = rows[0].map((v) => v.trim().toLowerCase().replaceAll(/[^a-z]/g, ''));
  const headerKey = headers.join(',');
  const legacyFinchExport = headerKey === 'date,type,category,amount,description,createdat,id';
  const isFinchExport = legacyFinchExport || headerKey === 'date,type,category,amount,description,createdat,id,currency';
  // Reverse exactly the escaping produced by Finch, while preserving literals
  // in ordinary bank CSVs. Escape a leading apostrophe on export as well.
  const unescapeFinch = (value: string) => isFinchExport && /^'[\x27=+\-@\t\r\n]/.test(value) ? value.slice(1) : value;
  if (new Set(headers).size !== headers.length) return { transactions: [], errors: ['CSV has duplicate column names.'] };
  const column = (...names: string[]) => headers.findIndex((h) => names.includes(h));
  const dateIndex = column('date', 'transactiondate');
  const amountIndex = column('amount');
  const descriptionIndex = column('description', 'merchant', 'payee', 'narration');
  const currencyIndex = column('currency', 'currencycode');
  if ([dateIndex, amountIndex, descriptionIndex].some((i) => i < 0)) return { transactions: [], errors: ['Required columns: Date, Amount, Description. Add Type (income/expense/transfer/refund) for positive amounts; otherwise signed amounts are used.'] };
  const typeIndex = column('type'); const categoryIndex = column('category'); const idIndex = column('id'); const createdIndex = column('createdat');
  const transactions: Transaction[] = []; const errors: string[] = [];
  rows.slice(1).forEach((row, i) => {
    try {
      if (row.length !== headers.length) throw new Error('Column count does not match the header.');
      const rowCurrency = currencyIndex >= 0 ? row[currencyIndex].trim().toUpperCase() : legacyFinchExport ? DEFAULT_CURRENCY : currency;
      if (rowCurrency !== currency) throw new Error(`Expected ${currency} in the Currency column. ${rowCurrency ? `Found ${rowCurrency}.` : 'Enter the workspace currency code.'}`);
      let date = row[dateIndex].trim();
      if (/^\d{2}\/\d{2}\/\d{4}$/.test(date)) { const [day, month, year] = date.split('/'); date = `${year}-${month}-${day}`; }
      if (!validDate(date)) throw new Error('Date must be YYYY-MM-DD or DD/MM/YYYY.');
      const raw = row[amountIndex].trim();
      const type = typeIndex >= 0 ? row[typeIndex].trim().toLowerCase() : raw.startsWith('-') ? 'expense' : 'income';
      if (!['income', 'expense', 'transfer', 'refund'].includes(type)) throw new Error('Type must be income, expense, transfer, or refund.');
      if (typeIndex >= 0 && raw.startsWith('-')) throw new Error('When Type is supplied, Amount must be positive.');
      const amount = toMinor(raw.replace(/^[+-]/, ''), currency);
      const description = unescapeFinch(row[descriptionIndex]).trim();
      if (!description || description.length > 500) throw new Error('Description must be 1–500 characters.');
      const category = categoryIndex >= 0 && row[categoryIndex].trim() ? row[categoryIndex].trim().toLowerCase() : 'other';
      if (!CATEGORIES.includes(category)) throw new Error(`Unknown category '${category}'. Use a category from the CSV template.`);
      const id = idIndex >= 0 && row[idIndex].trim() ? unescapeFinch(row[idIndex]).trim() : crypto.randomUUID();
      if (id.length > 100) throw new Error('ID is too long.');
      const createdAt = createdIndex >= 0 && row[createdIndex].trim() ? row[createdIndex].trim() : new Date().toISOString();
      if (!validTimestamp(createdAt) || createdAt.length > 64) throw new Error('Invalid Created At timestamp; use ISO format with a timezone.');
      transactions.push({ id, type: type as TransactionType, amount, category, description, date, createdAt });
    } catch (error) { errors.push(`Row ${i + 2}: ${(error as Error).message}`); }
  });
  return { transactions, errors };
}
export function mergeImported(existing: Transaction[], incoming: Transaction[]) {
  const ids = new Set(existing.map((t) => t.id));
  const fingerprints = new Set(existing.map(transactionFingerprint));
  const transactions = [...existing]; let duplicates = 0;
  for (const t of incoming) {
    const fingerprint = transactionFingerprint(t);
    if (ids.has(t.id) || fingerprints.has(fingerprint)) { duplicates++; continue; }
    transactions.push(t); ids.add(t.id); fingerprints.add(fingerprint);
  }
  return { transactions, duplicates };
}
const EXPORT_FIELDS = ['Date', 'Type', 'Category', 'Amount', 'Description', 'Created At', 'ID', 'Currency'];
const PREFIX_TRIGGERS = new Set(["'", '=', '+', '-', '@', '\t', '\r', '\n']);

/** Apostrophe is itself escaped, letting the importer remove one prefix safely. */
function encodeCSVCell(value: string): string {
  let encoded = '"';
  if (PREFIX_TRIGGERS.has(value.charAt(0))) encoded += "'";
  for (const character of value) encoded += character === '"' ? '""' : character;
  return encoded + '"';
}

export function exportCSV(transactions: Transaction[], currency = DEFAULT_CURRENCY): string {
  const lines: string[] = [];
  lines.push(EXPORT_FIELDS.map(encodeCSVCell).join(','));
  for (const entry of transactions) {
    if (!Number.isSafeInteger(entry.amount) || entry.amount <= 0) throw new Error('CSV amounts must be positive integers in the currency’s smallest unit.');
    const fields = [entry.date, entry.type, entry.category, decimalAmount(entry.amount, currency), entry.description, entry.createdAt, entry.id, currency];
    const cells: string[] = [];
    for (const field of fields) cells.push(encodeCSVCell(field));
    lines.push(cells.join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

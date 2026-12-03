import { toMinor, validDate, type Transaction, type TransactionType } from "./finance";

type AlertDirection = "debit" | "credit";
type ParsedAlert = {
  amount: number;
  date: string;
  direction: AlertDirection;
  description: string;
  reference?: string;
};

export type GmailAlert = Omit<ParsedAlert, "reference"> & { id: string; sender: string };
export type AlertSelection = GmailAlert & { type: TransactionType | ""; selected: boolean; possibleDuplicate: boolean };

const moneyPattern = "(?:₹|\\bINR|\\bRs\\.?)\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)(?![0-9,]|\\.\\d)";
const directionPattern = "(debited|credited|spent)";
const leadingAmount = new RegExp(moneyPattern + "\\s*(?:(?:has been|was|is|successfully)\\s+)*" + directionPattern + "\\b", "gi");
const trailingAmount = new RegExp("\\b" + directionPattern + "\\s*(?:(?:with|by|for)\\s+|[:=]\\s*)?" + moneyPattern, "gi");
const amountField = new RegExp("^\\s*(?:transaction\\s+|debit\\s+|credit\\s+)?amount\\s*[:=]\\s*" + moneyPattern, "gim");
const BANK_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const emailIdPrefix = "gmail-";

function dateFromAlert(text: string): string | undefined {
  const dates = new Set<string>();
  for (const [, value] of text.matchAll(/\b(?:on|txn date|transaction date|date)\s*:?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[ /-](?:[a-z]{3,9}|\d{1,2}),?[ /-]\d{2}(?:\d{2})?)(?![\d-])/gi)) {
    let date = value;
    if (!/^\d{4}-/.test(value)) {
      const [day, rawMonth, rawYear] = value.replace(",", "").split(/[ /-]/);
      const month = /^\d+$/.test(rawMonth) ? Number(rawMonth) : BANK_MONTHS.indexOf(rawMonth.toLowerCase().slice(0, 3)) + 1;
      const year = rawYear.length === 2 ? "20" + rawYear : rawYear;
      date = [year, String(month).padStart(2, "0"), day.padStart(2, "0")].join("-");
    }
    if (!validDate(date)) return;
    dates.add(date);
  }
  return dates.size === 1 ? [...dates][0] : undefined;
}

/** Parse a completed, single INR movement only. Missing or ambiguous evidence is skipped. */
export function parseBankAlert(body: string, subject = ""): ParsedAlert | null {
  if (body.length > 50_000) return null;
  const text = body.normalize("NFKC").replace(/\r\n?/g, "\n").split(/\n\s*(?:never share|do not share|if (?:you (?:did|have) not|this (?:was|is) not)|please (?:do not reply|contact)|this is an automated)\b/i, 1)[0];
  const nonPayment = /\b(?:one[- ]time (?:password|code)|(?:otp|verification code)(?:\s+(?:is|for)|\s*[:=])|(?:transaction|payment|transfer|debit|mandate|status)(?:\s+(?:was|has been|is|status))*(?:\s*[:=-]\s*|\s+)(?:failed|declined|pending|scheduled|initiated|unsuccessful|in progress)|will be (?:debited|credited)|was not (?:debited|credited))\b/i;
  if (nonPayment.test(text) || nonPayment.test(subject) || /^\s*(?:fwd?|re|otp)\s*[: ]/i.test(subject)) return null;
  const date = dateFromAlert(text);
  if (!date) return null;

  const amounts = [
    ...[...text.matchAll(leadingAmount)].map(([, amount, movement]) => ({ amount, movement })),
    ...[...text.matchAll(trailingAmount)].map(([, movement, amount]) => ({ amount, movement })),
  ];
  if (!amounts.length) {
    const types = [...text.matchAll(/^\s*(?:transaction type|entry type|direction)\s*[:=]\s*(debit|credit)\b/gim)];
    const fields = [...text.matchAll(amountField)];
    if (types.length === 1 && fields.length === 1) amounts.push({ amount: fields[0][1], movement: types[0][1].toLowerCase() + "ed" });
  }
  if (amounts.length !== 1) return null;
  let amount: number;
  try { amount = toMinor(amounts[0].amount); } catch { return null; }
  const direction = amounts[0].movement.toLowerCase() === "credited" ? "credit" : "debit";
  const target = (/(?:^|\n)\s*(?:merchant|payee|beneficiary)\s*[:=]\s*([^\n]{1,90})/i.exec(text)?.[1]
    ?? /\bat\s+([a-z][^\n]{1,70}?)(?=\s+on\s+\d|[.;]|\n|$)/i.exec(text)?.[1])?.trim();
  // Account numbers, phone numbers and UPI addresses are never used as display names.
  const description = target && /^[\p{L}\p{N} .,&'’()/-]+$/u.test(target) && !/\d{3,}|\b(?:account|a\/c|vpa|card)\b/i.test(target)
    ? target : direction === "debit" ? "Bank payment" : "Bank credit";
  const reference = /\b(?:UPI\s+(?:transaction\s+)?(?:ref(?:erence)?|RRN)|UTR|RRN|transaction\s+(?:ID|ref(?:erence)?))(?:\s+(?:no\.?|number|ID))?\s*(?:is\s+)?[:=#-]?\s*([A-Z0-9]{8,35})\b/i.exec(text)?.[1];
  return { amount, date, direction, description, ...(reference && /\d{4}/.test(reference) ? { reference: reference.toUpperCase() } : {}) };
}

export function isGmailTransaction(transaction: Pick<Transaction, "id">): boolean {
  return transaction.id.startsWith(emailIdPrefix);
}

export async function toGmailAlert(parsed: ParsedAlert, sender: string, messageId: string): Promise<GmailAlert> {
  const { reference, ...candidate } = parsed;
  // Prefer a bank reference so distinct notification emails for the same movement can be reconciled.
  const identity = reference ? ["reference", sender, parsed.direction, reference] : ["message", sender, messageId];
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(identity)));
  const id = emailIdPrefix + [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  return { ...candidate, id, sender };
}

export function stageGmailAlerts(alerts: GmailAlert[], ledger: Transaction[]): AlertSelection[] {
  const ids = new Set(ledger.map(entry => entry.id));
  // Date and amount alone are evidence for a review, never proof of a duplicate.
  const movements = new Set(ledger.map(entry => JSON.stringify([entry.date, entry.amount])));
  return alerts.flatMap(alert => {
    if (ids.has(alert.id)) return [];
    ids.add(alert.id);
    const possibleDuplicate = movements.has(JSON.stringify([alert.date, alert.amount]));
    const type = alert.direction === "debit" ? "expense" : "";
    return [{ ...alert, type, selected: Boolean(type) && !possibleDuplicate, possibleDuplicate }];
  });
}

export function selectedGmailTransactions(rows: AlertSelection[], addedAt: string): Transaction[] {
  const selected = rows.filter(row => row.selected);
  return selected.map(row => {
    const permitted = row.direction === "debit" ? ["expense", "transfer"] : ["income", "refund", "transfer"];
    if (!row.type || !permitted.includes(row.type)) throw new Error("Choose a transaction type for each selected alert.");
    return { id: row.id, date: row.date, amount: row.amount, description: row.description, type: row.type, category: "other", createdAt: addedAt };
  });
}

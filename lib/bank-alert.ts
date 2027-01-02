import { CATEGORIES, DEFAULT_CURRENCY, isSupportedCurrency, normalizeDescription, toMinor, validDate, type Transaction, type TransactionType } from "./finance";

type AlertDirection = "debit" | "credit";
type ParsedAlert = {
  amount: number;
  date: string;
  direction: AlertDirection;
  description: string;
  reference?: string;
  suggestedCategory?: string;
};

export type GmailAlert = Omit<ParsedAlert, "reference"> & { id: string; sender: string };
type CategoryHistory = { spending?: string; income?: string };
export type AlertSelection = GmailAlert & {
  type: TransactionType | "";
  category?: string;
  categoryHistory?: CategoryHistory;
  selected: boolean;
  possibleDuplicate: boolean;
};

const moneyPattern = "(₹|€|\\b(?:Rs\\.?|US\\$|CA\\$|AU\\$|NZ\\$|[A-Z]{3}\\b))\\s*([0-9][0-9,]*(?:\\.[0-9]+)?)(?![0-9,]|\\.\\d)";
const directionPattern = "(debited|credited|spent)";
const leadingAmount = new RegExp(moneyPattern + "\\s*(?:(?:has been|was|is|successfully)\\s+)*" + directionPattern + "\\b", "gi");
const trailingAmount = new RegExp("\\b" + directionPattern + "\\s*(?:(?:with|by|for)\\s+|[:=]\\s*)?" + moneyPattern, "gi");
const amountField = new RegExp("^\\s*(?:transaction\\s+|debit\\s+|credit\\s+)?amount\\s*[:=]\\s*" + moneyPattern, "gim");
const BANK_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const emailIdPrefix = "gmail-";
const ALERT_CURRENCIES: Record<string, string> = { "₹": "INR", RS: "INR", "RS.": "INR", INR: "INR", "€": "EUR", "US$": "USD", "CA$": "CAD", "AU$": "AUD", "NZ$": "NZD" };
const INCOME_CATEGORIES = new Set(["salary", "freelance"]);
const GENERIC_DESCRIPTIONS = new Set(["bank payment", "bank credit"]);
const CATEGORY_TERMS: readonly [string, RegExp][] = [
  ["food", / (?:swiggy(?:upi|food|instamart)?|zomato(?:upi|ltd)?|blinkit|zepto|big ?basket|d ?mart|kirana|uber eats|food|grocer(?:y|ies)|supermarket|restaurants?|caf[eé]|bakery|dining) /u],
  ["shopping", / (?:amazon(?! (?:pay|prime|music) )|flipkart|myntra|ajio|decathlon|shopping|clothing|electronics) /u],
  ["transport", / (?:uber(?! eats )|ola|rapido|irctc|transport|metro (?:rail|card|recharge)|railway|train tickets?|taxi|cab fare|petrol|fuel|toll) /u],
  ["housing", / (?:rent|housing|electricity|property maintenance|water bill|gas bill|broadband|internet bill) /u],
  ["subscriptions", / (?:netflix|spotify|amazon prime|prime video|youtube premium|subscriptions?) /u],
  ["health", / (?:health|hospital|clinic|pharmacy|medical|medplus|pharmeasy|diagnostics) /u],
  ["education", / (?:education|campus books|textbooks?|school fees?|tuition|university|coursera|udemy) /u],
  ["entertainment", / (?:entertainment|bookmyshow|pvr|inox|cinema|movie tickets?|concert tickets?) /u],
  ["salary", / (?:salary|payroll|stipend) /u],
  ["freelance", / (?:freelance|freelancer|upwork|fiverr) /u],
];

function categoryFromAlert(merchant: string, text: string): string | undefined {
  const paymentPurpose = /(?:^|\n)\s*(?:purpose|remarks|payment note|merchant category|category)\s*[:=]\s*([^\n]{1,100})/i.exec(text)?.[1];
  // Use merchant words from a UPI address without retaining the address or any payment note.
  const upiPayee = /\b(?:to|from)\s+(?:vpa|upi(?:\s+id)?)\s*[:=]?\s*([a-z\d][a-z\d._-]{1,63})@[a-z\d.-]+/i.exec(text)?.[1];
  const evidence = [merchant, upiPayee ?? "", paymentPurpose ?? ""].map(value => ` ${normalizeDescription(value.split("@", 1)[0])} `);
  const categories = CATEGORY_TERMS.filter(([, pattern]) => evidence.some(value => pattern.test(value)));
  return categories.length === 1 ? categories[0][0] : undefined;
}

const MONTH_NAME = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";

function dateFromAlert(text: string, currency: string): string | undefined {
  const dates = new Set<string>();
  // Month-name dates are unambiguous in either order ("3 December 2026",
  // "December 3rd, 2026"); numeric dates keep the conservative rules below.
  const datePattern = new RegExp(String.raw`\b(?:on|txn date|transaction date|date)\s*:?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}(?:st|nd|rd|th)?[ /-](?:[a-z]{3,9}\.?|\d{1,2}),?[ /-]\d{2}(?:\d{2})?|(?:${MONTH_NAME})\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{2}(?:\d{2})?)(?![\d-])`, "gi");
  for (const [, value] of text.matchAll(datePattern)) {
    let date = value;
    if (!/^\d{4}-/.test(value)) {
      const parts = value.replace(",", "").split(/[ /-]/);
      let [day, rawMonth] = /^\d/.test(parts[0]) ? parts : [parts[1], parts[0]];
      day = day.replace(/(?:st|nd|rd|th)$/i, "");
      const rawYear = parts[2];
      const numericMonth = /^\d+$/.test(rawMonth);
      if (numericMonth && currency !== DEFAULT_CURRENCY) {
        // A currency code does not identify the alert's date convention.
        if (Number(day) <= 12 && Number(rawMonth) <= 12 && Number(day) !== Number(rawMonth)) return;
        if (Number(rawMonth) > 12) [day, rawMonth] = [rawMonth, day];
      }
      const month = numericMonth ? Number(rawMonth) : BANK_MONTHS.indexOf(rawMonth.toLowerCase().slice(0, 3)) + 1;
      const year = rawYear.length === 2 ? "20" + rawYear : rawYear;
      date = [year, String(month).padStart(2, "0"), day.padStart(2, "0")].join("-");
    }
    if (!validDate(date)) return;
    dates.add(date);
  }
  return dates.size === 1 ? [...dates][0] : undefined;
}

function alertCurrency(marker: string) {
  const code = marker.toUpperCase();
  return ALERT_CURRENCIES[code] ?? (isSupportedCurrency(code) ? code : undefined);
}

/** Parse one completed movement whose currency agrees with the workspace. */
export function parseBankAlert(body: string, subject = "", currency = DEFAULT_CURRENCY): ParsedAlert | null {
  if (body.length > 50_000) return null;
  const text = body.normalize("NFKC").replace(/\r\n?/g, "\n").split(/\n\s*(?:never share|do not share|if (?:you (?:did|have) not|this (?:was|is) not)|please (?:do not reply|contact)|this is an automated)\b/i, 1)[0];
  const nonPayment = /\b(?:one[- ]time (?:password|code)|(?:otp|verification code)(?:\s+(?:is|for)|\s*[:=])|(?:transaction|payment|transfer|debit|mandate|status)(?:\s+(?:was|has been|is|status))*(?:\s*[:=-]\s*|\s+)(?:failed|declined|pending|scheduled|initiated|unsuccessful|in progress)|will be (?:debited|credited)|was not (?:debited|credited))\b/i;
  if (nonPayment.test(text) || nonPayment.test(subject) || /^\s*(?:fwd?|re|otp)\s*[: ]/i.test(subject)) return null;
  const date = dateFromAlert(text, currency);
  if (!date) return null;

  const amounts = [
    ...[...text.matchAll(leadingAmount)].map(([, marker, amount, movement]) => ({ amount, movement, currency: alertCurrency(marker) })),
    ...[...text.matchAll(trailingAmount)].map(([, movement, marker, amount]) => ({ amount, movement, currency: alertCurrency(marker) })),
  ].filter(entry => entry.currency);
  if (!amounts.length) {
    const types = [...text.matchAll(/^\s*(?:transaction type|entry type|direction)\s*[:=]\s*(debit|credit)\b/gim)];
    const fields = [...text.matchAll(amountField)].filter(([, marker]) => alertCurrency(marker));
    if (types.length === 1 && fields.length === 1) {
      amounts.push({ amount: fields[0][2], movement: types[0][1].toLowerCase() + "ed", currency: alertCurrency(fields[0][1]) });
    }
  }
  if (amounts.length !== 1 || amounts[0].currency !== currency) return null;
  let amount: number;
  try { amount = toMinor(amounts[0].amount, currency); } catch { return null; }
  const direction = amounts[0].movement.toLowerCase() === "credited" ? "credit" : "debit";
  const target = (/(?:^|\n)\s*(?:(?:merchant|payee|beneficiary)(?: name)?|payee (?:vpa|upi id))\s*[:=]\s*([^\n]{1,90})/i.exec(text)?.[1]
    ?? /\bat\s+([\p{L}][^\n]{1,70}?)(?=\s+on\s+(?:\d|[a-z]{3,9}\.?\s+\d)|[.;]|\n|$)/iu.exec(text)?.[1])?.trim();
  // Account numbers, phone numbers and UPI addresses are never used as display names.
  const description = target && /^[\p{L}\p{N} .,&'’()/-]+$/u.test(target) && !/\d{3,}|\b(?:account|a\/c|vpa|card)\b/i.test(target)
    ? target : direction === "debit" ? "Bank payment" : "Bank credit";
  const reference = /\b(?:UPI\s+(?:transaction\s+)?(?:ref(?:erence)?|RRN)|UTR|RRN|transaction\s+(?:ID|ref(?:erence)?))(?:\s+(?:no\.?|number|ID))?\s*(?:is\s+)?[:=#-]?\s*([A-Z0-9]{8,35})\b/i.exec(text)?.[1];
  const suggestedCategory = categoryFromAlert(target ?? "", text);
  return { amount, date, direction, description, ...(suggestedCategory ? { suggestedCategory } : {}), ...(reference && /\d{4}/.test(reference) ? { reference: reference.toUpperCase() } : {}) };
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
  const merchantCategories = new Map<string, CategoryHistory>();
  for (const entry of ledger) {
    if (entry.type === "transfer" || entry.category === "other") continue;
    const merchant = normalizeDescription(entry.description);
    if (!merchant || GENERIC_DESCRIPTIONS.has(merchant)) continue;
    const categories = merchantCategories.get(merchant) ?? {};
    const group = entry.type === "income" ? "income" : "spending";
    const previous = categories[group];
    categories[group] = !previous || previous === entry.category ? entry.category : "other";
    merchantCategories.set(merchant, categories);
  }
  return alerts.flatMap(alert => {
    if (ids.has(alert.id)) return [];
    ids.add(alert.id);
    const possibleDuplicate = movements.has(JSON.stringify([alert.date, alert.amount]));
    const type = alert.direction === "debit" ? "expense" : "";
    const categoryHistory = merchantCategories.get(normalizeDescription(alert.description));
    return [{ ...alert, categoryHistory, type, selected: Boolean(type) && !possibleDuplicate, possibleDuplicate }];
  });
}

export function gmailImportCategory(row: Pick<AlertSelection, "type" | "category" | "categoryHistory" | "suggestedCategory">): string {
  if (!row.type || row.type === "transfer") return "other";
  if (row.category) return row.category;
  const fromHistory = row.categoryHistory?.[row.type === "income" ? "income" : "spending"];
  if (fromHistory) return fromHistory;
  const suggestion = row.suggestedCategory;
  return suggestion && INCOME_CATEGORIES.has(suggestion) === (row.type === "income") ? suggestion : "other";
}

export function selectedGmailTransactions(rows: AlertSelection[], addedAt: string): Transaction[] {
  const selected = rows.filter(row => row.selected);
  return selected.map(row => {
    const permitted = row.direction === "debit" ? ["expense", "transfer"] : ["income", "refund", "transfer"];
    if (!row.type || !permitted.includes(row.type)) throw new Error("Choose a transaction type for each selected alert.");
    const category = gmailImportCategory(row);
    if (!CATEGORIES.includes(category)) throw new Error("Choose a valid category for each selected alert.");
    return { id: row.id, date: row.date, amount: row.amount, description: row.description, type: row.type, category, createdAt: addedAt };
  });
}

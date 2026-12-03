import {
  CATEGORIES, CURRENCIES, MAX_MONEY, SPENDING_CATEGORIES, money, normalizeDescription, transactionFingerprint,
  validDate, validateState, type Bill, type FinanceState, type Goal, type TransactionType,
} from './finance';
import { interpretPlanReply, parsePlanAmount } from './plan-intake';

type EntryKind = 'transaction' | 'budget' | 'bill' | 'goal';
type ExistingChange = 'bill-update' | 'goal-contribution' | 'goal-progress';
type Field = 'type' | 'amount' | 'category' | 'name' | 'date' | 'day' | 'schedule' | 'conflict';
type LedgerFields = {
  amount?: number;
  category?: string;
  name?: string;
  type?: TransactionType;
  date?: string;
  day?: number;
  targetMonth?: string;
  allowBudgetUpdate?: boolean;
  unsupportedSchedule?: boolean;
  change?: ExistingChange;
};

export type LedgerTurnDraft = {
  kind: EntryKind;
  currency: string;
  fields: LedgerFields;
  field?: Field;
  prompt: string;
  ready: boolean;
  summary?: string;
  priorBudget?: { id: string; limit: number };
  priorBill?: Bill;
  priorGoal?: Goal;
};

const aliases: Record<string, RegExp> = {
  food: /\b(?:food|groceries|grocery|dinner|lunch|breakfast|coffee|chai|tea|snacks?|restaurant|takeout|swiggy|zomato|blinkit|zepto|uber eats|pizza|meal)\b/i,
  shopping: /\b(?:shopping|clothes|clothing|electronics|amazon|flipkart|myntra)\b/i,
  transport: /\b(?:transport|travel|cab|taxi|uber(?!\s+eats)|ola|rapido|metro|train|bus|petrol|fuel|toll)\b/i,
  housing: /\b(?:housing|rent|mortgage|electricity|internet|broadband|utility|utilities|water bill|gas bill)\b/i,
  subscriptions: /\b(?:subscriptions?|netflix|spotify|prime video|youtube premium|gym membership)\b/i,
  health: /\b(?:health|medical|pharmacy|medicine|doctor|dentist|hospital|therapy)\b/i,
  education: /\b(?:education|tuition|school|college|textbooks?|courses?|udemy|coursera)\b/i,
  entertainment: /\b(?:entertainment|cinema|concerts?|movies?|games)\b/i,
  other: /\b(?:uncategorized|other|miscellaneous)\b/i,
  salary: /\b(?:salary|payroll|stipend|paycheck)\b/i,
  freelance: /\b(?:freelance|client payment|contract work)\b/i,
};

const currencyToken = "(?:[A-Z]{3}|\\b[Rr][Ss]\\.?|(?:US|CA|AU|NZ|HK|S|R)?\\p{Sc})";
const lowerCurrencyToken = CURRENCIES.map(code => code.toLowerCase()).join('|');
const amountPattern = new RegExp(
  "(?<![\\p{L}\\p{N}.,+\\-−])(?:(?<marker>" + currencyToken + "|\\b(?:" + lowerCurrencyToken +
    ")\\b)[ \\t]*)?(?<quantity>[−-]?\\d[\\d,]*(?:\\.\\d+)?(?:[ \\t]*(?:[Ll]akhs?|[Ll]acs?|[Tt]housand|[Mm]illion|[KkMmLl])\\b)?)(?![\\p{L}\\p{N},]|\\.\\d)", 'gu',
);
const isoDate = '\\d{4}-\\d{1,2}-\\d{1,2}';
const slashDate = '\\d{1,2}/\\d{1,2}/\\d{4}';
const months = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const goalDatePattern = new RegExp(
  '\\bby\\s+(?:\\d{4}-\\d{2}|(?:' + months + ')\\s+\\d{4})\\b|\\b(?:in|within|over)\\s+(?:\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\\s+(?:months?|years?)\\b', 'gi',
);
const wholeDatePattern = new RegExp('\\b(?:on\\s+)?(' + isoDate + '|' + slashDate + '|today|yesterday|tomorrow)\\b', 'gi');
const weekday = '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)';
const namedTransactionDate = '(?:' + months + ')(?:\\s+(?:\\d{4}|\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?))?';
const shortSlashDate = '\\d{1,2}\\s*/\\s*\\d{1,2}(?:\\s*/\\s*\\d{2})?';
const unsupportedDatePattern = new RegExp('\\b(?:(?:last|this|previous|next)\\s+(?:night|week|month|' +
  weekday + '|' + namedTransactionDate + ')|(?:on|in|during)\\s+(?:(?:the\\s+)?(?:' + weekday +
  '|\\d{1,2}(?:st|nd|rd|th)(?:\\s+(?:of\\s+)?' + namedTransactionDate + ')?)|' + namedTransactionDate +
  '|' + shortSlashDate + '(?!\\s*/)))\\b', 'gi');
const shortDateReply = new RegExp('^' + shortSlashDate + '[.!]?$', 'i');
const unclearAmountPattern = /(?<![\p{L}\p{N}])(?:(?:\p{Sc}|[A-Z]{3}\s+|[Rr][Ss]\.?\s*)?\d[\d,.]*(?:\s*[/⁄+*×÷–—-]\s*(?:\p{Sc}\s*)?\d[\d,.]*|[eE][+-]?\d+)|(?:\p{Sc}\s*)?\d+(?:\.\d+){2,}|[+−-]\s*(?:\p{Sc}\s*|[A-Z]{3}\s+)\d[\d,.]*)(?![\p{L}\p{N}])/gu;
const transactionRateSuffix = new RegExp('^\\s*(?:(?:' + CURRENCIES.join('|') +
  '|rupees?|dollars?|euros?|pounds?|yen)\\s*)?(?:(?:/|per\\s+|(?:an?|each|every)\\s+)\\s*(?:d|days?|nights?|wks?|weeks?|mos?|months?|yrs?|years?|hours?|people|persons?|items?|units?)|daily|weekly|monthly|yearly|annually|each)\\b', 'i');
const unsupportedBillSchedule = /\b(?:weekly|fortnightly|quarterly|annually|yearly|every\s+(?:week|fortnight|quarter|year)|(?:per|a|each)\s+(?:week|year))\b/i;
const monthlySchedule = /\b(?:monthly|(?:each|every|per|a) month)\b/i;
const readQuestion = /^(?:(?:please|can you|could you|would you)\s+)*(?:what|why|when|where|which|how|did|do i|have i|show|list|review|tell me|summari[sz]e|analy[sz]e|check|explain|find)\b/i;
const actionVerb = /\b(?:add|create|set(?: up)?|record|log|track|schedule|register|update|change|adjust|raise|lower|increase|decrease|replace)\b/i;
const budgetUpdate = /\b(?:set|update|change|adjust|raise|lower|increase|decrease|replace)\b/i;
const billUpdateCommand = /^(?:(?:please|can you|could you|would you)\s+)*(?:update|change|adjust|set)\s+(?:(?:the|my|our)\s+)?([^\n]+?)\s+(?:(?:monthly|recurring)\s+)?(?:bill|subscription)\b\s*(.*)$/i;
const goalContributionCommand = /^(?:(?:please|can you|could you|would you)\s+)*(?:add|record|put|(?:i\s+)?saved)\s+(.+?)\s+(?:to|towards?|for)\s+(?:(?:the|my|our)\s+)?(.*?)\b(?:savings\s+)?goal\s*[.!]?$/i;
const goalProgressCommand = /^(?:(?:please|can you|could you|would you)\s+)*(?:update|change|set|record)\s+(?:(?:the\s+)?progress\s+(?:on|for)\s+(?:(?:the|my|our)\s+)?(.+?)\s+(?:savings\s+)?goal\b|(?:(?:the|my|our)\s+)?(.+?)\s+(?:savings\s+)?goal\s+(?:progress|saved(?:\s+amount)?)\b)\s*(.*)$/i;
const currencyWords = /\b(?:rupees?|dollars?|pounds?|euros?|yen)\b/gi;
const filler = /[.,!?:;]+$/g;

function categoryIn(message: string, allowed: string[]) {
  const exact = allowed.find(category => category === normalizeDescription(message));
  if (exact) return exact;
  const matches = allowed.filter(category => aliases[category]?.test(message));
  return matches.length === 1 ? matches[0] : undefined;
}

function transactionType(message: string): TransactionType | undefined {
  if (/\b(?:transferred|transfer)\b/i.test(message)) return 'transfer';
  if (/\b(?:refund(?:ed)?|cashback)\b/i.test(message)) return 'refund';
  if (/\b(?:income|earned|received|got paid|salary|stipend|payroll|paycheck)\b/i.test(message)) return 'income';
  if (/\b(?:expense|spent|paid|bought|purchased|purchase|payment|debit)\b/i.test(message)) return 'expense';
}

function entryKind(message: string): EntryKind | undefined {
  if (readQuestion.test(message)) return;
  const command = actionVerb.test(message);
  if (command && /\b(?:goal|savings target)\b/i.test(message) && !/\b(?:goals|progress)\b/i.test(message)) return 'goal';
  if (command && /\bbudget\b/i.test(message) && (categoryIn(message, SPENDING_CATEGORIES) || /\d|\bcategory\b/i.test(message))) return 'budget';
  if (command && (/\b(?:recurring|regular|subscription)\b/i.test(message) && /\b(?:bill|payment|subscription)\b/i.test(message) ||
    /^\s*(?:(?:please|can you|could you)\s+)*(?:add|create|set up|schedule|register)\b.*\bbill\b/i.test(message) ||
    monthlySchedule.test(message) && (/\b(?:bill|subscription)\b/i.test(message) || !transactionType(message)))) return 'bill';
  if (/^my\s/i.test(message) && monthlySchedule.test(message) && /\d/.test(message) && categoryIn(message, ['housing', 'subscriptions'])) return 'bill';
  if (/^i\s+pay\b/i.test(message) && monthlySchedule.test(message) && /\d/.test(message)) return 'bill';
  if (command && /\b(?:transactions?|expense|income|refund|transfer|payment|spent|paid)\b/i.test(message)) return 'transaction';
  if (/^(?:please\s+)?(?:log|record)\b/i.test(message) && /\d/i.test(message)) return 'transaction';
  if (/^(?:i (?:just )?)?(?:spent|paid|bought|purchased|earned|received|got paid|got (?:an?|\d)|transferred|was refunded)\b/i.test(message)) return 'transaction';
}

function printableName(name: string, max: number) {
  const result = name.trim().replace(filler, '').replace(/\s+/g, ' ').trim();
  if (!result || result.length > max || !/\p{L}/u.test(result)) return;
  return result === result.toLowerCase() ? result[0].toUpperCase() + result.slice(1) : result;
}

function title(text: string) {
  return text[0].toUpperCase() + text.slice(1);
}

function daysEarlier(today: string) {
  const date = new Date(today + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function transactionDate(message: string, today: string, currency: string, awaitingDate: boolean) {
  const matches = [...message.matchAll(wholeDatePattern)];
  const withoutExactDate = message.replace(wholeDatePattern, ' ');
  const shortReply = awaitingDate && shortDateReply.test(withoutExactDate.trim());
  const withoutDate = shortReply ? '' : withoutExactDate.replace(unsupportedDatePattern, ' ');
  const unclear = shortReply || withoutDate !== withoutExactDate;
  if (matches.length !== 1 || unclear) return { date: undefined, seen: matches.length > 0 || unclear, withoutDate };
  const dateText = matches[0][1].toLowerCase();
  if (dateText === 'today' || dateText === 'yesterday') return { date: dateText === 'today' ? today : daysEarlier(today), seen: true, withoutDate };
  let date = dateText;
  if (dateText.includes('/')) {
    const parts = dateText.split('/');
    let [day, month] = parts;
    const year = parts[2];
    // Bare numeric dates with two possible conventions need a clear day.
    if (Number(day) <= 12 && Number(month) <= 12 && day !== month && currency !== 'INR') return { date: undefined, seen: true, withoutDate };
    if (Number(month) > 12 && currency !== 'INR') [day, month] = [month, day];
    date = [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-');
  }
  return { date: validDate(date) && date <= today ? date : undefined, seen: true, withoutDate };
}

const billingDay = /\b(?:(?:due(?:\s+date)?\s*(?:is\s+|on\s+)?|(?:bill\s+)?day\s*|(?:on|every)\s+(?:the\s+)?)(\d{1,2})(?:st|nd|rd|th)?(?![\d.,])\b|(\d{1,2})(?:st|nd|rd|th)?\s+(?:(?:of|each|every)\s+(?:the\s+)?(?:month|monthly)|monthly)\b)/gi;
function recurringDay(message: string, awaitingDay: boolean) {
  const matches = [...message.matchAll(billingDay)];
  const standalone = awaitingDay ? /^(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?[.!]?$/i.exec(message.trim()) : null;
  const withoutDate = standalone ? '' : message.replace(billingDay, ' ');
  const day = Number(standalone?.[1] || (matches.length === 1 ? matches[0][1] || matches[0][2] : NaN));
  return { day: day >= 1 && day <= 31 ? day : undefined, seen: Boolean(standalone || matches.length), withoutDate };
}

function enteredAmounts(message: string, currency: string, allowZero: boolean, isTransaction = false) {
  const simpleAmounts = message.replace(unclearAmountPattern, ' ');
  if (simpleAmounts !== message) {
    return { found: true, ambiguous: false, amount: undefined, withoutAmount: simpleAmounts, unclearNotation: true, rate: false };
  }
  const matches = [...message.matchAll(amountPattern)].filter(match => {
    const after = message.slice(match.index + match[0].length);
    return !/^(?:[-/]\s*\d|-\p{L}|[ \t]*(?:%|months?\b|weeks?\b|days?\b|years?\b))/iu.test(after);
  }).map(match => {
    let marker = match.groups?.marker ?? '';
    const tail = message.slice(match.index + match[0].length);
    const rate = isTransaction ? transactionRateSuffix.exec(tail)?.[0] : undefined;
    const quantity = (match.groups?.quantity ?? '').replace(/(?:[Ll])$/, currency === 'INR' ? ' lakh' : 'L');
    // Uppercase command words can resemble ISO codes.
    if (/^[A-Z]{3}$/i.test(marker) && !CURRENCIES.includes(marker.toUpperCase())) marker = '';
    if (!marker) {
      const spelled = /^[ \t]*(rupees?|dollars?|euros?|pounds?|yen)\b/i.exec(tail)?.[1].toLowerCase();
      if (spelled) marker = spelled.startsWith('rupee') ? 'INR' : spelled.startsWith('dollar') ? 'USD' : spelled.startsWith('euro') ? 'EUR' : spelled.startsWith('pound') ? 'GBP' : 'JPY';
    }
    const prefix = match.groups?.marker && !marker ? match.groups.marker : '';
    const index = match.index + prefix.length;
    return { start: index, end: match.index + match[0].length + (rate?.length ?? 0), amount: parsePlanAmount(marker + ' ' + quantity, currency, allowZero), rate: Boolean(rate) };
  });
  const selected = matches.length === 1 ? matches[0] : undefined;
  return {
    found: matches.length > 0,
    ambiguous: matches.length > 1,
    amount: selected?.amount,
    withoutAmount: selected ? message.slice(0, selected.start) + ' ' + message.slice(selected.end) : message,
    unclearNotation: false,
    rate: matches.some(match => match.rate),
  };
}

function nameIn(message: string, kind: EntryKind, isFollowUp: boolean) {
  const withoutExtras = message
    .replace(/\b(?:via|using|with|through|by)\s+(?:upi|cash|credit card|debit card|card|gpay|google pay|phonepe|paytm)\b/gi, ' ')
    .replace(/\b(?:a|per|every|each)\s+month\b|\bmonthly\b/gi, ' ')
    .replace(/\b(?:under|category|categorized? as|label as)\s*:?\s*[\w -]+$/i, ' ')
    .replace(currencyWords, ' ')
    .replace(/\s+for\s+$/i, ' ');
  const withCue = /\b(?:for|at|from|to|toward|on|named|called)\s+([^\n]+)$/i.exec(withoutExtras)?.[1];
  const description = withCue ?? withoutExtras
    .replace(/^\s*((?:please|can you|could you|i(?: just)?)\s+)+/i, '')
    .replace(/^\s*(?:add|create|set(?:\s+up)?|record|log|track|schedule|register|update|change|adjust|bought|purchased|spent|earned|got paid|paid|pay|received|transferred)\b\s*/i, '')
    .replace(/^\s*(?:(?:a|an|the|my|new|recurring|regular|bill|saving(?:s)?|goal|target|transaction|expense|income|amount|transfer|refund)(?:\s+|$))+/i, '')
    .replace(/\b(?:recurring bill|(?:monthly )?bill|(?:savings )?goal|transaction|expense|income|refund)\s*$/i, '');
  const name = description.trim().replace(/^(?:a|an|the|my)\s+/i, '').trim().replace(/^[:;,.—-]+|[:;,.—-]+$/g, '')
    .replace(/\s+(?:with (?:a )?target(?: of)?|total(?: of)?|amount(?: of)?|of|at|for|is|costs?|runs?)\s*$/i, '').trim();
  if (/^(?:for|on|at|from|to|yes|no|thanks?|sure|okay|none|this|monthly|record it|save it|confirm|cancel|today|yesterday)(?:\s|$)/i.test(name) || /\d+[/\-]\d+\b/.test(name)) return;
  if (isFollowUp && !withCue && /[?]|^(?:what|how|actually)\b/i.test(name)) return;
  return printableName(name, kind === 'transaction' ? 500 : 100);
}

function rememberedCategory(state: FinanceState, name: string, kind: EntryKind, type?: TransactionType) {
  const remembered = new Set(state.transactions
    .filter(row => normalizeDescription(row.description) === normalizeDescription(name) && row.category !== 'other' &&
      (kind === 'bill' ? row.type === 'expense' : row.type === type))
    .map(row => row.category));
  return remembered.size === 1 ? [...remembered][0] : undefined;
}

function namedEntries<T extends { name: string }>(entries: T[], name: string) {
  const key = normalizeDescription(name);
  return entries.filter(entry => normalizeDescription(entry.name) === key);
}

function savedAfterChange(goal: Goal, fields: LedgerFields) {
  return (fields.change === 'goal-contribution' ? goal.saved : 0) + fields.amount!;
}

function reviewDraft(kind: EntryKind, fields: LedgerFields, state: FinanceState, forceQuestion?: { field: Field; prompt: string }): LedgerTurnDraft {
  const currency = state.currency;
  const base = { kind, fields, currency };
  const ask = (field: Field, prompt: string): LedgerTurnDraft => ({ ...base, field, prompt, ready: false });
  const show = (summary: string, prior?: Pick<LedgerTurnDraft, 'priorBudget' | 'priorBill' | 'priorGoal'>): LedgerTurnDraft => ({
    ...base, ready: true, prompt: 'Here’s the draft. Review the details before saving.', summary, ...prior,
  });
  if (forceQuestion) return ask(forceQuestion.field, forceQuestion.prompt);
  if (fields.change === 'bill-update') {
    if (!fields.name) return ask('name', 'Which recurring bill should I update?');
    const matches = namedEntries(state.bills, fields.name);
    if (matches.length !== 1) return ask('name', matches.length ? 'More than one bill has that name. Choose the bill directly in Recurring bills.' : 'I couldn’t find that recurring bill. What name is it saved under?');
    const priorBill = matches[0];
    if (fields.unsupportedSchedule) return ask('schedule', 'Finch tracks monthly recurring bills. Which day of the month is this bill due?');
    if (fields.amount === undefined && fields.day === undefined) return ask('amount', 'What monthly amount or due day should I use for ' + priorBill.name + '?');
    const amount = fields.amount ?? priorBill.amount;
    const day = fields.day ?? priorBill.day;
    if (amount === priorBill.amount && day === priorBill.day) return ask('conflict', 'That matches the saved amount and due day. What should change?');
    const changes = [];
    if (amount !== priorBill.amount) changes.push(money(priorBill.amount, currency) + ' → ' + money(amount, currency) + ' per month');
    if (day !== priorBill.day) changes.push('due day ' + priorBill.day + ' → ' + day);
    return show(priorBill.name + ' · ' + changes.join(' · '), { priorBill: { ...priorBill } });
  }
  if (fields.change === 'goal-contribution' || fields.change === 'goal-progress') {
    if (!fields.name) return ask('name', 'Which savings goal should I update?');
    const matches = namedEntries(state.goals, fields.name);
    if (matches.length !== 1) return ask('name', matches.length ? 'More than one goal has that name. Choose the goal directly in Savings goals.' : 'I couldn’t find that savings goal. What name is it saved under?');
    const priorGoal = matches[0];
    if (fields.amount === undefined) return ask('amount', fields.change === 'goal-contribution' ? 'How much should I add to tracked savings in ' + currency + '?' : 'What is your total saved so far in ' + currency + '?');
    const saved = savedAfterChange(priorGoal, fields);
    if (saved === priorGoal.saved) return ask('conflict', 'That matches the amount already saved. What should change?');
    if (!Number.isSafeInteger(saved) || saved > MAX_MONEY) return ask('amount', 'That would exceed the amount Finch can track. What amount should I use?');
    return show(priorGoal.name + ' · saved ' + money(priorGoal.saved, currency) + ' → ' + money(saved, currency) + ' · target ' + money(priorGoal.target, currency) + ' · savings tracking only', { priorGoal: { ...priorGoal } });
  }
  if (kind === 'transaction' && !fields.type) return ask('type', 'Is this an expense, income, refund, or transfer?');
  if (kind === 'budget' && !fields.category) return ask('category', 'Which category should this monthly budget cover?');
  if (kind === 'bill' && fields.unsupportedSchedule) return ask('schedule', 'Finch tracks monthly recurring bills. Does this payment recur every month?');
  if (fields.amount === undefined) return ask('amount', 'What amount should I use in ' + currency + '?');
  if (kind !== 'budget' && !fields.name) return ask('name', kind === 'transaction' ? 'What was the payment for?' : kind === 'bill' ? 'What is the bill called?' : 'What are you saving for?');
  const total = money(fields.amount, currency);
  if (kind === 'budget') {
    const category = fields.category!;
    const saved = state.budgets.find(entry => entry.category === category);
    if (saved?.limit === fields.amount) return ask('conflict', title(category) + ' already has that monthly limit. Tell me a different amount to change it.');
    if (saved && !fields.allowBudgetUpdate) return ask('conflict', title(category) + ' already has a monthly limit. Say “update the ' + category + ' budget” to replace it.');
    const detail = saved ? ' · current limit ' + money(saved.limit, currency) : '';
    return show(title(category) + ' budget · ' + total + ' per month' + detail, saved ? { priorBudget: { id: saved.id, limit: saved.limit } } : undefined);
  }
  if (kind === 'transaction') {
    if (!fields.date) return ask('date', 'When did this happen? Use today, yesterday, or a date in YYYY-MM-DD format.');
    const fingerprint = transactionFingerprint({ description: fields.name!, amount: fields.amount, date: fields.date, type: fields.type!, category: fields.category ?? 'other', id: '', createdAt: '' });
    if (state.transactions.some(entry => transactionFingerprint(entry) === fingerprint)) return ask('conflict', 'This matches a transaction already in your ledger. Check Transactions or give me a different date or description.');
    return show(title(fields.type!) + ' · ' + total + ' · ' + fields.name + ' · ' + title(fields.category ?? 'other') + ' · ' + fields.date);
  }
  if (kind === 'bill') {
    if (!fields.day) return ask('day', 'Which day of each month is the bill due?');
    if (state.bills.some(entry => normalizeDescription(entry.name) === normalizeDescription(fields.name!))) return ask('conflict', 'A recurring bill with this name is already in your ledger. Open Recurring bills to edit it or give this bill a different name.');
    return show(fields.name + ' · ' + total + ' per month · due day ' + fields.day + ' · ' + title(fields.category ?? 'other'));
  }
  if (state.goals.some(entry => normalizeDescription(entry.name) === normalizeDescription(fields.name!))) return ask('conflict', 'You already have a savings goal with that name. Give me a different name to start another one.');
  return show(fields.name + ' · ' + total + ' target' + (fields.targetMonth ? ' · by ' + fields.targetMonth : ''));
}

type ExistingRequest = { change: ExistingChange; name: string; detail: string };

function existingChangeIn(reply: string): ExistingRequest | undefined {
  const contribution = goalContributionCommand.exec(reply);
  if (contribution) return { change: 'goal-contribution', name: contribution[2], detail: contribution[1] };
  const progress = goalProgressCommand.exec(reply);
  if (progress) return { change: 'goal-progress', name: progress[1] ?? progress[2], detail: progress[3] };
  const bill = billUpdateCommand.exec(reply);
  if (bill) return { change: 'bill-update', name: bill[1], detail: bill[2] };
}

function existingTurn(reply: string, state: FinanceState, explicit?: ExistingRequest, previous?: LedgerTurnDraft) {
  const fields: LedgerFields = explicit ? { change: explicit.change, name: printableName(explicit.name, 100) } : { ...previous?.fields };
  const kind = fields.change === 'bill-update' ? 'bill' : 'goal';
  let content = explicit?.detail ?? reply;
  const awaiting = explicit ? undefined : previous?.field;
  let needsDay = false;
  if (kind === 'bill') {
    const wantsDay = /\b(?:due(?: date)?|day)\b/i.test(content);
    const normalized = content.replace(/\b(?:due date|day)\s+to\s+/i, 'due on ').replace(/^to\s+(?=(?:the\s+)?\d{1,2}(?:st|nd|rd|th)\b)/i, 'on ');
    const schedule = recurringDay(normalized, awaiting === 'day' || awaiting === 'schedule');
    if (schedule.seen) fields.day = schedule.day;
    if (unsupportedBillSchedule.test(content)) fields.unsupportedSchedule = true;
    else if (monthlySchedule.test(content) || schedule.day) fields.unsupportedSchedule = false;
    content = schedule.withoutDate;
    needsDay = !fields.unsupportedSchedule && (schedule.seen ? !schedule.day : wantsDay || awaiting === 'day');
  }
  const amounts = enteredAmounts(content, state.currency, fields.change === 'goal-progress');
  if (amounts.found) fields.amount = amounts.amount;
  if (!explicit && awaiting === 'name') {
    const name = nameIn(amounts.withoutAmount, kind, true);
    if (name) fields.name = name;
  }
  if (amounts.ambiguous) return reviewDraft(kind, fields, state, { field: 'amount', prompt: 'I found more than one amount. Tell me the single amount to use.' });
  if (amounts.unclearNotation) return reviewDraft(kind, fields, state, { field: 'amount', prompt: 'Enter one exact amount in ' + state.currency + ' so I can update the draft.' });
  if (amounts.found && amounts.amount === undefined) return reviewDraft(kind, fields, state, { field: 'amount', prompt: 'Enter a valid amount in ' + state.currency + ' for this workspace.' });
  if (needsDay) return reviewDraft(kind, fields, state, { field: 'day', prompt: 'Which day of the month is the bill due? Enter a day from 1 to 31.' });
  if (!explicit && previous?.ready && JSON.stringify(fields) === JSON.stringify(previous.fields)) return null;
  return reviewDraft(kind, fields, state);
}

/** Draft changes from explicit conversational requests. Applying a draft is a separate step. */
export function parseLedgerTurn(message: string, state: FinanceState, today: string, pending?: LedgerTurnDraft): LedgerTurnDraft | null {
  if (!validDate(today)) throw new Error('The workspace date is invalid.');
  const reply = message.trim();
  if (!reply || readQuestion.test(reply)) return null;
  const intent = entryKind(reply);
  const previous = pending?.currency === state.currency ? pending : undefined;
  const existing = existingChangeIn(reply);
  if (existing || previous?.fields.change && !intent) return existingTurn(reply, state, existing, previous);
  const kind = intent ?? previous?.kind;
  if (!kind) return null;
  const confirmsBudgetEdit = kind === 'budget' && previous?.field === 'conflict' && budgetUpdate.test(reply);
  const continueDraft = previous?.kind === kind && (!intent || confirmsBudgetEdit);
  const fields: LedgerFields = continueDraft ? { ...previous.fields } : {};
  const awaiting = continueDraft ? previous.field : undefined;
  let content = reply;
  if (kind === 'transaction') {
    const when = transactionDate(content, today, state.currency, awaiting === 'date');
    if (when.seen) fields.date = when.date;
    else if (!continueDraft) fields.date = today;
    content = when.withoutDate;
    const movement = transactionType(content);
    if (movement) fields.type = movement;
    else if (!fields.type && /^(?:please\s+)?(?:log|record)\b/i.test(content) && /\d/.test(content)) fields.type = 'expense';
  } else if (kind === 'bill') {
    const schedule = recurringDay(content, awaiting === 'day');
    if (schedule.seen) fields.day = schedule.day;
    if (unsupportedBillSchedule.test(content)) fields.unsupportedSchedule = true;
    else if (monthlySchedule.test(content)) fields.unsupportedSchedule = false;
    content = schedule.withoutDate;
  } else if (kind === 'goal') {
    const deadline = interpretPlanReply(content, 'target', { priority: 'saving' }, state.currency, today.slice(0, 7)).goalMonth;
    if (deadline) fields.targetMonth = deadline;
    content = content.replace(goalDatePattern, ' ');
  }
  const amounts = enteredAmounts(content, state.currency, kind === 'budget', kind === 'transaction');
  if (amounts.found) fields.amount = amounts.rate ? undefined : amounts.amount;
  if (amounts.ambiguous) return reviewDraft(kind, fields, state, { field: 'amount', prompt: 'I found more than one amount. Tell me about one entry and the amount to use.' });
  content = amounts.withoutAmount;
  if (kind === 'budget' && budgetUpdate.test(reply)) fields.allowBudgetUpdate = true;
  if (kind !== 'budget' && (intent || awaiting === 'name' || !fields.name || /\b(?:named|called|for|at|from|to|toward)\b/i.test(content))) {
    const name = nameIn(content, kind, !intent);
    if (name) fields.name = name;
  }
  if (kind !== 'goal') {
    const allowed = kind === 'budget' || kind === 'bill' ? SPENDING_CATEGORIES : CATEGORIES;
    const explicit = /\b(?:category|categorized? as|label as|under)\s*:?\s*(\w+)\b/i.exec(content)?.[1];
    const supplied = explicit ? allowed.find(category => category === explicit.toLowerCase()) : categoryIn(content, allowed);
    if (supplied) fields.category = supplied;
    else if (!fields.category && fields.name) fields.category = rememberedCategory(state, fields.name, kind, fields.type) ?? categoryIn(fields.name, allowed);
  }
  if (!intent && previous?.ready && !amounts.found && JSON.stringify(fields) === JSON.stringify(previous.fields)) return null;
  if (amounts.rate) return reviewDraft(kind, fields, state, { field: 'amount', prompt: 'That looks like a rate. What exact total was paid in ' + state.currency + '?' });
  if (amounts.unclearNotation) return reviewDraft(kind, fields, state, { field: 'amount', prompt: 'Enter one exact amount in ' + state.currency + ' so I can update the draft.' });
  if (amounts.found && amounts.amount === undefined) return reviewDraft(kind, fields, state, { field: 'amount', prompt: 'Enter a valid amount in ' + state.currency + ' for this workspace.' });
  return reviewDraft(kind, fields, state);
}

export function applyLedgerDraft(state: FinanceState, draft: LedgerTurnDraft, createId: () => string = () => crypto.randomUUID()): FinanceState {
  if (!draft.ready || draft.currency !== state.currency) throw new Error('Review a complete draft in this workspace first.');
  if (draft.kind === 'budget') {
    const current = state.budgets.find(entry => entry.category === draft.fields.category);
    if (current?.id !== draft.priorBudget?.id || current?.limit !== draft.priorBudget?.limit) throw new Error('That budget changed. Ask Finch to draft it again before saving.');
  }
  if (draft.fields.change === 'bill-update') {
    const prior = draft.priorBill;
    const [current] = namedEntries(state.bills, draft.fields.name ?? '');
    if (!prior || !current || current.id !== prior.id || current.name !== prior.name || current.amount !== prior.amount || current.day !== prior.day || current.category !== prior.category || current.active !== prior.active) {
      throw new Error('That recurring bill changed. Ask Finch to draft it again before saving.');
    }
  }
  if (draft.fields.change === 'goal-contribution' || draft.fields.change === 'goal-progress') {
    const prior = draft.priorGoal;
    const [current] = namedEntries(state.goals, draft.fields.name ?? '');
    if (!prior || !current || current.id !== prior.id || current.name !== prior.name || current.saved !== prior.saved || current.target !== prior.target || current.targetMonth !== prior.targetMonth) {
      throw new Error('That savings goal changed. Ask Finch to draft it again before saving.');
    }
  }
  const rechecked = reviewDraft(draft.kind, draft.fields, state);
  if (!rechecked.ready) throw new Error(rechecked.prompt);
  const { fields } = draft;
  let updated: FinanceState;
  switch (draft.kind) {
    case 'transaction':
      updated = { ...state, transactions: [...state.transactions, {
        id: createId(), type: fields.type!, amount: fields.amount!, category: fields.category ?? 'other', description: fields.name!, date: fields.date!, createdAt: new Date().toISOString(),
      }] };
      break;
    case 'budget':
      updated = { ...state, budgets: draft.priorBudget
        ? state.budgets.map(entry => entry.id === draft.priorBudget!.id ? { ...entry, limit: fields.amount! } : entry)
        : [...state.budgets, { id: createId(), category: fields.category!, limit: fields.amount! }] };
      break;
    case 'bill':
      updated = { ...state, bills: draft.priorBill
        ? state.bills.map(entry => entry.id === draft.priorBill!.id ? { ...entry, amount: fields.amount ?? entry.amount, day: fields.day ?? entry.day } : entry)
        : [...state.bills, { id: createId(), name: fields.name!, amount: fields.amount!, day: fields.day!, category: fields.category ?? 'other', active: true }] };
      break;
    case 'goal':
      updated = { ...state, goals: draft.priorGoal
        ? state.goals.map(entry => entry.id === draft.priorGoal!.id ? { ...entry, saved: savedAfterChange(entry, fields) } : entry)
        : [...state.goals, { id: createId(), name: fields.name!, target: fields.amount!, saved: 0, ...(fields.targetMonth ? { targetMonth: fields.targetMonth } : {}) }] };
      break;
  }
  return validateState(updated);
}

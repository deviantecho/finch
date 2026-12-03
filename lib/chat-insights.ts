import { CATEGORIES, money, normalizeDescription, outstandingBills, summary, transactionFingerprint, validDate, type FinanceState, type Finding, type Transaction } from './finance';
import { shiftMonth } from './money-plan';

type Topic = 'spending' | 'income' | 'balance' | 'budget' | 'bills' | 'goals' | 'surplus' | 'transactions' | 'review' | 'duplicates';
type Period = { start: string; end: string; month: string; label: string; calendar: boolean };
type Query = { topic: Topic; period: Period; category?: string; merchant?: string; bill?: string; goal?: string; afterBills: boolean };
export type LedgerAnswer = { answer: string; evidence?: Finding; contextQuestion: string };

const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const namedMonth = new RegExp(`\\b(${monthNames.map(name => `${name}|${name.slice(0, 3)}`).join('|')})(?:[ ,.]+(\\d{4}))?\\b`, 'i');
const followUp = /^(?:and\b|instead\b|what about\b|how about\b|(?:this|last|next) (?:month|week)\b|(?:today|yesterday)\b)/i;
const spending = /\b(?:spend(?:ing)?|spent|expenses?|purchases?|where (?:did|has) (?:my )?money go)\b/i;
const categoryAliases: Record<string, RegExp> = {
  food: /\b(?:food|grocer(?:y|ies)|dining|eating out)\b/i,
  transport: /\b(?:transport(?:ation)?|commuting|transit|fuel)\b/i,
  housing: /\b(?:housing|rent|utilities|mortgage)\b/i,
  health: /\b(?:health(?:care)?|medical)\b/i,
  salary: /\b(?:salary|stipend|wages)\b/i,
  freelance: /\b(?:freelanc(?:e|ing)|side gig)\b/i,
};

function dateText(value: string) {
  return new Intl.DateTimeFormat('en', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${value}T12:00:00Z`));
}

function shiftDate(value: string, days: number) {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function monthPeriod(month: string): Period {
  const start = `${month}-01`;
  const end = shiftDate(`${shiftMonth(month, 1)}-01`, -1);
  return { start, end, month, label: `${monthNames[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`, calendar: true };
}

function datePeriod(start: string, end = start): Period {
  return { start, end, month: start.slice(0, 7), label: start === end ? dateText(start) : `${dateText(start)} to ${dateText(end)}`, calendar: false };
}

function periodIn(message: string, today: string): Period | undefined {
  const month = today.slice(0, 7);
  const dates = [...message.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)].map(match => match[0]);
  if (validDate(dates[0]) && validDate(dates[1])) return dates[0] <= dates[1] ? datePeriod(dates[0], dates[1]) : undefined;
  if (validDate(dates[0])) return datePeriod(dates[0]);
  const iso = /\b(\d{4}-\d{2})(?!-\d)\b/.exec(message)?.[1];
  if (iso && validDate(`${iso}-01`)) return monthPeriod(iso);
  if (/\b(?:past|last) (?:seven|7) days\b/i.test(message)) return datePeriod(shiftDate(today, -6), today);
  const week = /\b(this|last|next) week\b/i.exec(message)?.[1]?.toLowerCase();
  if (week) {
    const monday = shiftDate(today, -(new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7);
    const start = shiftDate(monday, week === 'last' ? -7 : week === 'next' ? 7 : 0);
    return datePeriod(start, shiftDate(start, 6));
  }
  if (/\byesterday\b/i.test(message)) return datePeriod(shiftDate(today, -1));
  if (/\btoday\b/i.test(message)) return datePeriod(today);
  const relative = /\b(this|last|previous|next) month\b/i.exec(message)?.[1]?.toLowerCase();
  if (relative) return monthPeriod(shiftMonth(month, relative === 'this' ? 0 : relative === 'next' ? 1 : -1));
  const named = namedMonth.exec(message);
  if (named && (named[2] || !/^may$/i.test(named[1]) || /(?:\bin|\bduring|\babout|\bfor)\s+may\b/i.test(message))) {
    const number = monthNames.findIndex(name => name.toLowerCase().startsWith(named[1].toLowerCase())) + 1;
    const year = named[2] ?? String(Number(month.slice(0, 4)) - (number > Number(month.slice(5)) ? 1 : 0));
    const found = `${year}-${String(number).padStart(2, '0')}`;
    if (validDate(`${found}-01`)) return monthPeriod(found);
  }
}

function entityIn(values: string[], text: string) {
  const normalized = ` ${normalizeDescription(text)} `;
  return values.map(value => ({ value, name: normalizeDescription(value) }))
    .filter(({ name }) => name && normalized.includes(` ${name} `)).sort((a, b) => b.name.length - a.name.length)[0]?.value;
}

function categoryIn(message: string) {
  return CATEGORIES.find(category => categoryAliases[category]?.test(message) || new RegExp(`\\b${category}\\b`, 'i').test(message));
}

function topicIn(message: string, goal?: string, bill?: string): Topic | undefined {
  if (/\b(?:duplicat\w*|charged twice|double charge)\b/i.test(message)) return 'duplicates';
  if (/\b(?:budget\w*|monthly limits?|over the limit)\b/i.test(message)) return 'budget';
  if (/\b(?:balance|after (?:my |the )?bills)\b/i.test(message)) return 'balance';
  if (/\b(?:savings? goals?|goals?|target|progress|on track)\b/i.test(message) || goal) return 'goals';
  if (/\b(?:surplus|did i save|money left over)\b/i.test(message)) return 'surplus';
  if (/^(?:review|summarize|summary|overview)\b/i.test(message) || /\b(?:monthly review|review my month|money overview)\b/i.test(message)) return 'review';
  if (spending.test(message)) return 'spending';
  if (/\b(?:income|earn(?:ed|ings)?|salary|stipend|take home|got paid|wages|freelanc\w*)\b/i.test(message)) return 'income';
  if (/\b(?:bills?|due|recurring|subscriptions?)\b/i.test(message) || bill) return 'bills';
  if (/\b(?:transactions?|receipts?|payments?)\b/i.test(message)) return 'transactions';
}

function merchantIn(message: string, topic: Topic, category?: string) {
  if (topic === 'income' && category) return;
  const match = /\b(?:at|from|with|on)\s+(.+?)(?=\s+(?:in|during|this|last|next|today|yesterday|on|over|for)\b|[?!.]|$)/i.exec(message)?.[1];
  if (!match || match.length > 80 || /^(?:the (?:start|end)|my |this |last |next |today$|yesterday$|\d{4}-)/i.test(match)) return;
  const normalized = normalizeDescription(match);
  if (category && (normalized === category || ['groceries', 'grocery', 'dining', 'transportation', 'commuting', 'transit', 'fuel', 'rent', 'utilities', 'medical', 'healthcare'].includes(normalized))) return;
  if (namedMonth.test(normalized) || /^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|a|what|which)\b/i.test(normalized)) return;
  return normalized;
}

function readQuery(message: string, state: FinanceState, today: string, previousQuestion?: string): Query | undefined {
  const marker = /^(spending|income|balance|budget|bills|goals|surplus|transactions|review|duplicates)\u241f/.exec(previousQuestion ?? '');
  const usePrevious = previousQuestion && (followUp.test(message) || Boolean(periodIn(message, today) && message.trim().split(/\s+/).length < 4));
  let previous: Query | undefined;
  if (usePrevious && marker) {
    try {
      const saved = JSON.parse(previousQuestion.slice(marker[0].length)) as Query | null;
      if (saved?.topic === marker[1] && validDate(saved.period?.start) && validDate(saved.period?.end)) previous = saved;
    } catch { /* Ignore stale context. */ }
  } else if (usePrevious) previous = readQuery(previousQuestion, state, today);
  const goal = entityIn(state.goals.map(item => item.name), message);
  const bill = entityIn(state.bills.map(item => item.name), message);
  const category = categoryIn(message);
  const explicit = topicIn(message, goal, bill);
  const topic = (followUp.test(message) && previous && (category || bill) && !spending.test(message) && !/\b(?:budget|due|bills?|goals?)\b/i.test(message) ? previous.topic : explicit)
    ?? previous?.topic;
  if (!topic) return;
  const inherit = previous?.topic === topic;
  return { topic, period: periodIn(message, today) ?? (inherit ? previous?.period : undefined) ?? monthPeriod(today.slice(0, 7)),
    category: category ?? (inherit ? previous?.category : undefined),
    merchant: merchantIn(message, topic, category) ?? (inherit && !category ? previous?.merchant : undefined),
    bill: bill ?? (inherit ? previous?.bill : undefined),
    goal: goal ?? (inherit ? previous?.goal : undefined),
    afterBills: /\bafter (?:my |the )?bills\b/i.test(message) || Boolean(inherit && previous?.afterBills),
  };
}

const titleCase = (value: string) => value[0].toUpperCase() + value.slice(1);
const isSpending = (entry: Transaction) => entry.type === 'expense' || entry.type === 'refund';
const net = (entries: Transaction[]) => entries.reduce((total, entry) => total + (entry.type === 'refund' ? -entry.amount : entry.amount), 0);

function evidenceFor(title: string, entries: Transaction[]): Finding | undefined {
  const sorted = [...new Map(entries.map(entry => [entry.id, entry])).values()].sort((a, b) => b.date.localeCompare(a.date));
  if (!sorted.length) return;
  const shown = sorted.slice(0, 24);
  const detail = sorted.length > shown.length ? `Showing 24 of ${sorted.length} records, most recent first.` : `${sorted.length} ${sorted.length === 1 ? 'record supports' : 'records support'} this answer.`;
  return { id: `chat-${title}`, title, detail, severity: 'info', transactionIds: shown.map(entry => entry.id) };
}

function previousPeriod(period: Period, today: string): Period {
  if (!period.calendar) {
    const span = Math.round((Date.parse(period.end) - Date.parse(period.start)) / 86400000) + 1;
    return datePeriod(shiftDate(period.start, -span), shiftDate(period.start, -1));
  }
  const previous = monthPeriod(shiftMonth(period.month, -1));
  if (today >= period.end || today < period.start) return previous;
  const priorEnd = `${previous.month}-${today.slice(8)}`;
  return datePeriod(previous.start, priorEnd < previous.end ? priorEnd : previous.end);
}

/** Answer ledger questions with observed records and application arithmetic. */
export function answerLedgerQuestion(message: string, state: FinanceState, today: string, previousQuestion?: string): LedgerAnswer | null {
  if (!message.trim() || !validDate(today)) return null;
  if (/^(?:please\s+)?(?:add|log|record|create|set|update|edit|delete|remove|mark|track)\b/i.test(message.trim())) return null;
  const comparison = /\b(?:compare|compared|difference|changed|change|vs\.?|versus|(?:higher|lower|more|less)\b.*\bthan)\b/i.test(message);
  const [currentText, compareText] = comparison ? message.split(/\b(?:vs\.?|versus|compared (?:to|with)|than)\b/i, 2) : [message];
  const query = readQuery(currentText.trim(), state, today, previousQuestion);
  if (!query) return null;
  const { topic, period, category, merchant, bill, goal, afterBills } = query;
  const fmt = (amount: number) => money(amount, state.currency);
  const posted = state.transactions.filter(entry => entry.date <= today);
  const rowsIn = (range: Period) => posted.filter(entry => entry.date >= range.start && entry.date <= range.end);
  const rows = rowsIn(period);
  const filtered = (entries: Transaction[]) => entries.filter(entry => (!category || entry.category === category) && (!merchant || ` ${normalizeDescription(entry.description)} `.includes(` ${merchant} `)));
  const label = period.end > today && period.start <= today ? `${period.label} through ${dateText(today)}` : period.label;
  const contextQuestion = `${topic}\u241f${JSON.stringify(query)}`;
  const answer = (text: string, evidence?: Finding): LedgerAnswer => ({ answer: text, contextQuestion, ...(evidence ? { evidence } : {}) });

  if (topic === 'goals') {
    const goals = state.goals.filter(item => !goal || item.name === goal);
    if (!goals.length) return answer('There are no savings goals in this workspace yet. Tell me what you’re saving for and how much you want to put aside.');
    const lines = goals.slice(0, 5).map(item => `- ${item.name} has ${fmt(item.saved)} saved toward ${fmt(item.target)}. ${item.saved >= item.target ? 'You’ve reached the recorded target.' : `${fmt(item.target - item.saved)} remaining.`}`);
    if (goals.length > lines.length) lines.push(`- ${goals.length - lines.length} more goals are listed in Savings goals.`);
    return answer(`Here’s the current recorded progress on ${goal ? 'that goal' : 'your savings goals'}.\n\n${lines.join('\n')}`);
  }

  if (topic === 'bills') {
    const months = [period.month];
    while (months.at(-1)! < period.end.slice(0, 7) && months.length < 12) months.push(shiftMonth(months.at(-1)!, 1));
    if (months.at(-1)! < period.end.slice(0, 7)) return answer('Choose a month or up to 12 months of dates to check scheduled bills.');
    const schedules = months.flatMap(month => outstandingBills({ ...state, transactions: posted }, month)).filter(item =>
      (!bill || item.name === bill) && item.dueDate >= period.start && item.dueDate <= period.end).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    if (!schedules.length) return answer(`I found no ${bill ? `active ${bill} schedule` : 'confirmed recurring bills'} for ${period.label}.`);
    const remaining = schedules.reduce((total, item) => total + item.remaining, 0);
    const due = schedules.slice(0, 6).map(item => `- ${item.name} · ${fmt(item.amount)} on ${dateText(item.dueDate)}. ${item.remaining ? `${fmt(item.remaining)} still unmatched in Finch.` : 'Matched to recorded payments.'}`);
    if (schedules.length > due.length) due.push(`- ${schedules.length - due.length} more are listed in Recurring bills.`);
    const matching = new Set(schedules.flatMap(item => item.transactionIds));
    return answer(`${schedules.length} scheduled ${schedules.length === 1 ? 'bill' : 'bills'} in ${period.label}. ${fmt(remaining)} remains unmatched in Finch.\n\n${due.join('\n')}`, evidenceFor('Matched bill payments', posted.filter(entry => matching.has(entry.id))));
  }

  if (topic === 'budget') {
    const budgetPeriod = period.calendar ? period : monthPeriod(period.month);
    const budgetRows = rowsIn(budgetPeriod).filter(isSpending).filter(entry => !category || entry.category === category);
    const plans = state.budgets.filter(item => !category || item.category === category);
    const subject = category ? `${titleCase(category)} budget` : 'Combined monthly budget';
    const spent = net(budgetRows);
    const limit = plans.reduce((total, item) => total + item.limit, 0);
    const headline = !plans.length ? `There’s no recorded ${category ? `${category} limit` : 'monthly budget'} for me to compare against.`
      : `${subject} for ${budgetPeriod.label} is ${fmt(limit)}. You’ve recorded ${fmt(spent)} in net spending${spent > limit ? `, ${fmt(spent - limit)} over the limit.` : `, leaving ${fmt(limit - spent)} against the limit.`}`;
    return answer(!plans.length && budgetRows.length ? `${headline} Net spending for ${budgetPeriod.label} is ${fmt(spent)}.` : headline, evidenceFor('Budget spending records', budgetRows));
  }

  if (topic === 'balance') {
    if (period.start > today) return answer(`There’s no recorded balance for ${period.label} yet.`);
    const bounded = posted.filter(entry => entry.date <= period.end && entry.type !== 'transfer');
    const balanceMonth = (period.end < today ? period.end : today).slice(0, 7);
    const totals = summary({ ...state, transactions: bounded }, balanceMonth);
    const after = afterBills ? ` After ${fmt(totals.upcomingTotal)} in unmatched confirmed bills, ${fmt(totals.availableAfterBills)} is the recorded estimate.` : '';
    return answer(`Your recorded balance through ${dateText(period.end < today ? period.end : today)} is ${fmt(totals.balance)}.${after} It uses your opening balance and ledger activity.`, evidenceFor('Recorded balance activity', bounded));
  }

  if (topic === 'duplicates') {
    const groups = new Map<string, Transaction[]>();
    for (const entry of filtered(rows)) {
      const fingerprint = transactionFingerprint(entry);
      const group = groups.get(fingerprint);
      if (group) group.push(entry);
      else groups.set(fingerprint, [entry]);
    }
    const records = [...groups.values()].filter(group => group.length > 1);
    if (!records.length) return answer(`I found no exact duplicate candidates among the records for ${label}.`);
    return answer(`${records.length} possible duplicate ${records.length === 1 ? 'group' : 'groups'} in ${label}. These records share a date, description, type and amount. Review the matches before editing them.`, evidenceFor('Possible duplicate payments', records.flat()));
  }

  if (topic === 'transactions') {
    const entries = filtered(rows).sort((a, b) => b.date.localeCompare(a.date));
    if (!entries.length) return answer(`I found no matching transactions in ${label}.`);
    const lines = entries.slice(0, 5).map(item => `- ${item.description} · ${fmt(item.amount)} ${item.type} · ${dateText(item.date)}`);
    return answer(`${entries.length} matching ${entries.length === 1 ? 'transaction' : 'transactions'} in ${label}.\n\n${lines.join('\n')}`, evidenceFor('Matching transactions', entries));
  }

  if (topic === 'review' || topic === 'surplus') {
    const income = net(rows.filter(entry => entry.type === 'income'));
    const expenses = net(rows.filter(isSpending));
    if (!rows.some(entry => entry.type !== 'transfer')) return answer(`There’s no posted income or spending for ${label} yet.`);
    return answer(`In ${label}, you recorded ${fmt(income)} in income and ${fmt(expenses)} in net spending. That’s ${fmt(Math.abs(income - expenses))} in recorded ${income < expenses ? 'shortfall' : 'surplus'} for the period.`, evidenceFor('Income and spending records', rows.filter(entry => entry.type !== 'transfer')));
  }

  const eligible = topic === 'income' ? (entry: Transaction) => entry.type === 'income' : isSpending;
  const matches = filtered(rows).filter(eligible);
  const amount = net(matches);
  const subject = topic === 'income' ? 'income' : 'net spending';
  const scope = `${category ? ` in ${titleCase(category)}` : ''}${merchant ? ` matching “${merchant}”` : ''}`;
  if (comparison) {
    const requested = compareText ? periodIn(compareText, today) : undefined;
    const aligned = previousPeriod(period, today);
    const defaultToAligned = requested?.calendar && aligned.month === requested.month && !/\bfull\b/i.test(compareText ?? '');
    const earlier = !requested || defaultToAligned ? aligned : requested;
    const previousRows = filtered(rowsIn(earlier)).filter(eligible);
    if (!matches.length || !previousRows.length) return answer(`I need matching records in both periods to compare ${subject}${scope}. I found ${matches.length} in ${label} and ${previousRows.length} in ${earlier.label}.`, evidenceFor('Available comparison records', [...matches, ...previousRows]));
    const before = net(previousRows);
    const delta = amount - before;
    return answer(`Recorded ${subject}${scope} was ${fmt(amount)} in ${label} and ${fmt(before)} in ${earlier.label}${delta ? `, ${fmt(Math.abs(delta))} ${delta > 0 ? 'higher' : 'lower'} in ${label}.` : '. The recorded totals are equal.'}`, evidenceFor('Spending or income comparison records', [...matches, ...previousRows]));
  }
  if (!matches.length) return answer(`I found no posted ${topic === 'income' ? 'income' : 'expenses or refunds'}${scope} for ${label}.`);
  const byCategory = new Map<string, number>();
  for (const entry of matches) byCategory.set(entry.category, (byCategory.get(entry.category) ?? 0) + (entry.type === 'refund' ? -entry.amount : entry.amount));
  const top = [...byCategory].filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const breakdown = topic === 'spending' && !category && !merchant && top.length > 0 ? `\n\nLargest categories in your records\n${top.map(([key, value]) => `- ${titleCase(key)} · ${fmt(value)}`).join('\n')}` : '';
  return answer(`Your recorded ${subject}${scope} for ${label} was ${fmt(amount)}${topic === 'spending' ? ' after refunds' : ''}.${breakdown}`, evidenceFor(topic === 'income' ? 'Recorded income' : 'Recorded spending', matches));
}

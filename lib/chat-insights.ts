import { CATEGORIES, isSupportedCurrency, money, normalizeDescription, outstandingBills, summary, transactionFingerprint, validDate, type FinanceState, type Finding, type Transaction } from './finance';
import { shiftMonth } from './money-plan';
import { parsePlanAmount } from './plan-intake';

const scenarios = ['affordability', 'saving-plan', 'emergency-fund', 'debt-payoff', 'cut-spending'] as const;
type Scenario = typeof scenarios[number];
type Topic = 'spending' | 'income' | 'balance' | 'budget' | 'bills' | 'goals' | 'surplus' | 'transactions' | 'review' | 'duplicates' | Scenario;
type ScenarioIssue = 'amount' | 'currency' | 'multiple' | 'rate';
type ScenarioInputs = { amount?: number; contribution?: number; saved?: number; buffer?: number; months?: number; deadline?: string; percent?: number; recurring?: boolean; cashForecast?: boolean; issue?: ScenarioIssue };
type AmountField = 'amount' | 'contribution' | 'saved' | 'buffer';
type Period = { start: string; end: string; month: string; label: string; calendar: boolean };
type Query = { topic: Topic; period: Period; category?: string; categories?: string[]; merchant?: string; bill?: string; goal?: string; afterBills: boolean; waitingForPayday?: boolean; inputs?: ScenarioInputs };
export type LedgerAnswer = { answer: string; evidence?: Finding; contextQuestion: string; scenario?: true };

const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const namedMonth = new RegExp(`\\b(${monthNames.map(name => `${name}|${name.slice(0, 3)}`).join('|')})(?:[ ,.]+(\\d{4}))?\\b`, 'i');
const followUp = /^(?:and\b|instead\b|what about\b|how about\b|(?:this|last|next) (?:month|week)\b|(?:today|yesterday)\b)/i;
const spending = /\b(?:spend(?:ing)?|spent|expenses?|purchases?|where (?:did|has) (?:my )?money go)\b/i;
const durationPattern = '(\\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\\s*(months?|years?)';
const categoryAliases: Record<string, RegExp> = {
  food: /\b(?:food|grocer(?:y|ies)|dining|eating out)\b/i,
  transport: /\b(?:transport(?:ation)?|commuting|transit|fuel)\b/i,
  housing: /\b(?:housing|rent|utilities|mortgage)\b/i,
  shopping: /\b(?:shopping|clothes|clothing|electronics)\b/i,
  subscriptions: /\b(?:subscriptions?|memberships?)\b/i,
  health: /\b(?:health(?:care)?|medical)\b/i,
  education: /\b(?:education|tuition|school fees|course fees)\b/i,
  entertainment: /\b(?:entertainment|movies?|cinema|concerts?)\b/i,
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
  const through = /\b(by|until|through|before)\s+(\d{4}-\d{2}-\d{2})\b/i.exec(message);
  if (through && validDate(through[2]) && through[2] >= today) {
    const end = through[1].toLowerCase() === 'before' ? shiftDate(through[2], -1) : through[2];
    if (end >= today) return datePeriod(today, end);
  }
  if (validDate(dates[0])) return datePeriod(dates[0]);
  const iso = /\b(\d{4}-\d{2})(?!-\d)\b/.exec(message)?.[1];
  if (iso && validDate(`${iso}-01`)) return monthPeriod(iso);
  if (/\b(?:past|last) (?:seven|7) days\b/i.test(message)) return datePeriod(shiftDate(today, -6), today);
  const futureDays = Number(/\bnext\s+(\d{1,3})\s+days?\b/i.exec(message)?.[1]);
  if (futureDays > 0 && futureDays <= 366) return datePeriod(today, shiftDate(today, futureDays - 1));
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
  if (named && (named[2] || !/^may$/i.test(named[1]) || /\b(?:in|during|about|for|by|until)\s+may\b/i.test(message))) {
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

function categoriesIn(message: string) {
  return CATEGORIES.filter(category => categoryAliases[category]?.test(message) || new RegExp(`\\b${category}\\b`, 'i').test(message));
}

function categoryIn(message: string) {
  return categoriesIn(message)[0];
}

function scenarioIn(message: string, goal?: string): Scenario | undefined {
  if (/\b(?:emergency (?:fund|savings|reserve)|rainy.day fund)\b/i.test(message)) return 'emergency-fund';
  if (/\b(?:pay\s+off|payoff|repay(?:ment)?|debt.free)\b/i.test(message) ||
    (/\b(?:debt|loan|credit card)\b/i.test(message) && /\b(?:pay(?:ing)? back|how (?:long|soon)|how many (?:payments|months)|interest rate|apr)\b/i.test(message))) return 'debt-payoff';
  if (/\b(?:how (?:much|long|soon) (?:.*\b)?sav(?:e|ing)|sav(?:e|ing) .*?\b(?:by|in|every month|a month|per month)|(?:reach|hit)(?: my| the)? (?:savings )?(?:goal|target))\b/i.test(message) ||
    (goal && /\b(?:how (?:long|much|soon)|per month|each month|monthly)\b/i.test(message))) return 'saving-plan';
  const wantsToReduce = /\b(?:cut(?:ting)?(?: back| down)?|reduc(?:e|ing)|trim|save money on|where (?:could|can|should) i save)\b/i.test(message)
    || /\b(?:what if|can|could|should|want to|try to)\b.*\b(?:spend(?:ing)?(?:[^.!?]{0,24})? less|lower)\b/i.test(message);
  if (wantsToReduce && (spending.test(message) || categoryIn(message) || /\b(?:budget|costs?|bills?|subscriptions?|money)\b/i.test(message))) return 'cut-spending';
  if (/\b(?:afford|can (?:i|we) (?:buy|spend|pay for)|enough (?:money|cash) (?:left )?(?:for|to)|what if (?:i|we) (?:buy|spend|add|pay for)|(?:run out of|short on) (?:money|cash))\b/i.test(message)) return 'affordability';
}

const moneyToken = /(?<![\p{L}\p{N}.,+\-−])([-−]\s*)?(?:(\p{L}{1,3}\p{Sc}|\p{Sc}|[A-Z]{3}|[Rr][Ss]\.?)\s*)?(\d[\d,]*(?:\.\d+)?(?:[ \t]*(?:[Ll]akhs?|[Ll]acs?|[Tt]housand|[Mm]illion|[KkMm])\b)?)(?![\p{L}\p{N},]|[.]\d)/gu;
const contributionCue = /\b(?:could|can|will)\s+(?:put|save|pay|add|contribute)|\b(?:contribution|monthly payment|set aside|put away|put aside|payments? of|contribute|deposit)\b/i;
const monthlyCue = /\b(?:month(?:ly)?|a month|each month|per month|every month)\b/i;

function scenarioInputs(message: string, currency: string, topic: Scenario, previous?: ScenarioInputs): ScenarioInputs {
  const next = { ...previous };
  let issue: ScenarioIssue | undefined;
  let corrected: 'amount' | 'rate' | undefined;
  const seen = new Map<AmountField, number>();
  const assign = (field: AmountField, value: number) => {
    if (seen.has(field) && seen.get(field) !== value) { issue ??= 'multiple'; return; }
    if (!value && field !== 'buffer' && field !== 'saved') { issue ??= 'amount'; return; }
    seen.set(field, value);
    next[field] = value;
    corrected = 'amount';
  };
  const rates = [...message.matchAll(/(?<![\p{L}\p{N}.,+−-])([+−-]?\d[\d,]*(?:\.\d+)?)\s*(?:%|percent\b)/giu)];
  if (topic === 'cut-spending' || (topic === 'debt-payoff' && (/\b(?:apr|interest|annual rate)\b/i.test(message) || /^(?:at\s+)?[+−-]?\d/i.test(message)))) {
    if (rates.length > 1) issue = 'multiple';
    else if (rates.length === 1) {
      const literal = rates[0][1].replace('−', '-');
      if (!/^[+\-]?\d{1,4}(?:\.\d{1,3})?$/.test(literal)) issue = 'rate';
      else { next.percent = Number(literal); corrected = 'rate'; }
    } else if (/(?:%|\bpercent\b)/i.test(message)) issue = 'rate';
  }
  if (topic === 'debt-payoff' && /\b(?:no interest|interest.free)\b/i.test(message)) {
    if (rates.length && next.percent !== 0) issue ??= 'multiple';
    else { next.percent = 0; corrected = 'rate'; }
  }
  const duration = new RegExp('\\b' + durationPattern + '\\b', 'i').exec(message);
  if (duration) {
    const number = Number(duration[1]) || ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'].indexOf(duration[1].toLowerCase());
    if (number > 0 && number <= 100) next.months = number * (/^year/i.test(duration[2]) ? 12 : 1);
  }
  const withoutDates = message.replace(/\b\d{4}-\d{2}(?:-\d{2})?\b|\b\d{1,2}\/\d{1,2}\/\d{4}\b/g, '')
    .replace(/\b(?:in|by|until|before)\s+(?:[a-z]+\s+)?(?:19|20|21)\d{2}\b/gi, '');
  if (/\b(?:nan|infinity)\b|\d(?:[\d.,]*\d)?e[+−-]?\d|\d\s*\/\s*\d|\p{Sc}\s*[-−+]\s*\d|[∞]/iu.test(withoutDates)) issue ??= 'amount';
  const unlabelled: number[] = [];
  for (const match of withoutDates.matchAll(moneyToken)) {
    const [literal, negative, marker, quantity] = match;
    const before = withoutDates.slice(0, match.index).split(/(?:\s+and\s+|,\s*|[.!?;])/i).at(-1) ?? '';
    const after = withoutDates.slice(match.index + literal.length);
    if (/^\s*(?:%|percent\b|(?:-|\/)\s*\d|days?\b|weeks?\b|months?\b|years?\b|people\b|nights?\b|travel(?:l)?ers?\b)/i.test(after)) continue;
    if (negative) { issue ??= 'amount'; continue; }
    const writtenCurrency = /^\s*(rupees?|(?:us )?dollars?|euros?|pounds?|yen|[A-Za-z]{3})\b/i.exec(after)?.[1].toLowerCase();
    const spoken = writtenCurrency?.startsWith('rupee') ? 'INR' : writtenCurrency?.endsWith('dollars') || writtenCurrency?.endsWith('dollar') ? 'USD'
      : writtenCurrency?.startsWith('euro') ? 'EUR' : writtenCurrency?.startsWith('pound') ? 'GBP' : writtenCurrency === 'yen' ? 'JPY'
        : isSupportedCurrency(writtenCurrency?.toUpperCase()) ? writtenCurrency!.toUpperCase() : '';
    const previousWord = /\b([A-Za-z]{3})\s*$/.exec(before)?.[1].toUpperCase();
    const prefix = marker ?? (isSupportedCurrency(previousWord) ? previousWord : '');
    const amount = parsePlanAmount((prefix || spoken) + ' ' + quantity, currency, true);
    if ((spoken && spoken !== currency) || (prefix && parsePlanAmount(prefix + ' 1', currency, true) === undefined)) {
      issue ??= 'currency';
      continue;
    }
    if (amount === undefined) { issue ??= 'amount'; continue; }
    if (/\b(?:keep|leave|retain|buffer|reserve)\b/i.test(before) && topic === 'affordability') assign('buffer', amount);
    else if (/\b(?:already|have)\s+(?:\w+\s+){0,2}saved\b|\bsaved so far\b/i.test(before) || /^\s*(?:already )?saved\b/i.test(after)) assign('saved', amount);
    else if (topic === 'emergency-fund' && (/\b(?:essentials|essential expenses|costs)\b/i.test(before) || /^\s*(?:(?:a|each|per) month |monthly )?(?:on|in|for) essentials\b/i.test(after))) assign('amount', amount);
    else if (topic === 'emergency-fund' && contributionCue.test(before)) assign('contribution', amount);
    else if (contributionCue.test(before) || /^\s*(?:(?:a|per|each|every) month|monthly)\b/i.test(after)) {
      if (topic === 'affordability') { assign('amount', amount); next.recurring = true; }
      else assign(topic === 'emergency-fund' ? 'amount' : 'contribution', amount);
    } else if (/\b(?:cost|costs|price|target|balance|owe|owing)\b/i.test(before) && /\b(?:debt|loan|credit card|balance|owe|costs?|price|target)\b/i.test(withoutDates)) assign('amount', amount);
    else unlabelled.push(amount);
  }
  if (unlabelled.length === 1) {
    const amount = unlabelled[0];
    if (topic === 'debt-payoff' && next.amount !== undefined && next.contribution === undefined) assign('contribution', amount);
    else if (topic !== 'cut-spending') assign('amount', amount);
  } else if (unlabelled.length > 1 && topic !== 'cut-spending') issue ??= 'multiple';
  if (topic === 'affordability' && monthlyCue.test(message) && /\b(?:subscription|rent|payment|monthly)\b/i.test(message)) next.recurring = true;
  if (topic === 'affordability' && /\b(?:one[- ]time|pay once|single payment)\b/i.test(message) && !monthlyCue.test(message)) next.recurring = false;
  if (topic === 'affordability' && /\b(?:run out of|short on) (?:money|cash)\b/i.test(message)) next.cashForecast = true;
  if (issue) return issue === 'rate' ? { ...next, issue } : { ...previous, issue };
  if (previous?.issue === 'rate' ? corrected === 'rate'
    : previous?.issue === 'multiple' ? corrected === 'rate' || seen.has('amount') || seen.has('contribution')
      : corrected === 'amount') delete next.issue;
  return next;
}

const scenarioReply = /^(?:what if\s+)?(?:(?:my |the )?(?:new )?(?:price|balance|apr|interest|essentials|(?:monthly )?payment|target|deadline)(?: is| would be| will be| of)?\b|(?:i (?:can (?:pay|put|save|spend|set aside)|could (?:pay|put|save|spend|set aside)|have (?:already )?saved|owe|pay|want to keep)|it (?:costs|would cost|is))\b|i have [^.!?]{0,45}\bsaved\b)/i;
const durationReply = new RegExp('^(?:(?:in|for|within|over)\\s+)?' + durationPattern + '[.!?]?$', 'i');
const bareScenarioReply = /^(?:(?:at\s+)?[-−]?\s*(?:[\p{Sc}]|[A-Z]{3}\s+)?\d[\d,]*(?:\.\d+)?(?:\s*(?:k|thousand|lakh|m|million|%|months?|years?))?|(?:no interest|interest.free))[.!?]?$/iu;
const paydayDay = /^(?:on |it['’]s |my payday is )?(?:the )?([1-9]|[12]\d|3[01])(?:st|nd|rd|th)?(?: (?:of )?(this|next) month)?[.!]?$/i;

function topicIn(message: string, goal?: string, bill?: string): Topic | undefined {
  if (/\b(?:biggest|largest|highest|most expensive)\s+(?:single |individual )?(?:expense|purchase|transaction|payment|charge)\b/i.test(message)) return 'spending';
  if (/\b(?:duplicat\w*|charged twice|double charge)\b/i.test(message)) return 'duplicates';
  if (/\b(?:budget\w*|monthly limits?|over the limit|room left to spend|remaining spending limit)\b/i.test(message)) return 'budget';
  if (/\b(?:balance|after (?:my |the )?bills)\b/i.test(message)) return 'balance';
  if (/\b(?:savings? goals?|goals?|target|progress|on track)\b/i.test(message) || goal) return 'goals';
  if (/\b(?:surplus|did i save|have i saved|money left over|cash flow)\b/i.test(message)) return 'surplus';
  if (/^(?:review|summarize|summary|overview)\b/i.test(message) || /\b(?:monthly review|review my month|money overview)\b/i.test(message)) return 'review';
  if (spending.test(message)) return 'spending';
  if (/\b(?:income|earn(?:ed|ings)?|salary|stipend|take home|got paid|wages|freelanc\w*)\b/i.test(message)) return 'income';
  if (/\b(?:bills?|due|recurring|subscriptions?|next payments?)\b/i.test(message) || bill) return 'bills';
  if (/\b(?:transactions?|receipts?|payments?)\b/i.test(message)) return 'transactions';
}

function merchantIn(message: string, topic: Topic, category?: string) {
  if (topic === 'income' && category) return;
  const match = /\b(?:at|from|with|on)\s+(.+?)(?=\s+(?:in|during|this|last|next|today|yesterday|on|over|for)\b|[?!.]|$)/i.exec(message)?.[1];
  if (!match || match.length > 80 || /^(?:the (?:start|end)|my |this |last |next |today$|yesterday$|\d{4}-)/i.test(match)) return;
  const normalized = normalizeDescription(match);
  if (category && categoriesIn(normalized).includes(category)) return;
  if (namedMonth.test(normalized) || /^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|a|what|which)\b/i.test(normalized)) return;
  return normalized;
}

function readQuery(message: string, state: FinanceState, today: string, previousQuestion?: string): Query | undefined {
  const marker = /^([a-z-]+)\u241f/.exec(previousQuestion ?? '');
  const previousScenario = scenarios.find(item => item === marker?.[1]);
  const requestedPeriod = periodIn(message, today);
  const shortPeriod = Boolean(requestedPeriod && message.trim().split(/\s+/).length < 4);
  const scenarioDetail = scenarioReply.test(message) || bareScenarioReply.test(message.trim()) || durationReply.test(message.trim());
  const paydayReply = marker?.[1] === 'bills' && (paydayDay.test(message) || /^tomorrow[.!]?$/i.test(message));
  const usePrevious = previousQuestion && (followUp.test(message) || shortPeriod || paydayReply ||
    Boolean(previousScenario && scenarioDetail));
  let previous: Query | undefined;
  if (usePrevious && marker) {
    try {
      const saved = JSON.parse(previousQuestion.slice(marker[0].length)) as Query | null;
      if (saved?.topic === marker[1] && validDate(saved.period?.start) && validDate(saved.period?.end)) previous = saved;
    } catch { /* Ignore stale context. */ }
  } else if (usePrevious) previous = readQuery(previousQuestion, state, today);
  if (paydayReply && !previous?.waitingForPayday) return;
  const goal = entityIn(state.goals.map(item => item.name), message);
  const bill = entityIn(state.bills.map(item => item.name), message);
  const categories = categoriesIn(message);
  const category = categories[0];
  const scenario = scenarioIn(message, goal);
  const continueScenario = previousScenario && previous && (scenarioDetail || shortPeriod ||
    (followUp.test(message) && (Boolean(requestedPeriod) || /(?:\d|no interest)/i.test(message))));
  const explicit = scenario ?? (continueScenario ? previousScenario : topicIn(message, goal, bill));
  const topic = (!scenario && followUp.test(message) && previous && (category || bill) && !spending.test(message) && !/\b(?:budget|due|bills?|goals?)\b/i.test(message) ? previous.topic : explicit)
    ?? previous?.topic;
  if (!topic) return;
  const inherit = previous?.topic === topic;
  const localScenario = scenarios.find(item => item === topic);
  const inputs = localScenario ? scenarioInputs(message, state.currency, localScenario, inherit ? previous?.inputs : undefined) : undefined;
  if (inputs && topic === 'saving-plan' && requestedPeriod && /\b(?:by|until|deadline|target month)\b/i.test(message)) {
    const requestedMonth = requestedPeriod.end.slice(0, 7);
    inputs.deadline = namedMonth.test(message) && !/\d{4}/.test(message) && requestedMonth < today.slice(0, 7) ? shiftMonth(requestedMonth, 12) : requestedMonth;
    delete inputs.months;
  }
  const awaitingPayday = topic === 'bills' && (/\b(?:before|until|through) (?:my |next )?payday\b/i.test(message) || Boolean(previous?.waitingForPayday && inherit));
  let payday = awaitingPayday ? /\b\d{4}-\d{2}-\d{2}\b/.exec(message)?.[0] : undefined;
  if (awaitingPayday && !payday) {
    const day = paydayDay.exec(message.trim());
    if (day) {
      const next = day[2]?.toLowerCase() === 'next' || (!day[2] && Number(day[1]) <= Number(today.slice(8)));
      payday = shiftMonth(today.slice(0, 7), Number(next)) + '-' + day[1].padStart(2, '0');
    } else if (/\btomorrow\b/i.test(message)) payday = shiftDate(today, 1);
  }
  const paydayRange = validDate(payday) && payday > today ? datePeriod(today, shiftDate(payday, -1)) : undefined;
  return { topic, period: paydayRange ?? requestedPeriod ?? (inherit ? previous?.period : undefined) ?? monthPeriod(today.slice(0, 7)),
    category: category ?? (inherit ? previous?.category : undefined),
    categories: categories.length > 1 ? categories : !category && inherit ? previous?.categories : undefined,
    merchant: localScenario ? undefined : merchantIn(message, topic, category) ?? (inherit && !category ? previous?.merchant : undefined),
    bill: bill ?? (inherit ? previous?.bill : undefined),
    goal: goal ?? (inherit ? previous?.goal : undefined),
    afterBills: /\bafter (?:my |the )?bills\b/i.test(message) || Boolean(inherit && previous?.afterBills),
    waitingForPayday: awaitingPayday && !paydayRange,
    inputs,
  };
}

const titleCase = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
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

function divideUp(value: number, periods: number) {
  return Math.ceil(value / periods);
}

function sinceLastRecordedMonth(today: string, posted: Transaction[], requireIncome = false) {
  const months = [...new Set(posted.filter(row => row.date.slice(0, 7) < today.slice(0, 7) && row.type === 'expense')
    .map(row => row.date.slice(0, 7)))].sort().reverse();
  const month = months.find(item => !requireIncome || posted.some(row => row.date.startsWith(item) && row.type === 'income'));
  return month ? { period: monthPeriod(month), rows: posted.filter(row => row.date.startsWith(month)) } : undefined;
}

function answerScenario(query: Query, state: FinanceState, today: string, posted: Transaction[], rows: Transaction[], contextQuestion: string): LedgerAnswer {
  const { topic, period, category, goal } = query;
  const { amount, buffer, contribution, deadline, months, percent, recurring, saved, cashForecast, issue } = query.inputs ?? {};
  const fmt = (value: number) => money(value, state.currency);
  const answer = (text: string, evidence?: Finding): LedgerAnswer => ({ answer: text, contextQuestion, scenario: true, ...(evidence ? { evidence } : {}) });
  if (issue === 'currency') return answer('Use ' + state.currency + ' for the amount in this scenario. What is the total in that currency?');
  if (issue === 'multiple') return answer('I found conflicting values. Which single amount or rate should I use for that part of the scenario?');
  if (issue === 'amount') return answer('I couldn’t use that amount. Give me a positive total in ' + state.currency + ', such as 2,500. Zero is fine for existing savings or a cash buffer.');
  if (issue === 'rate') return answer('Enter a single rate as a percentage, such as 12%.');
  if (topic === 'affordability') {
    if (amount === undefined && !cashForecast) return answer('How much would this cost in your workspace currency? Tell me whether it’s a one-time payment or a monthly expense, and how much cash you want to keep as a buffer if you have a minimum.');
    const cost = amount ?? 0;
    if (recurring) {
      const baseline = sinceLastRecordedMonth(today, posted, true);
      if (!baseline) return answer('I need a completed month with both income and spending to compare a recurring cost against your ledger. You can record that activity to see how the payment would fit alongside your existing expenses.');
      const recordedIncome = net(baseline.rows.filter(row => row.type === 'income'));
      const recordedSpending = net(baseline.rows.filter(isSpending));
      const unmatched = summary({ ...state, transactions: baseline.rows }, baseline.period.month).upcomingTotal;
      const remaining = recordedIncome - recordedSpending - unmatched - cost;
      return answer(
        'Using ' + baseline.period.label + ' as a reference, recorded income was ' + fmt(recordedIncome) +
        ', net spending was ' + fmt(recordedSpending) + ', and confirmed bills still unmatched in Finch were ' + fmt(unmatched) +
        '. Adding ' + fmt(cost) + ' a month would ' + (remaining >= 0 ? 'leave ' + fmt(remaining) : 'show a shortfall of ' + fmt(-remaining)) +
        ' on that basis. Check any income or costs you haven’t recorded before relying on this estimate.',
        evidenceFor('Income and spending behind the recurring estimate', baseline.rows.filter(row => row.type !== 'transfer')));
    }
    const activity = posted.filter(row => row.type !== 'transfer');
    if (!activity.length && !state.openingBalance) return answer('I don’t have a recorded balance to test this against yet. Add your starting balance or record income and spending so I can account for cash and upcoming bills.');
    const month = today.slice(0, 7);
    const { balance } = summary({ ...state, transactions: posted }, month);
    const forecastEnd = cashForecast && period.end > today ? period.end : monthPeriod(month).end;
    const monthsToCheck = [month];
    while (monthsToCheck.at(-1)! < forecastEnd.slice(0, 7) && monthsToCheck.length < 12) monthsToCheck.push(shiftMonth(monthsToCheck.at(-1)!, 1));
    if (monthsToCheck.at(-1)! < forecastEnd.slice(0, 7)) return answer('Choose a date within the next 12 months for a cash scenario.');
    const due = monthsToCheck.flatMap(item => outstandingBills({ ...state, transactions: posted }, item)).filter(item => item.dueDate <= forecastEnd);
    const bills = due.reduce((total, item) => total + item.remaining, 0);
    const remaining = balance - bills - cost;
    const headline = cost ? 'With a recorded balance of ' + fmt(balance) + ', after allowing ' + fmt(bills) + ' for unmatched confirmed bills through ' + dateText(forecastEnd) + ' and ' + fmt(cost) + ' for this purchase, you would'
      : 'Starting from the recorded balance of ' + fmt(balance) + ' and allowing ' + fmt(bills) + ' for unmatched confirmed bills through ' + dateText(forecastEnd) + ', you would';
    const limit = category ? state.budgets.find(item => item.category === category) : undefined;
    const categoryRows = limit ? posted.filter(row => row.date.startsWith(month) && row.category === category && isSpending(row)) : [];
    const categoryRoom = limit ? limit.limit - net(categoryRows) - cost : undefined;
    const cap = categoryRoom === undefined ? '' : ' Your ' + titleCase(category!) + ' limit would be ' +
      (categoryRoom < 0 ? fmt(-categoryRoom) + ' over.' : 'left with ' + fmt(categoryRoom) + ' of room.');
    const reserve = buffer === undefined ? '' : ' That is ' + (remaining >= buffer ? 'at least' : 'below') + ' the ' + fmt(buffer) + ' buffer you want to keep.';
    return answer(headline + (remaining < 0 ? ' have a shortfall of ' + fmt(-remaining) + '.' : ' have ' + fmt(remaining) + ' left.') + cap + reserve +
      ' The estimate covers recorded activity and confirmed bills. Check other planned or unrecorded expenses before committing.',
    evidenceFor('Recorded balance and spending', activity));
  }
  if (topic === 'saving-plan') {
    const matchingGoals = goal ? state.goals.filter(item => item.name === goal) : [];
    const existing = matchingGoals.length === 1 ? matchingGoals[0] : undefined;
    const target = amount ?? existing?.target;
    if (!target) return answer('What total are you saving toward? Tell me the target and either the deadline or what you could set aside each month.');
    const current = saved ?? existing?.saved ?? 0;
    const gap = Math.max(0, target - current);
    if (!gap) return answer('Your starting savings of ' + fmt(current) + ' already meet the ' + fmt(target) + ' target.');
    const targetMonth = deadline ?? existing?.targetMonth;
    const thisMonth = today.slice(0, 7);
    const calculatedMonths = targetMonth && targetMonth >= thisMonth ? (Number(targetMonth.slice(0, 4)) - Number(thisMonth.slice(0, 4))) * 12 +
      Number(targetMonth.slice(5)) - Number(thisMonth.slice(5)) + 1 : undefined;
    const periods = months ?? calculatedMonths;
    const progress = fmt(gap) + ' remains toward the ' + fmt(target) + ' target, using ' + fmt(current) + ' in starting savings.';
    if (!periods && !contribution) return answer(progress + (targetMonth && targetMonth < thisMonth ? ' That target month has passed. Give me a new date or how much you can put aside each month.' : ' When do you want to reach it, or how much can you set aside each month?'));
    const by = periods ? ' To reach it over ' + periods + (periods === 1 ? ' monthly contribution' : ' monthly contributions') +
      (!months && targetMonth ? ' through ' + monthPeriod(targetMonth).label : '') + ', set aside about ' + fmt(divideUp(gap, periods)) + ' each month.' : '';
    const time = contribution ? divideUp(gap, contribution) : 0;
    const pace = contribution ? ' At ' + fmt(contribution) + ' a month, you’d reach the target in ' + time + (time === 1 ? ' contribution.' : ' contributions.') : '';
    return answer(progress + by + pace);
  }
  if (topic === 'emergency-fund') {
    const essentials = new Set(['housing', 'food', 'transport', 'health']);
    const baseline = amount === undefined ? sinceLastRecordedMonth(today, posted) : undefined;
    const eligible = baseline?.rows.filter(row => isSpending(row) && essentials.has(row.category)) ?? [];
    const essentialCost = amount ?? Math.max(0, net(eligible));
    if (!essentialCost) return answer('What do you spend in a typical month on essentials such as housing, food, transport and healthcare? I can compare reserve sizes and show how long they’d take to build.');
    const horizons = months ? [months] : [1, 3, 6];
    const source = amount !== undefined ? 'Using your estimate of ' + fmt(essentialCost) + ' in monthly essentials'
      : 'Using the ' + fmt(essentialCost) + ' recorded in housing, food, transport and healthcare during ' + baseline?.period.label;
    const estimates = horizons.map(horizon => {
      const goalAmount = essentialCost * horizon;
      const gap = Math.max(0, goalAmount - (saved ?? 0));
      return '- ' + horizon + (horizon === 1 ? ' month' : ' months') + ' of expenses · ' + fmt(goalAmount) + (saved !== undefined ? ' target, ' + fmt(gap) + ' still to save' : '') +
        (contribution && gap ? ' · ' + divideUp(gap, contribution) + ' monthly contributions at ' + fmt(contribution) : '');
    });
    return answer(source + ', here are reserve scenarios.\n\n' + estimates.join('\n') +
      (baseline ? '\n\nCheck whether that month included all your essentials.' : ''), evidenceFor('Recorded essential expenses', eligible));
  }
  if (topic === 'debt-payoff') {
    if (!amount || !contribution) return answer('To estimate payoff, share the current balance, interest rate as an APR, and what you can pay each month. Finch can work with a single balance at a time.');
    if (percent !== undefined && (percent < 0 || percent > 1000)) return answer('Check the APR and enter an annual rate between 0% and 1,000%. The calculator uses that rate with the balance and monthly payment you provided.');
    if (percent === undefined) return answer('Ignoring interest and fees, ' + fmt(amount) + ' at ' + fmt(contribution) +
      ' a month takes at least ' + divideUp(amount, contribution) + ' payments. What is the annual interest rate (APR)?');
    if (!percent) {
      const payments = divideUp(amount, contribution);
      return answer('At 0% APR and ' + fmt(contribution) + ' per month, ' + fmt(amount) + ' takes ' + payments + (payments === 1 ? ' payment.' : ' payments.') + ' This assumes no new charges or fees.');
    }
    let balance = amount;
    let totalInterest = 0;
    let paidMonths = 0;
    for (; paidMonths < 1200 && balance > 0; paidMonths++) {
      const interest = Math.round(balance * percent / 1200);
      if (interest >= contribution) return answer('The first estimated month of interest is ' + fmt(interest) + '. A ' + fmt(contribution) + ' payment would not reduce that balance under these assumptions. Compare a larger payment using the same APR.');
      totalInterest += interest;
      balance = Math.max(0, balance + interest - contribution);
    }
    if (balance) return answer('This payoff is longer than the calculator’s 100-year horizon. Try a higher monthly payment or check the rate and balance.');
    return answer('For ' + fmt(amount) + ' at ' + percent + '% APR and ' + fmt(contribution) + ' a month, the estimate is ' + paidMonths +
      (paidMonths === 1 ? ' monthly payment' : ' monthly payments') + ' and ' + fmt(totalInterest) +
      ' in interest. The estimate uses monthly interest, a fixed APR and no fees or new charges. Lender terms and payment dates can change the result.');
  }
  const candidates = rows.filter(isSpending).filter(row => !category || row.category === category);
  const recorded = net(candidates);
  if (!candidates.length || recorded <= 0) return answer('I don’t have positive net spending' + (category ? ' in ' + titleCase(category) : '') + ' for ' + period.label +
    ' to use as a baseline. Tell me one recurring cost you’re considering or add the expenses you want to review.');
  if (percent !== undefined) {
    if (percent < 0 || percent > 100) return answer('Choose a reduction from 0% to 100% to compare it with your recorded spending.');
    const cut = Math.round(recorded * percent / 100);
    const subject = category ? titleCase(category) + ' spending' : 'this spending';
    return answer('Recorded ' + subject + ' was ' + fmt(recorded) + ' in ' + period.label + '. A ' + percent + '% reduction against that baseline would save ' +
      fmt(cut) + ' and bring it to ' + fmt(recorded - cut) + '. That is a comparison with recorded spending, so use a completed month for a monthly estimate.',
    evidenceFor('Spending behind the reduction scenario', candidates));
  }
  const protectedCategories = new Set(state.planProfile?.protectedCategories);
  const flexible = new Set(['shopping', 'entertainment', 'subscriptions']);
  const suggested = category ? candidates : candidates.filter(row => flexible.has(row.category) && !protectedCategories.has(row.category));
  const categories = new Map<string, number>();
  for (const row of suggested) categories.set(row.category, (categories.get(row.category) ?? 0) + (row.type === 'refund' ? -row.amount : row.amount));
  const ranked = [...categories].filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1]).slice(0, 3);
  if (!ranked.length) return answer('I found ' + fmt(recorded) + ' in recorded net spending during ' + period.label +
    ', with no recorded spending in the flexible categories outside your protected categories. Which expense feels adjustable to you?', evidenceFor('Recorded expenses', candidates));
  const names = ranked.map(([name, value]) => titleCase(name) + ' ' + fmt(value)).join(', ');
  return answer('Start with the recorded categories you can review in ' + period.label + '. ' + names +
    '. Check for purchases or renewals you can postpone, and tell me a category and reduction percentage to see what that would free up.',
  evidenceFor('Spending to review', suggested));
}

/** Answer ledger questions with observed records and application arithmetic. */
export function answerLedgerQuestion(message: string, state: FinanceState, today: string, previousQuestion?: string): LedgerAnswer | null {
  if (!message.trim() || !validDate(today)) return null;
  if (/^(?:please\s+)?(?:add|log|record|create|set|update|edit|delete|remove|mark|track)\b/i.test(message.trim())) return null;
  const comparison = /\b(?:compare|compared|difference|changed|change|vs\.?|versus|(?:higher|lower|more|less)\b.*\bthan)\b/i.test(message);
  let [currentText, compareText] = comparison ? message.split(/\b(?:vs\.?|versus|compared (?:to|with)|than)\b/i, 2) : [message];
  if (comparison && !compareText) {
    // Only split "and"/"with" between periods, never inside a category list or merchant.
    for (const part of message.matchAll(/\s+(?:and|with|to)\s+/gi)) {
      const left = message.slice(0, part.index);
      const right = message.slice(part.index + part[0].length);
      if (!periodIn(left, today) || !periodIn(right, today)) continue;
      currentText = left;
      compareText = right;
      break;
    }
  }
  if (compareText) {
    const a = namedMonth.exec(currentText), b = namedMonth.exec(compareText);
    if (a && b?.[2] && !a[2]) currentText = currentText.replace(namedMonth, a[1] + ' ' + b[2]);
    if (b && a?.[2] && !b[2]) compareText = compareText.replace(namedMonth, b[1] + ' ' + a[2]);
  }
  const query = readQuery(currentText.trim(), state, today, previousQuestion);
  if (!query) return null;
  const { topic, period, category, merchant, bill, goal, afterBills } = query;
  const fmt = (amount: number) => money(amount, state.currency);
  const posted = state.transactions.filter(entry => entry.date <= today);
  const rowsIn = (range: Period) => posted.filter(entry => entry.date >= range.start && entry.date <= range.end);
  const rows = rowsIn(period);
  const categories = query.categories ?? (category ? [category] : []);
  const filtered = (entries: Transaction[]) => entries.filter(entry => (!categories.length || categories.includes(entry.category)) && (!merchant || ` ${normalizeDescription(entry.description)} `.includes(` ${merchant} `)));
  const label = period.end > today && period.start <= today ? `${period.label} through ${dateText(today)}` : period.label;
  const contextQuestion = `${topic}\u241f${JSON.stringify(query)}`;
  const answer = (text: string, evidence?: Finding): LedgerAnswer => ({ answer: text, contextQuestion, ...(evidence ? { evidence } : {}) });

  const dates = message.match(/\b\d{4}-\d{1,2}(?:-\d{1,2})?\b/g) ?? [];
  if (dates.some(date => !validDate(date.length === 7 ? date + '-01' : date))) {
    return answer('That date isn’t valid. Please use a real date in YYYY-MM-DD format, or a month in YYYY-MM format.');
  }
  if (!comparison && dates.length === 2 && dates[0] > dates[1]) {
    return answer('The start date is after the end date. Which date range did you mean?');
  }
  if (query.inputs) return answerScenario(query, state, today, posted, rows, contextQuestion);

  if (topic === 'goals') {
    const goals = state.goals.filter(item => !goal || item.name === goal);
    if (!goals.length) return answer('There are no savings goals in this workspace yet. Tell me what you’re saving for and how much you want to put aside.');
    const lines = goals.slice(0, 5).map(item => `- ${item.name} has ${fmt(item.saved)} saved toward ${fmt(item.target)}. ${item.saved >= item.target ? 'You’ve reached the recorded target.' : `${fmt(item.target - item.saved)} remaining.`}`);
    if (goals.length > lines.length) lines.push(`- ${goals.length - lines.length} more goals are listed in Savings goals.`);
    return answer(`Here’s the current recorded progress on ${goal ? 'that goal' : 'your savings goals'}.\n\n${lines.join('\n')}`);
  }

  if (topic === 'bills') {
    if (query.waitingForPayday) {
      return answer('When is your next payday? Give me a future date in YYYY-MM-DD format or say “the 15th” and I’ll list the confirmed bills scheduled before it.');
    }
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
    const budgetRows = rowsIn(budgetPeriod).filter(isSpending).filter(entry => !categories.length || categories.includes(entry.category));
    const plans = state.budgets.filter(item => !categories.length || categories.includes(item.category));
    const subject = category ? categories.map(titleCase).join(' + ') + ' budget' : 'Combined monthly budget';
    if (categories.length > 1 && plans.length !== categories.length) {
      const missing = categories.filter(name => !plans.some(plan => plan.category === name));
      return answer('I need a monthly limit for ' + missing.map(titleCase).join(' and ') + ' before I can compare these budgets together.');
    }
    const spent = net(budgetRows);
    const limit = plans.reduce((total, item) => total + item.limit, 0);
    const headline = !plans.length ? `There’s no recorded ${category ? `${category} limit` : 'monthly budget'} for me to compare against.`
      : `${subject} for ${budgetPeriod.label} is ${fmt(limit)}. You’ve recorded ${fmt(spent)} in net spending${spent > limit ? `, ${fmt(spent - limit)} over the limit.` : `, leaving ${fmt(limit - spent)} against the limit.`}`;
    const wantsSteps = /\b(?:how (?:can|do|should|could) i|what can i do|stay (?:under|within)|avoid overspending)\b/i.test(message);
    const remainingDays = Math.round((Date.parse(budgetPeriod.end) - Date.parse(today)) / 86400000);
    const over = plans.map(plan => ({ name: plan.category, limit: plan.limit, excess: net(budgetRows.filter(row => row.category === plan.category)) - plan.limit }))
      .filter(item => item.excess > 0).sort((a, b) => b.excess - a.excess)[0];
    const nextPeriod = monthPeriod(shiftMonth(budgetPeriod.month, 1));
    const pacing = wantsSteps && over
      ? (categories.length === 1 ? '' : ' Start with ' + titleCase(over.name) + '. It’s ' + fmt(over.excess) + ' over its monthly limit.')
        + ' Check the linked purchases for duplicate charges. For ' + nextPeriod.label + ', the same limit works out to ' + fmt(Math.floor(over.limit / Number(nextPeriod.end.slice(8)))) + ' a day on average for ' + titleCase(over.name) + '.'
      : plans.length && wantsSteps && budgetPeriod.month === today.slice(0, 7) && remainingDays > 0
      ? spent < limit ? ' Across the ' + remainingDays + ' days after today, that’s about ' + fmt(Math.floor((limit - spent) / remainingDays)) + ' a day. Set aside anything you still need to pay before using that room.'
        : ' The recorded limit has no room left. Check what’s already committed and pause or postpone flexible purchases where possible.'
      : '';
    return answer((!plans.length && budgetRows.length ? `${headline} Net spending for ${budgetPeriod.label} is ${fmt(spent)}.` : headline) + pacing, evidenceFor('Budget spending records', budgetRows));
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
  const scope = `${category ? ` in ${categories.map(titleCase).join(' and ')}` : ''}${merchant ? ` matching “${merchant}”` : ''}`;
  if (topic === 'spending' && /\b(?:biggest|largest|highest|most expensive)\s+(?:single |individual )?(?:expense|purchase|transaction|payment|charge)\b/i.test(message)) {
    const biggest = matches.filter(entry => entry.type === 'expense').sort((a, b) => b.amount - a.amount)[0];
    return biggest ? answer('Your largest individual expense' + scope + ' in ' + label + ' was ' + fmt(biggest.amount) + ' for ' + biggest.description + ' on ' + dateText(biggest.date) + ' before refunds.', evidenceFor('Largest expense', [biggest]))
      : answer('I found no posted expenses' + scope + ' for ' + label + '.');
  }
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
  const breakdown = topic === 'spending' && categories.length > 1
    ? '\n\n' + categories.map(name => '- ' + titleCase(name) + ' · ' + fmt(byCategory.get(name) ?? 0)).join('\n')
    : topic === 'spending' && !category && !merchant && top.length > 0 ? `\n\nLargest categories in your records\n${top.map(([key, value]) => `- ${titleCase(key)} · ${fmt(value)}`).join('\n')}` : '';
  return answer(`Your recorded ${subject}${scope} for ${label} was ${fmt(amount)}${topic === 'spending' ? ' after refunds' : ''}.${breakdown}`, evidenceFor(topic === 'income' ? 'Recorded income' : 'Recorded spending', matches));
}

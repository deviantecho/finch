import { CURRENCIES, SPENDING_CATEGORIES, validDate } from './finance';
import { parsePlanAmount } from './plan-intake';
import type { PurposeCostEvidence } from './purpose-feasibility';

type AmountIssue = 'multiple' | 'invalid' | 'allocation' | 'currency' | 'rate' | 'timing' | 'revision';
export type PurposeBudget = {
  purpose: string;
  currency: string;
  total?: number;
  previousTotal?: number;
  timing?: string;
  issue?: AmountIssue;
  fixed?: Readonly<Record<string, number>>;
  evidence?: PurposeCostEvidence;
};

const planningLead = /^(?:(?:please|help (?:me|us)|can you|could you|would you|i want to|i need to|how (?:should|can|do) (?:i|we)|what should (?:i|we)|let['’]s)\s+)*(?:plan(?:ning)?|make|build|create|draft|prepare|organize|set(?: up)?|put together)\s+(?:(?:me|us)\s+)?/i;
const askingForBudget = /^(?:(?:please|help (?:me|us)|can you|could you|how (?:should|can|do) (?:i|we)|what should (?:i|we)|i (?:need|want) to)\s+)*budget\s+for\s+/i;
const askingForPlan = /^(?:i (?:need|want|would like)|i(?:['’]m| am) planning|what would)\s+/i;
const knownPurpose = /\b(?:travel(?:l?ing)?|trip|holiday|vacation|weekend away|honeymoon|road trip|flight|wedding|birthday|celebration|party|reunion|conference|festival|event|move|moving|relocation|renovation|remodel|project|semester|graduation|computer|laptop|phone|appliance|furniture)\b/i;
const regularCategory = /^(?:groceries|grocery|dining|rent|utilities|fuel|commut(?:e|ing)|subscriptions?|medical|food expenses|living expenses|everyday expenses|expenses|spending|everything|me|myself|my money|our money|my finances|our finances|bills|cash flow|monthly plan)$/i;
const regularPeriod = /\b(?:(?:weekly|monthly|annual|yearly|recurring)(?:\s+[\p{L}-]+){0,4}\s+(?:budget|cap|limit)|(?:budget|cap|limit)\b[^.!?]*\b(?:weekly|monthly|annually|(?:every|per|each) month))\b/iu;
const elsewhere = /^(?:(?:an?|the|my|our)\s+)?(?:(?:savings?\s+)?goal\b|(?:recurring\s+)?(?:bill|transaction|expense|refund|transfer|payment)\b|how (?:to|i|we)\b|pay(?:ing)? off\b)/i;

const months = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const dateWords = '(?:(?:this|next)\\s+(?:week(?:end)?|month|year|spring|summer|autumn|fall|winter)|today|tomorrow)';
const isoDate = '\\d{4}-\\d{1,2}(?:-\\d{1,2})?';
const slashDate = '\\d{1,2}[/]\\d{1,2}(?:[/]\\d{2,4})?';
const namedDate = months + '(?:\\.?\\s+(?:\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?|\\d{4}))?';
const duration = '(?:\\d+[ -]+|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[ -]+)(?:days?|weeks?|months?|years?)';
const clearTime = new RegExp('\\b(?:in|on|by|from|around|within)\\s+(' + [namedDate, isoDate, slashDate, dateWords, duration, '(?:19|20|21)\\d{2}'].join('|') + ')\\b', 'i');
const timingWithoutCue = new RegExp('\\b(' + [dateWords, isoDate, months + '\\.?\\s+\\d{4}', duration + '\\s+from now'].join('|') + ')\\b', 'i');
const bareTime = new RegExp('^(?:' + [namedDate, isoDate, slashDate, dateWords, duration].join('|') + ')$', 'i');

function timingIn(message: string) {
  const explicit = clearTime.exec(message);
  if (explicit) return { text: explicit[1].replace(/\s+/g, ' '), fragment: explicit[0] };
  const loose = timingWithoutCue.exec(message);
  if (loose) return { text: loose[1].replace(/\s+/g, ' '), fragment: loose[0] };
  const trimmed = message.trim().replace(/[.!?]$/, '');
  return bareTime.test(trimmed) ? { text: trimmed, fragment: trimmed } : undefined;
}

const moneyToken = /(?<![\p{L}\p{N}.,+\-−–—/])([+\-−–—]\s*)?(?:(\p{L}{1,3}\p{Sc}|\p{Sc}|[A-Z]{3}|[Rr][Ss]\.?)\s*)?(\d[\d,]*(?:\.\d+)?(?:[ \t]*(?:[Ll]akhs?|[Ll]acs?|[Tt]housand|[Mm]illion|[KkMmLl])\b)?)(?![\p{L}\p{N},]|[.]\d)/gu;
const currencyWords: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\s*rupees?\b/i, 'INR'], [/^\s*(?:us )?dollars?\b/i, 'USD'], [/^\s*euros?\b/i, 'EUR'], [/^\s*pounds?\b/i, 'GBP'], [/^\s*yen\b/i, 'JPY'], [/^\s*(?:swiss )?francs?\b/i, 'CHF'],
];

const commonLowercaseCurrency = /^(?:inr|usd|chf|eur|gbp|jpy|cad|aud|nzd|sgd|aed|sar|hkd|kwd|bhd|cny|krw|thb|php|vnd|brl|mxn|zar|idr|lkr|npr)$/;
const plausibleRate = /\d[\d.,]*(?:\s*(?:[klm]|lakhs?|lacs?|million|thousand)\b)?\s*(?:[\p{Sc}]\s*|\b[A-Z]{3}\b\s*)?(?:(?:\/\s*|\b(?:per|each|every|an?|for each)\s+)(?:days?|nights?|weeks?|months?|years?|heads?|people|persons?|adults?|children|kids?|guests?|travell?ers?|tickets?)|p\.?p\.?)\b/iu;
const malformedAmount = /(?:\b\d[\d.,]*\s*e\s*[+\-−]?\s*\d|\b(?:NaN|Infinity)\b(?=\s*(?:[.!?]|$))|∞|(?:^|\s)[\p{Sc}]?\s*\.\d+|(?:^|\s)\(\s*[\p{Sc}\d]|\b\d+\s*[\/⁄]\s*\d+|[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]|\bhalf\s+(?:an?\s+)?(?:lakh|thousand|million)\b|\d+(?:\.\d+)[.,]\d+|[\p{Sc}]\s*[+\-−–—]\s*\d|[+\-−–—]{2,}\s*[\p{Sc}\d])/iu;

function timingIsAmbiguous(message: string) {
  const explicit = [...message.matchAll(new RegExp(clearTime.source, 'gi'))];
  const implicit = [...message.matchAll(new RegExp(timingWithoutCue.source, 'gi'))]
    .filter(loose => !explicit.some(cued => loose.index < cued.index + cued[0].length && cued.index < loose.index + loose[0].length));
  const times = [...explicit, ...implicit].map(match => match[1]);
  const standaloneTime = timingIn(message)?.text;
  if (!times.length && standaloneTime) times.push(standaloneTime);
  const normalized = new Set(times.map(value => value.toLowerCase().replace(/\s+/g, ' ')));
  if (normalized.size > 1) return true;
  const rawDates = [...message.matchAll(/\b\d{4}-\d{1,2}(?:-\d{1,2})?\b/g)];
  if (rawDates.some(([date]) => !validDate(date.length === 7 ? date + '-01' : date))) return true;
  // Numeric slashes look like both fractions and locale-dependent dates. Use a named month or ISO.
  if ([...normalized].some(time => time.includes('/')) || /\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/.test(message)) return true;
  const namedChoices = new RegExp('\\b' + namedDate + '\\s+or\\s+' + namedDate + '\\b', 'i');
  if (namedChoices.test(message)) return true;
  const namedDay = new RegExp('^(' + months + ')\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?$', 'i');
  for (const time of normalized) {
    const parts = namedDay.exec(time);
    if (!parts) continue;
    const month = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(parts[1].slice(0, 3)) + 1;
    const date = (parts[3] ?? '2000') + '-' + String(month).padStart(2, '0') + '-' + parts[2].padStart(2, '0');
    if (!validDate(date)) return true;
  }
  return false;
}

function currencyCode(word: string | undefined) {
  if (!word) return;
  const upper = word.toUpperCase();
  return CURRENCIES.includes(upper) && (word === upper || commonLowercaseCurrency.test(word.toLowerCase())) ? upper : undefined;
}

function amountIn(message: string, currency: string): { timing?: string; total?: number; issue?: AmountIssue } {
  if (timingIsAmbiguous(message)) return { issue: 'timing' };
  const timing = timingIn(message);
  const content = (timing ? message.replace(timing.fragment, ' ') : message)
    .replace(new RegExp(clearTime.source, 'gi'), ' ')
    .replace(new RegExp(timingWithoutCue.source, 'gi'), ' ');
  if (plausibleRate.test(content)) return { issue: 'rate' };
  if (malformedAmount.test(content) || /^\s*\d+\s+\d+\s*$/.test(content)) return { issue: 'invalid' };
  if (/\d[\d,.]*\s*[kKmM]?\s*[-–—]\s*[\p{Sc}\d]/u.test(content)) return { issue: 'multiple' };
  const candidates = [...content.matchAll(moneyToken)].flatMap<{ issue: AmountIssue } | { value: number }>(match => {
    const [literal, sign, writtenCurrency, writtenAmount] = match;
    const tail = content.slice(match.index + literal.length);
    const before = content.slice(0, match.index);
    if (/^\s*(?:%|[-/]\s*\d|(?:[- ]+)?(?:days?|nights?|weeks?|months?|years?|people|persons?|adults?|children|kids?|guests?|travell?ers?)\b|(?:per|each|every|a)\s+(?:day|week|month|year)\b)/i.test(tail)) return [];
    if (/(?:\d[-/]|\b(?:day|night|week|month|year|flight))\s*$/i.test(before)) return [];
    const trailingCurrency = currencyWords.find(([word]) => word.test(tail))?.[1]
      ?? currencyCode(/^\s*([a-z]{3})\b/i.exec(tail)?.[1]);
    const leadingCurrency = writtenCurrency ?? currencyCode(/\b([a-z]{3})\s*$/i.exec(before)?.[1]);
    if ([leadingCurrency, trailingCurrency].some(marker => marker && parsePlanAmount(marker + ' 1', currency) === undefined)) {
      return [{ issue: 'currency' as const }];
    }
    if (!leadingCurrency && !trailingCurrency && /^(?:19|20|21)\d\d$/.test(writtenAmount) && /^\s+(?:wedding|birthday|trip|vacation|graduation|semester)\b/i.test(tail)) return [];
    const quantity = writtenAmount.replace(/[Ll]$/, currency === 'INR' ? ' lakh' : 'L');
    const value = !sign ? parsePlanAmount((leadingCurrency ?? trailingCurrency ?? '') + ' ' + quantity, currency) : undefined;
    return [value === undefined ? { issue: 'invalid' as const } : { value }];
  });
  if (candidates.some(candidate => 'issue' in candidate && candidate.issue === 'currency')) return { issue: 'currency' };
  if (candidates.length > 1) return { issue: 'multiple' };
  const first = candidates[0];
  if (first && 'issue' in first) return { issue: first.issue };
  return { timing: timing?.text, total: first?.value };
}

function cleanPurpose(words: string) {
  const timing = timingIn(words);
  const label = (timing ? words.replace(timing.fragment, ' ') : words)
    .replace(/^(?:(?:an?|the|my|our|upcoming)\s+)+/i, '')
    .replace(/\s+(?:with|of|under|within|on|around|at|up to|without spending more than|capped at)(?=\s+(?:[^\s]*\d|a (?:budget|cap)|a total|a spending limit)).*$/i, '')
    .replace(/\s+(?:look like|coming up|within (?:my |our |the )?budget)\s*[.!?]*$/i, '')
    .replace(/\s+(?:\p{L}{0,3}\p{Sc}|[A-Z]{3}|[Rr][Ss]\.?)\s*\d.*$/u, '')
    .replace(/[.!?,;:]+.*$/, '')
    .replace(/^(?:doing some\s+)?shopping for\s+(?:(?:an?|the|my|our)\s+)?(?:upcoming\s+)?wedding$/i, 'wedding shopping')
    .replace(/\s+/g, ' ')
    .trim();
  if (!label || label.length > 90 || !/\p{L}/u.test(label)) return;
  if (regularCategory.test(label) || SPENDING_CATEGORIES.includes(label.toLowerCase())) return;
  return label;
}

function extractPurpose(message: string) {
  if (regularPeriod.test(message)) return;
  const budgetVerb = askingForBudget.exec(message);
  if (budgetVerb) return cleanPurpose(message.slice(budgetVerb[0].length));
  // A story about an intended trip can end with an explicit request for a financial plan.
  const travelGoal = /^(?:i|we)\s+(?:(?:want|hope|plan|need|would like)\s+to\s+|(?:am|are)\s+planning\s+to\s+)(?:go|travel|fly|take a trip)\s+to\s+([^,;!?.]+?)(?=\s+for\s+(?:(?:a|the|our|this)\s+)?trip\b|[,;!?.]|\s+and\s+(?:can you|could you|help me|help us)\b|$)/i.exec(message);
  if (travelGoal && /\b(?:plan (?:the |our |my )?finances|plan (?:the |our |my |a )?(?:trip )?budget|financial plan|budget for (?:it|this|the trip)|work out (?:the |my |our )?costs)\b/i.test(message)) {
    return cleanPurpose('trip to ' + travelGoal[1]);
  }

  const planner = planningLead.exec(message);
  const request = planner ?? askingForPlan.exec(message);
  if (!request) return;
  const body = message.slice(request[0].length);
  if (elsewhere.test(body)) return;
  const afterBudget = /^(?:(?:an?|the|my|our)\s+)?budget(?:\s+(?:of|under|around|up to)\s+[^!?;\r\n]+?)?\s+for\s+(.+)/i.exec(body)?.[1];
  if (afterBudget) return cleanPurpose(afterBudget);

  const travelBudget = /^(?:(?:an?|the|my|our)\s+)?(?:trip|travel|vacation|holiday)\s+budget\s+for\s+(.+)$/i.exec(body)?.[1];
  if (travelBudget) {
    const destination = cleanPurpose(travelBudget);
    if (destination && /^\p{L}/u.test(destination) && !/\b(?:days?|nights?|weeks?|months?|travell?ers?|adults?|people)\b/i.test(destination)) {
      return cleanPurpose('trip to ' + destination);
    }
  }
  const beforeBudget = /^(.+?)\s+budget\b/i.exec(body)?.[1];
  const label = cleanPurpose(beforeBudget ?? body.replace(/^for\s+/i, ''));
  // Free-form plans without an explicit “budget for” need a recognizable event or purchase.
  const wishesToPlan = Boolean(planner || /planning|buy(?:ing)?\b/i.test(request[0] + body) || beforeBudget);
  return wishesToPlan && label && knownPurpose.test(label) ? label : undefined;
}

export function createPurposeBudget(purpose: string, currency: string, message = ''): PurposeBudget | null {
  const label = cleanPurpose(purpose);
  return label ? advancePurposeBudget({ purpose: label, currency }, message) : null;
}

export function startPurposeBudget(message: string, currency: string): PurposeBudget | null {
  const purpose = extractPurpose(message.trim());
  return purpose ? advancePurposeBudget({ purpose, currency }, message) : null;
}

export function advancePurposeBudget(draft: PurposeBudget, message: string): PurposeBudget {
  const reply = message.trim();
  const reservation = /^(?:please\s+)?(?:reserve|allocate|set aside|earmark)\s+(.+?)\s+(?:for|towards?)\s+(.+?)[.!]?$/i.exec(reply);
  const cost = /^(.{1,60}?)\s+(?:(?:will|would)\s+cost|costs?|(?:is|are) quoted at)\s+(.+?)[.!]?$/i.exec(reply);
  const [subject, quantity] = reservation ? [reservation[2], reservation[1]] : cost ? [cost[1], cost[2]] : [];
  if (subject && quantity) {
    const categories = purposeSplit(draft.purpose).filter(([, , aliases]) => aliases.test(subject));
    if (!reservation && categories.length === 0) return draft;
    const amount = amountIn(quantity, draft.currency);
    if (categories.length !== 1 || amount.total === undefined) return { ...draft, issue: 'allocation' };
    return { ...draft, fixed: { ...draft.fixed, [categories[0][0]]: amount.total }, issue: undefined };
  }
  const replacement = /\bfrom\s+(?=[+\-−\p{Sc}\d]|[A-Za-z]{2,3}\.?\s*\d)(.+?)\s+(?:(?:down|up)\s+)?to\s+(.+)$/iu.exec(reply);
  const input = amountIn(replacement?.[2] ?? reply, draft.currency);
  if (input.issue) return { ...draft, issue: input.issue };
  if (replacement) {
    const prior = amountIn(replacement[1], draft.currency);
    if (prior.issue || prior.total === undefined || input.total === undefined || prior.total !== draft.total) {
      return { ...draft, issue: prior.issue ?? 'revision' };
    }
  }
  if (!replacement && /^(?:(?:what if )?(?:i|we)\s+)?(?:reduce|cut|lower|raise|increase|decrease)\b(?:(?!\bto\b).)+\bby\s+(?=[\p{Sc}\d])/iu.test(reply)) {
    return { ...draft, issue: 'revision' };
  }
  const timing = input.timing ?? draft.timing;
  if (input.total === undefined) {
    return timing ? { ...draft, timing, issue: draft.issue === 'timing' && input.timing ? undefined : draft.issue } : draft;
  }
  const previousTotal = draft.total !== undefined && input.total !== draft.total ? draft.total : draft.previousTotal;
  return { ...draft, ...(timing ? { timing } : {}), total: input.total, ...(previousTotal !== undefined ? { previousTotal } : {}), issue: undefined };
}

export function purposeBudgetPrompt(draft: PurposeBudget) {
  if (draft.issue === 'allocation') {
    const labels = purposeSplit(draft.purpose).map(([label]) => label).join(', ');
    return 'Tell me one amount in ' + draft.currency + ' and which category to reserve it for. The categories are ' + labels + '.';
  }
  if (draft.issue === 'multiple') return 'I see more than one amount. What single total should I use for ' + draft.purpose + '?';
  if (draft.issue === 'currency') return 'I saw a different currency. What positive total should I use in ' + draft.currency + '?';
  if (draft.issue === 'rate') return 'That is a rate. What total spending limit should I use for the whole plan in ' + draft.currency + '?';
  if (draft.issue === 'timing') return 'Which date or timeframe should I use? Try a named month and year or YYYY-MM-DD.';
  if (draft.issue === 'revision') return 'What single new total should I use? Your current cap stays in place until the new amount is clear.';
  if (draft.issue === 'invalid') return 'What positive total should I use for ' + draft.purpose + ' in ' + draft.currency + '?';
  if (draft.total !== undefined && fixedCosts(draft) > draft.total) return 'The reserved amounts exceed your total for ' + draft.purpose + '. Should I use a higher total or a smaller amount for one of those categories?';
  return draft.total === undefined ? 'What total spending limit should I use for ' + draft.purpose + '? Share one amount in ' + draft.currency + '. You can add a date or timeframe.' : '';
}

type CostBucket = readonly [label: string, weight: number, aliases: RegExp];
const bufferAliases = /\b(?:buffer|contingency|emergency)\b/i;
const travelSplit: readonly CostBucket[] = [
  ['Getting there', 35, /\b(?:getting there|flights?|trains?|tickets?|airfare)\b/i],
  ['Stay', 30, /\b(?:stay|hotel|accommodation|lodging)\b/i],
  ['Food and local transport', 15, /\b(?:food|meals?|local transport|taxis?)\b/i],
  ['Activities', 10, /\b(?:activities|tours?|attractions?)\b/i],
  ['Buffer', 10, bufferAliases],
];
const weddingShoppingSplit: readonly CostBucket[] = [
  ['Outfits', 50, /\b(?:outfits?|clothes|clothing|dress(?:es)?|suits?)\b/i],
  ['Shoes and accessories', 15, /\b(?:shoes?|accessories|jewellery|jewelry)\b/i],
  ['Gifts', 20, /\bgifts?\b/i],
  ['Tailoring and alterations', 5, /\b(?:tailoring|alterations?)\b/i],
  ['Buffer', 10, bufferAliases],
];
const celebrationSplit: readonly CostBucket[] = [
  ['Venue and setup', 30, /\b(?:venue|setup|decor(?:ations?)?)\b/i],
  ['Food and drinks', 35, /\b(?:food|drinks?|catering)\b/i],
  ['Activities and extras', 25, /\b(?:activities|extras?|music|photography|gifts?)\b/i],
  ['Buffer', 10, bufferAliases],
];
const movingSplit: readonly CostBucket[] = [
  ['Moving and transport', 40, /\b(?:moving|movers?|transport|truck)\b/i],
  ['Setup and supplies', 35, /\b(?:setup|supplies|boxes|furniture)\b/i],
  ['Other fees', 15, /\b(?:fees?|deposits?)\b/i],
  ['Buffer', 10, bufferAliases],
];
const studySplit: readonly CostBucket[] = [
  ['Fees', 50, /\b(?:fees?|tuition)\b/i],
  ['Books and supplies', 20, /\b(?:books?|supplies|materials)\b/i],
  ['Travel and daily costs', 20, /\b(?:travel|transport|commut(?:e|ing)|daily(?: costs)?)\b/i],
  ['Buffer', 10, bufferAliases],
];
const purchaseSplit: readonly CostBucket[] = [
  ['Main purchase', 75, /\b(?:purchase|item|device|furniture|appliance|computer|phone|laptop)\b/i],
  ['Delivery and extras', 15, /\b(?:delivery|shipping|extras?|accessories)\b/i],
  ['Buffer', 10, bufferAliases],
];
const projectSplit: readonly CostBucket[] = [
  ['Main expense', 50, /\b(?:main (?:expense|cost)|materials|equipment)\b/i],
  ['Other planned costs', 35, /\b(?:other (?:planned )?costs|labor|labour|extras?)\b/i],
  ['Buffer', 15, bufferAliases],
];

function purposeSplit(purpose: string) {
  if (/\bwedding\b/i.test(purpose) && /\b(?:shopping|outfits?|clothes|attend(?:ing)?|dresses?|suits?|gifts?)\b/i.test(purpose)) return weddingShoppingSplit;
  if (/\b(?:travel(?:l?ing)?|trip|holiday|vacation|honeymoon|flight|weekend away)\b/i.test(purpose)) return travelSplit;
  if (/\b(?:wedding|birthday|celebration|party|reunion|event|festival)\b/i.test(purpose)) return celebrationSplit;
  if (/\b(?:move|moving|relocation)\b/i.test(purpose)) return movingSplit;
  if (/\b(?:semester|school|university|college|course|tuition)\b/i.test(purpose)) return studySplit;
  if (/\b(?:buy(?:ing)?|purchase|computer|phone|laptop|appliances?|furniture|shopping)\b/i.test(purpose)) return purchaseSplit;
  return projectSplit;
}

export function purposeCostCategories(purpose: string) {
  return purposeSplit(purpose).map(([label, , aliases]) => ({ label, aliases }));
}

function fixedCosts(draft: PurposeBudget) {
  return Object.values(draft.fixed ?? {}).reduce((total, amount) => total + amount, 0);
}

export function purposeBudgetBreakdown(draft: PurposeBudget): { label: string; amount: number }[] {
  if (draft.total === undefined || draft.issue) return [];
  const remaining = draft.total - fixedCosts(draft);
  if (remaining < 0) return [];
  const split = purposeSplit(draft.purpose);
  const weights = split.reduce((sum, [label, weight]) => sum + (draft.fixed?.[label] === undefined ? weight : 0), 0);
  let cumulative = 0;
  const suggestions = split.map(([label, weight]) => {
    const fixed = draft.fixed?.[label];
    if (fixed !== undefined) return { label, amount: fixed };
    const lower = Math.floor(remaining * cumulative / weights);
    cumulative += weight;
    return { label, amount: Math.floor(remaining * cumulative / weights) - lower };
  });
  return weights === 0 && remaining > 0 ? [...suggestions, { label: 'Unallocated', amount: remaining }] : suggestions;
}

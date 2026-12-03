import { CURRENCIES, SPENDING_CATEGORIES } from './finance';
import { parsePlanAmount } from './plan-intake';

type AmountIssue = 'multiple' | 'invalid';
export type PurposeBudget = {
  purpose: string;
  currency: string;
  total?: number;
  timing?: string;
  issue?: AmountIssue;
};

const planningLead = /^(?:(?:please|help me|can you|could you|would you|i want to|i need to|how (?:should|can) i)\s+)*(?:(?:plan|make|build|create|draft|prepare|set(?: up)?|put together)\s+(?:(?:me|us)\s+)?|(?:i (?:need|want|would like)\s+))/i;
const specificPurpose = /\b(?:travel(?:l?ing)?|trip|holiday|vacation|weekend away|honeymoon|road trip|flight|wedding|birthday|celebration|party|reunion|conference|festival|event|move|moving|relocation|renovation|remodel|project)\b/i;
const regularCategory = /^(?:groceries|grocery|dining|rent|utilities|fuel|commut(?:e|ing)|subscriptions?|medical|food expenses|living expenses|everyday expenses|spending|everything|me|myself|my money|our money)$/i;

const months = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const dateWords = '(?:(?:this|next)\\s+(?:week(?:end)?|month|year|spring|summer|autumn|fall|winter)|today|tomorrow)';
const isoDate = '\\d{4}-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\\d|3[01]))?';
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

const moneyToken = /(?<![\p{L}\p{N}.,+\-−])([-−]\s*)?(?:(\p{L}{1,3}\p{Sc}|\p{Sc}|[A-Z]{3}|[Rr][Ss]\.?)\s*)?(\d[\d,]*(?:\.\d+)?(?:[ \t]*(?:[Ll]akhs?|[Ll]acs?|[Tt]housand|[Mm]illion|[KkMmLl])\b)?)(?![\p{L}\p{N},]|[.]\d)/gu;
const currencyWords: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\s*rupees?\b/i, 'INR'], [/^\s*dollars?\b/i, 'USD'], [/^\s*euros?\b/i, 'EUR'], [/^\s*pounds?\b/i, 'GBP'], [/^\s*yen\b/i, 'JPY'],
];

function amountIn(message: string, currency: string) {
  const timing = timingIn(message);
  const content = (timing ? message.replace(timing.fragment, ' ') : message)
    .replace(new RegExp(clearTime.source, 'gi'), ' ')
    .replace(new RegExp(timingWithoutCue.source, 'gi'), ' ');
  const candidates = [...content.matchAll(moneyToken)].flatMap(match => {
    const [literal, negative, writtenCurrency, writtenAmount] = match;
    const tail = content.slice(match.index + literal.length);
    const before = content.slice(0, match.index);
    if (/^\s*(?:%|[-/]\s*\d|(?:[- ]+)?(?:days?|nights?|weeks?|months?|years?|people|persons?|adults?|children|kids?|guests?|travell?ers?)\b)/i.test(tail)) return [];
    if (/(?:\d[-/]|\b(?:day|night|week|month|year|flight))\s*$/i.test(before)) return [];
    const spokenCurrency = currencyWords.find(([word]) => word.test(tail));
    let marker = writtenCurrency ?? '';
    if (marker && /^\p{L}{3}$/u.test(marker) && !CURRENCIES.includes(marker.toUpperCase())) marker = '';
    const quantity = writtenAmount.replace(/[Ll]$/, currency === 'INR' ? ' lakh' : 'L');
    const value = !negative && !(spokenCurrency && spokenCurrency[1] !== currency)
      ? parsePlanAmount((marker || spokenCurrency?.[1] || '') + ' ' + quantity, currency) : undefined;
    return [value];
  });
  if (candidates.length > 1) return { timing: timing?.text, issue: 'multiple' as const };
  if (candidates.length === 1 && candidates[0] === undefined) return { timing: timing?.text, issue: 'invalid' as const };
  return { timing: timing?.text, total: candidates[0] };
}

function extractPurpose(message: string) {
  const lead = planningLead.exec(message);
  const body = lead ? message.slice(lead[0].length) : message;
  if (/\b(?:monthly|weekly|annual|annually|recurring|every month|per month)\b/i.test(body)) return;
  // An everyday budget command still belongs to the existing ledger flow.
  if (!lead && !/^(?:help me\s+|can you\s+|could you\s+)?budget(?:\s+planning)?\s+for\b/i.test(body)) return;

  const afterBudget = /\bbudget(?:\s+(?:of|under|around|up to)\s+[^!?;\r\n]+?)?\s+for\s+(.+)/i.exec(body)?.[1];
  const beforeBudget = /^(?:an?\s+|the\s+|my\s+|our\s+)?(.+?)\s+budget\b/i.exec(body)?.[1];
  const words = afterBudget ?? beforeBudget;
  if (!words) return;
  const timing = timingIn(words);
  const label = (timing ? words.replace(timing.fragment, ' ') : words)
    .replace(/^(?:(?:an?|the|my|our)\s+)+/i, '')
    .replace(/\s+(?:with|of|under|within|on|around|at|up to|without spending more than|capped at)(?=\s+(?:[^\s]*\d|a (?:budget|cap)|a total|a spending limit)).*$/i, '')
    .replace(/\s+(?:\p{L}{0,3}\p{Sc}|[A-Z]{3}|[Rr][Ss]\.?)\s*\d.*$/u, '')
    .replace(/[.!?,;:]+.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!label || label.length > 90 || !/\p{L}/u.test(label)) return;
  if (regularCategory.test(label) || SPENDING_CATEGORIES.includes(label.toLowerCase())) return;
  // Explicit “budget for X” requests can name custom projects. The inverse form
  // “X budget” needs a recognisable purpose to avoid taking category budgets.
  if (!afterBudget && !specificPurpose.test(label)) return;
  return label;
}

export function startPurposeBudget(message: string, currency: string): PurposeBudget | null {
  const purpose = extractPurpose(message.trim());
  return purpose ? advancePurposeBudget({ purpose, currency }, message) : null;
}

export function advancePurposeBudget(draft: PurposeBudget, message: string): PurposeBudget {
  const input = amountIn(message, draft.currency);
  const next = { ...draft, ...(input.timing ? { timing: input.timing } : {}) };
  if (input.issue) return { ...next, issue: input.issue };
  return input.total === undefined ? next : { ...next, total: input.total, issue: undefined };
}

export function purposeBudgetPrompt(draft: PurposeBudget) {
  if (draft.issue === 'multiple') return 'I see more than one amount. What single total should I use for ' + draft.purpose + '?';
  if (draft.issue === 'invalid') return 'What positive total should I use for ' + draft.purpose + ' in ' + draft.currency + '?';
  return draft.total === undefined ? 'What total spending limit should I use for ' + draft.purpose + '? Share one amount in ' + draft.currency + '. You can add a date or timeframe.' : '';
}

const travelSplit = [['Getting there', 35], ['Stay', 30], ['Food and local transport', 15], ['Activities', 10], ['Buffer', 10]] as const;
const celebrationSplit = [['Venue and setup', 30], ['Food and drinks', 35], ['Activities and extras', 25], ['Buffer', 10]] as const;
const movingSplit = [['Moving and transport', 40], ['Setup and supplies', 35], ['Other fees', 15], ['Buffer', 10]] as const;
const projectSplit = [['Main expense', 50], ['Other planned costs', 35], ['Buffer', 15]] as const;

export function purposeBudgetBreakdown(draft: PurposeBudget): { label: string; amount: number }[] {
  if (draft.total === undefined || draft.issue) return [];
  const split = /\b(?:travel(?:l?ing)?|trip|holiday|vacation|honeymoon|flight|weekend away)\b/i.test(draft.purpose) ? travelSplit
    : /\b(?:wedding|birthday|celebration|party|reunion|event|festival)\b/i.test(draft.purpose) ? celebrationSplit
    : /\b(?:move|moving|relocation)\b/i.test(draft.purpose) ? movingSplit : projectSplit;
  const total = draft.total;
  let cumulative = 0;
  return split.map(([label, weight]) => {
    const lower = Math.floor(total * cumulative / 100);
    cumulative += weight;
    return { label, amount: Math.floor(total * cumulative / 100) - lower };
  });
}

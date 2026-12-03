import { purposeCostCategories, type PurposeBudget } from './chat-purpose';
import { money } from './finance';
import { parsePlanAmount } from './plan-intake';

type KnownCost = { amount: number; covered: boolean };
type CostCategory = { label: string; aliases: RegExp };
type CostIssue = 'amount' | 'ambiguous' | 'uncertain';

export type PurposeCostEvidence = {
  costs?: Readonly<Record<string, KnownCost>>;
  scope?: { included?: readonly string[]; excluded?: readonly string[] };
  origin?: string;
  duration?: string;
  travelers?: number;
  issue?: CostIssue;
};

type FeasibilityStatus = 'needs-cap' | 'needs-costs' | 'partial' | 'over' | 'at-cap' | 'within' | 'invalid';
export type PurposeFeasibility = {
  status: FeasibilityStatus;
  label: string;
  detail: string;
  nextQuestion?: string;
  knownCost?: number;
  remaining?: number;
  showIllustrativeSplit: boolean;
  allowGoalSave: boolean;
  lines: { label: string; amount: number; covered: boolean }[];
};

const travelCategories = [
  { label: 'Getting there and back', aliases: /\b(?:getting there|(?:round.trip )?transport to|flights?|plane|airfare|train (?:there|tickets?)|long.distance transport|airport tickets?)\b/i },
  { label: 'Stay', aliases: /\b(?:stay|hotels?|accommodation|lodging|hostels?|airbnb|room(?:s)?|places? to stay)\b/i },
  { label: 'Meals', aliases: /\b(?:food|meals?|dining|groceries)\b/i },
  { label: 'Local transport', aliases: /\b(?:local transport|transit|taxis?|metro|bus pass|rail pass|commuting)\b/i },
  { label: 'Visa and entry fees', aliases: /\b(?:visas?|entry(?: fees?)?|passport|documents?)\b/i },
  { label: 'Travel insurance', aliases: /\b(?:travel insurance|insurance)\b/i },
  { label: 'Activities', aliases: /\b(?:activities|tours?|attractions?|excursions?)\b/i },
] satisfies CostCategory[];
const travelEssentials = travelCategories.filter(category => category.label !== 'Activities').map(category => category.label);
const travel = /\b(?:travel(?:l?ing)?|trips?|holiday|vacation|weekend away|honeymoon|flights?|backpacking)\b/i;

export const isTravelPurpose = (purpose: string) => travel.test(purpose);

function evidenceCategories(purpose: string) {
  return isTravelPurpose(purpose) ? travelCategories : purposeCostCategories(purpose).filter(category => category.label !== 'Buffer');
}

function categoryLabels(text: string, categories: readonly CostCategory[]) {
  return categories.filter(category => category.aliases.test(text)).map(category => category.label);
}

const namedCost = /^(.{1,72}?)(?:\s*:\s*(?=(?:\p{Sc}|\d|[A-Z]{3}\b))|\s+(?:(?:will|would)\s+cost|costs?|(?:was|were|is|are)\s+quoted\s+at|quote(?:d)?(?:\s+is)?(?:\s+for)?|(?:was|were|is|are)(?=\s+(?:\p{Sc}|\d|[A-Z]{3}\b))))/iu;
const coveredCost = /^(.{1,72}?)\s+(?:(?:is|are|was|were|will be)\s+)?(?:(?:already\s+)?(?:covered|free of charge|free(?!\s+cancellation\b)|prepaid|paid for)|already paid)(?=\s|[,.!?]|$)/i;
const uncertainCost = /\b(?:may|might|maybe|possibly|probably|guess|could|perhaps|seems?|if|unless|partly|partial(?:ly)?|half(?:way)?)\b/i;
const deniedCoverage = /\b(?:not|never)\b|n['’]t\b/i;
const commaWithinQuote = /,(?!\d|\s*(?:(?:but|though)\s+)?(?:only\s+)?(?:partly|partial(?:ly)?|half|maybe|possibly|probably|perhaps|not (?:all|fully))\b)/i;
const namesForCurrency: Readonly<Record<string, string>> = {
  dollar: 'USD', dollars: 'USD', rupee: 'INR', rupees: 'INR', euro: 'EUR', euros: 'EUR',
  pound: 'GBP', pounds: 'GBP', yen: 'JPY', francs: 'CHF', franc: 'CHF',
};

function quoteAmount(literal: string, currency: string) {
  const value = literal.trim().replace(/\s+(?:in total|total|for (?:the |my |our )?(?:whole |entire )?trip)[.!?]*$/i, '').replace(/[.!?]$/, '');
  const trailingCurrency = /\s+([a-z]{3}|rupees?|dollars?|euros?|pounds?|yen|francs?)$/i.exec(value);
  const unit = trailingCurrency?.[1].toLowerCase();
  if (unit && (namesForCurrency[unit] || unit.toUpperCase() === currency || !['all', 'for', 'and', 'lac'].includes(unit))) {
    const specified = namesForCurrency[unit] ?? unit.toUpperCase();
    if (specified !== currency) return;
    return parsePlanAmount(value.slice(0, trailingCurrency!.index), currency);
  }
  return parsePlanAmount(value, currency);
}

function quoteClauses(message: string) {
  // Keep "flights and hotel cost 20k" together because its amount is not itemized.
  const lines = message.trim().split(/[;\n!]+|[.](?=\s|$)/g).flatMap(line => line.split(commaWithinQuote));
  return lines.flatMap(line => {
    const clauses: string[] = [];
    let start = 0;
    for (const separator of line.matchAll(/\s+and\s+/gi)) {
      const left = line.slice(start, separator.index);
      if (!((namedCost.test(left.trim()) && /\d/.test(left)) || coveredCost.test(left.trim()))) continue;
      clauses.push(left.trim());
      start = separator.index + separator[0].length;
    }
    clauses.push(line.slice(start).trim());
    return clauses.filter(Boolean);
  });
}

function travelDetails(message: string) {
  const origin = /(?:^|[;,]\s*|\b(?:leaving|depart(?:ing)?|flying|travell?ing)\s+)from\s+([\p{L}][\p{L} .'-]{1,49}?)(?=\s+(?:for\s+\d|in\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\w*|with\s+\d|and\s+\d|to\b)|[;,.!?\n]|$)/iu.exec(message)?.[1].trim();
  const duration = /\b([1-9]\d{0,2})\s*(days?|nights?|weeks?)\b(?!\s+ago\b)/i.exec(message);
  const travelers = /\b([1-9]\d{0,2})\s*(?:people|persons?|adults?|travell?ers?|guests?)\b/i.exec(message);
  const solo = /\b(?:solo|just me|one person|on my own)\b/i.test(message);
  return { origin, duration: duration ? duration[1] + ' ' + duration[2].toLowerCase() : undefined, travelers: travelers ? Number(travelers[1]) : solo ? 1 : undefined };
}

function travelScope(message: string) {
  const limited = /\b(?:covers|includes|pays for|is for|budget for)\s+(?:just|only)\s+([^.!?;\n]+)|^\s*(?:only|just)\s+([\p{L}\s,]+)[.!?]?$|\b(?:covers|includes|pays for|is for|budget for)\s+([^.!?;\n]+?)\s+only[.!?]?$/iu.exec(message);
  if (limited) {
    const included = categoryLabels(limited[1] ?? limited[2] ?? limited[3], travelCategories);
    if (included.length) return { included };
  }
  const outside = /\b(?:excludes?|excluding|except(?: for)?|doesn['’]t include|without)\s+([^.!?;\n]+)|^\s*([\p{L}\s,]+?)\s+(?:are|is)\s+(?:outside (?:the |my )?(?:budget|cap)|separate)[.!?]?$/iu.exec(message);
  if (outside) {
    const excluded = categoryLabels(outside[1] ?? outside[2], travelCategories);
    if (excluded.length) return { excluded };
  }
  if (/(?<!not )\b(?:all.in|everything (?:included|is included)|all (?:trip |travel )?costs)\b/i.test(message)) return {};
}

/** Accept cost evidence in an active one-off plan. No action here changes or invents its cap. */
export function applyPurposeEvidence(draft: PurposeBudget, message: string): PurposeBudget | null {
  const text = message.trim();
  if (!text || /^(?:reserve|allocate|set aside|earmark)\b/i.test(text)) return null;
  const categories = evidenceCategories(draft.purpose);
  const isTravel = isTravelPurpose(draft.purpose);
  const previous = draft.evidence;
  const costs = { ...previous?.costs };
  const received = new Set<string>();
  for (const clause of quoteClauses(text)) {
    if (clause.endsWith('?')) continue;
    const coverage = coveredCost.exec(clause);
    const quoted = namedCost.exec(clause);
    if (!coverage && !quoted) continue;
    const subject = (coverage ?? quoted)![1];
    if (/^(?:what|why|how much|do|did|should|can|could|would|are|is|when|where|does|if)\b/i.test(subject)) continue;
    const matches = categoryLabels(subject, categories);
    if (!matches.length) continue;
    const literal = quoted ? clause.slice(quoted[0].length).trim() : '';
    // "Covered" needs an explicit statement without an amount that could mean partial coverage.
    if (coverage && deniedCoverage.test(clause)) {
      for (const label of matches) {
        if (!costs[label]?.covered) continue;
        delete costs[label];
        received.add(label);
      }
      if (received.size) continue;
      return { ...draft, evidence: { ...previous, issue: 'uncertain' } };
    }
    if (uncertainCost.test(clause)) return { ...draft, evidence: { ...previous, issue: 'uncertain' } };
    const isCovered = Boolean(coverage && !/\p{N}|\b(?:part|percent)\b/iu.test(clause));
    if ((!isCovered && matches.length !== 1) || matches.some(label => received.has(label))) {
      return { ...draft, evidence: { ...previous, issue: 'ambiguous' } };
    }
    const amount = isCovered ? 0 : quoted ? quoteAmount(literal, draft.currency) : undefined;
    if (amount === undefined) return { ...draft, evidence: { ...previous, issue: 'amount' } };
    for (const label of matches) {
      costs[label] = { amount, covered: isCovered };
      received.add(label);
    }
  }
  const looksLikeDetails = !/^(?:what|why|how much|do|did|should|can|could|would|are|is|what if|when|where|does|how)\b/i.test(text);
  const details = isTravel && looksLikeDetails ? travelDetails(text) : undefined;
  const scope = isTravel && looksLikeDetails ? travelScope(text) : undefined;
  if (!received.size && !scope && !Object.values(details ?? {}).some(value => value !== undefined)) return null;
  const evidence: PurposeCostEvidence = { ...previous };
  if (received.size) {
    evidence.costs = costs;
    delete evidence.issue;
  }
  if (scope) evidence.scope = scope.excluded
    ? { ...previous?.scope, excluded: [...new Set([...(previous?.scope?.excluded ?? []), ...scope.excluded])] }
    : scope;
  if (details?.origin) evidence.origin = details.origin;
  if (details?.duration) evidence.duration = details.duration;
  if (details?.travelers) evidence.travelers = details.travelers;
  return { ...draft, evidence };
}

export function isPurposeFeasibilityQuestion(message: string) {
  const text = message.trim().replace(/[.!?]+$/, '');
  return /^(?:is|would|will|could) (?:this|that|it|the (?:cap|plan|trip|budget)) (?:be )?(?:enough|realistic|feasible|doable|work|cover it|too (?:low|high))$/i.test(text)
    || /^(?:can|could) (?:i|we) (?:actually )?(?:afford|do|manage) (?:this|that|it|the trip|the plan)(?: (?:with|on) (?:this|that|my|our) (?:cap|budget))?$/i.test(text)
    || /^(?:is (?:this|that|it) (?:worth it|possible)|(?:how|what) (?:about|if) (?:this|that)(?: (?:cap|budget))?)$/i.test(text);
}

function scopeFor(draft: PurposeBudget, categories: readonly CostCategory[]) {
  const evidence = draft.evidence;
  const allLabels = categories.map(category => category.label);
  const scope = evidence?.scope;
  const included = (scope?.included ?? allLabels).filter(label => !scope?.excluded?.includes(label));
  const required = isTravelPurpose(draft.purpose) && !scope?.included ? travelEssentials.filter(label => included.includes(label)) : included;
  return { included, required };
}

function travelQuestion(draft: PurposeBudget, missing: readonly string[]) {
  const { origin, duration, travelers, scope } = draft.evidence ?? {};
  const needed = [
    !origin && 'where you’re leaving from',
    !draft.timing && 'when you’re traveling',
    !duration && 'how many days or nights',
    !travelers && 'how many travelers',
    !scope && 'what the cap needs to cover',
  ].filter(Boolean);
  if (needed.length && missing.length > 0 && !Object.keys(draft.evidence?.costs ?? {}).length) {
    return 'Tell me ' + needed.join(', ') + '. If you have a round-trip transport or stay quote, share the total for everyone.';
  }
  return missing.length ? 'Share whole-trip totals for ' + missing.join(', ').toLowerCase() + ', or tell me which costs are already covered or outside this cap.' : undefined;
}

export function assessPurposeFeasibility(draft: PurposeBudget): PurposeFeasibility {
  const isTravel = isTravelPurpose(draft.purpose);
  const evidence = draft.evidence;
  const { included, required } = scopeFor(draft, evidenceCategories(draft.purpose));
  const lines = included.flatMap(label => evidence?.costs?.[label] ? [{ label, ...evidence.costs[label] }] : []);
  const missing = required.filter(label => !evidence?.costs?.[label]);
  const result = { lines, showIllustrativeSplit: false, allowGoalSave: false };
  if (evidence?.issue) return {
    ...result, status: 'invalid', label: 'Check that cost',
    detail: evidence.issue === 'ambiguous' ? 'I need one total for each cost category. Your earlier costs are still in the draft.'
      : evidence.issue === 'uncertain' ? 'That item’s cost or coverage is still uncertain. Share the total you expect to pay from this cap. Your earlier costs are still in the draft.'
      : 'Use a positive whole-trip total in ' + draft.currency + ' for each cost. Say explicitly if an item is covered. Your earlier costs are still in the draft.',
  };
  if (draft.total === undefined) return { ...result, status: 'needs-cap', label: 'Set a spending cap', detail: 'I can compare your costs once you share the total you want to spend.' };
  const knownCost = lines.reduce((sum, cost) => sum + cost.amount, 0);
  const remaining = draft.total - knownCost;
  const fmt = (value: number) => money(value, draft.currency);
  const withTotals = { ...result, knownCost, remaining };
  const nextQuestion = isTravel ? travelQuestion(draft, missing) : missing.length ? 'Share actual costs for ' + missing.join(', ').toLowerCase() + ', or say which are covered.' : undefined;
  if (remaining < 0) return {
    ...withTotals, status: 'over', label: 'Over the cap',
    detail: 'The costs you gave me total ' + fmt(knownCost) + '. They exceed your cap by ' + fmt(-remaining) + (missing.length ? ' before the remaining costs.' : '.'),
    nextQuestion: 'Which cost can you change, or do you want to revise the cap?',
  };
  if (remaining === 0) return {
    ...withTotals, status: 'at-cap', label: 'No room left under this cap',
    detail: 'The costs you gave me use the full ' + fmt(draft.total) + ' cap.' + (missing.length ? ' There is no room for the remaining costs.' : ' There is no buffer for price changes or extras.'),
    nextQuestion,
    allowGoalSave: missing.length === 0,
  };
  if (!lines.length) return {
    ...withTotals, status: 'needs-costs', label: 'Cost check needed',
    detail: isTravel ? 'A spending cap sets a target. I need trip details and actual costs to tell whether it covers this trip.' : 'This cap can guide your allocations. Add actual costs to check whether it covers what you need.',
    nextQuestion, showIllustrativeSplit: !isTravel, allowGoalSave: true,
  };
  if (missing.length) return {
    ...withTotals, status: 'partial', label: 'Some costs still unknown',
    detail: 'The costs you gave me account for ' + fmt(knownCost) + ', leaving ' + fmt(remaining) + ' for the items still to price. I can’t confirm the full plan yet.',
    nextQuestion, allowGoalSave: true,
  };
  return {
    ...withTotals, status: 'within', label: 'Reported costs fit the cap',
    detail: 'The costs you gave me leave ' + fmt(remaining) + ' under your cap for the scope shown. Keep room for extras and check that quotes still apply.',
    allowGoalSave: true,
  };
}

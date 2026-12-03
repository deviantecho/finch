import { purposeCostCategories, type PurposeBudget } from './chat-purpose';
import { money } from './finance';
import { parsePlanAmount } from './plan-intake';
import { nextTripIntakeField as nextMissingTripField, parseTripIntake, tripIntakeQuestion, type TripIntakeField, type TripScopeCategory } from './trip-intake';

type KnownCost = { amount: number; covered: boolean };
type CostCategory = { label: string; aliases: RegExp };
type CostIssue = 'amount' | 'ambiguous' | 'uncertain' | 'rate';

export type PurposeCostEvidence = {
  costs?: Readonly<Record<string, KnownCost>>;
  scope?: { included?: readonly string[]; excluded?: readonly string[]; optional?: readonly string[] };
  origin?: string;
  duration?: string;
  travelers?: number;
  issue?: CostIssue;
  costIssues?: Readonly<Record<string, CostIssue>>;
  staleCosts?: readonly string[];
  intakeIssue?: { field: TripIntakeField; prompt: string };
  deferred?: TripIntakeField[];
};

type FeasibilityStatus = 'needs-cap' | 'needs-costs' | 'partial' | 'over' | 'at-cap' | 'within' | 'invalid';
export type PurposeFeasibility = {
  status: FeasibilityStatus;
  label: string;
  detail: string;
  nextQuestion?: string;
  nextField?: TripIntakeField;
  nextQuote?: string;
  knownCost?: number;
  remaining?: number;
  showIllustrativeSplit: boolean;
  allowGoalSave: boolean;
  lines: { label: string; amount: number; covered: boolean }[];
};

const travelCategories = [
  { id: 'transport', label: 'Getting there and back', aliases: /\b(?:getting there|(?:round.trip )?transport to|flights?|plane|airfare|train (?:there|tickets?)|long.distance transport|airport tickets?)\b/i },
  { id: 'stay', label: 'Stay', aliases: /\b(?:stay|hotels?|accommodation|lodging|hostels?|airbnb|room(?:s)?|places? to stay)\b/i },
  { id: 'meals', label: 'Meals', aliases: /\b(?:food|meals?|dining|groceries)\b/i },
  { id: 'localTransport', label: 'Local transport', aliases: /\b(?:local transport|transit|taxis?|metro|bus pass|rail pass|commuting)\b/i },
  { id: 'entry', label: 'Visa and entry fees', aliases: /\b(?:visas?|entry(?: fees?)?|passport|documents?)\b/i },
  { id: 'insurance', label: 'Travel insurance', aliases: /\b(?:travel insurance|insurance)\b/i },
  { id: 'activities', label: 'Activities', aliases: /\b(?:activities|tours?|tourism|sightseeing|attractions?|excursions?)\b/i },
] satisfies (CostCategory & { id: TripScopeCategory })[];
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
const compactCost = /^([\p{L}][\p{L}'’ -]{1,40}?)\s+(?=(?:\p{Sc}|[A-Z]{3}\s*)?[-+]?\d)/iu;
const coveredCost = /^(.{1,72}?)\s+(?:(?:is|are|was|were|will be)\s+)?(?:(?:already\s+)?(?:covered|free of charge|free(?!\s+cancellation\b)|prepaid|paid for)|already paid)(?=\s|[,.!?]|$)/i;
const uncertainCost = /\b(?:may|might|maybe|possibly|probably|guess|could|perhaps|seems?|if|unless|partly|partial(?:ly)?|half(?:way)?)\b/i;
const deniedCoverage = /\b(?:not|never)\b|n['’]t\b/i;
const caveat = /^(?:(?:but|though)\s+)?(?:only\s+)?(?:partly|partial(?:ly)?|half|maybe|possibly|probably|perhaps|not (?:all|fully))\b/i;
const countOrDuration = /^\d+\s+(?:people|persons?|adults?|travell?ers?|guests?|days?|nights?|weeks?)\b/i;
const rate = /(?:\b(?:per|an?)\s+(?:night|day|room|travell?er|person|pax|adult|ticket|way)\b|\/\s*(?:night|day|room|travell?er|person|pax|adult|ticket|way)\b|\b(?:each|nightly|daily|pp|one[- ]way)\b)/i;
const variants = /\d.*(?:\bor\b|\band\b|\bvs\.?|\bversus\b|[–—])\s*(?:[A-Z]{3}\s*)?[\p{Sc}\d]/iu;
const scopeCoverage = /\b(?:by|under|within|in|with)\s+(?:(?:our|my|the|this|that)\s+)?(?:budget|cap|spending limit)\b/i;
const quoteQuestionStart = /^(?:what|why|how much|do|did|should|can|could|would|are|is|when|where|does|if)\b/i;
const namesForCurrency: Readonly<Record<string, string>> = {
  dollar: 'USD', dollars: 'USD', rupee: 'INR', rupees: 'INR', euro: 'EUR', euros: 'EUR',
  pound: 'GBP', pounds: 'GBP', yen: 'JPY', francs: 'CHF', franc: 'CHF',
};

function quoteAmount(literal: string, currency: string) {
  const value = literal.trim()
    .replace(/\s+(?:(?:in )?total(?:\s+for\s+.+)?|for (?:the |my |our )?(?:whole |entire )?trip|for (?:all|both) (?:of us|travell?ers|people|nights?))\.?$/i, '')
    .replace(/[.!?]$/, '');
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
  const lines = message.trim().split(/[;\n!]+|[.](?=\s|$)/g).flatMap(line => {
    const clauses: string[] = [];
    let start = 0;
    for (const comma of line.matchAll(/,/g)) {
      const tail = line.slice(comma.index + 1).trimStart();
      const before = line.slice(0, comma.index);
      // Keep modifiers with the quote, and never turn malformed grouping into a smaller valid price.
      if (caveat.test(tail) || (/\d$/.test(before) && /^\d/.test(tail) && !countOrDuration.test(tail))) continue;
      clauses.push(line.slice(start, comma.index).trim());
      start = comma.index + 1;
    }
    clauses.push(line.slice(start).trim());
    return clauses;
  });
  return lines.flatMap(line => {
    const clauses: string[] = [];
    let start = 0;
    for (const separator of line.matchAll(/\s+and\s+/gi)) {
      const left = line.slice(start, separator.index);
      const right = line.slice(separator.index + separator[0].length);
      const hasCost = (value: string) => (namedCost.test(value.trim()) || compactCost.test(value.trim())) && /\d/.test(value) || coveredCost.test(value.trim());
      // Preserve "flights and hotel cost 20k" and "flights 20k and 30k" as ambiguous.
      if (!hasCost(left) || !hasCost(right)) continue;
      clauses.push(left.trim());
      start = separator.index + separator[0].length;
    }
    clauses.push(line.slice(start).trim());
    return clauses.filter(Boolean);
  });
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

type CostUpdate = { issue: CostIssue } | { quote: KnownCost } | { remove: true };

function readCostUpdates(text: string, categories: readonly CostCategory[], draft: PurposeBudget) {
  const entries = new Map<string, CostUpdate>();
  for (const clause of quoteClauses(text)) {
    if (clause.endsWith('?') || quoteQuestionStart.test(clause)) continue;
    const coverage = coveredCost.exec(clause);
    const quoted = namedCost.exec(clause) ?? compactCost.exec(clause);
    if (!coverage && !quoted) continue;
    // When the cap covers an item, it is in scope and its price is still unknown.
    if (coverage && scopeCoverage.test(clause)) continue;
    const labels = categoryLabels((coverage ?? quoted)![1], categories);
    if (!labels.length) continue;
    const isCovered = Boolean(coverage && !/\p{N}|\b(?:part|percent)\b/iu.test(clause));
    const literal = quoted ? clause.slice(quoted[0].length).trim() : '';
    const amount = quoted ? quoteAmount(literal, draft.currency) : undefined;
    for (const label of labels) {
      if (entries.has(label) || (!isCovered && labels.length !== 1) || variants.test(literal)) entries.set(label, { issue: 'ambiguous' });
      else if (coverage && deniedCoverage.test(clause)) entries.set(label, draft.evidence?.costs?.[label]?.covered ? { remove: true } : { issue: 'uncertain' });
      else if (uncertainCost.test(clause)) entries.set(label, { issue: 'uncertain' });
      else if (isCovered) entries.set(label, { quote: { amount: 0, covered: true } });
      else if (rate.test(clause)) entries.set(label, { issue: 'rate' });
      else if (amount !== undefined) entries.set(label, { quote: { amount, covered: false } });
      else entries.set(label, { issue: 'amount' });
    }
  }
  return entries;
}

function labelsForScope(ids?: readonly TripScopeCategory[]) {
  return ids?.flatMap(id => travelCategories.filter(item => item.id === id).map(item => item.label));
}

function changedKnownDetail(before: string | number | undefined, after: string | number | undefined) {
  return before !== undefined && after !== undefined && String(before).toLowerCase() !== String(after).toLowerCase();
}

export function nextTripIntakeField(draft: PurposeBudget): TripIntakeField | undefined {
  if (!isTravelPurpose(draft.purpose) || draft.total === undefined) return;
  const evidence = draft.evidence;
  if (evidence?.intakeIssue) return evidence.intakeIssue.field;
  return nextMissingTripField({ ...evidence, timing: draft.timing }, Boolean(evidence?.scope), evidence?.deferred ?? []);
}

/** Accept trip facts and cost evidence without inferring a change to the spending cap. */
export function applyPurposeEvidence(draft: PurposeBudget, message: string, options: { opening?: boolean } = {}): PurposeBudget | null {
  const text = message.trim();
  if (!text || /^(?:reserve|allocate|set aside|earmark)\b/i.test(text)) return null;
  const categories = evidenceCategories(draft.purpose);
  const trip = isTravelPurpose(draft.purpose);
  const previous = draft.evidence;
  const entries = readCostUpdates(text, categories, draft);
  const intake = trip ? parseTripIntake(text, options.opening ? undefined : nextTripIntakeField(draft), options.opening) : null;
  if (trip && !options.opening && !entries.size && !intake) {
    const label = assessPurposeFeasibility(draft).nextQuote;
    if (label && /^(?:already )?(?:covered|free|prepaid|paid for)[.!]?$/i.test(text)) {
      entries.set(label, { quote: { amount: 0, covered: true } });
    } else if (label && /^(?:[\p{Sc}\d]|[A-Z]{3}\s*[\d\p{Sc}])/iu.test(text) && !text.endsWith('?')) {
      const amount = quoteAmount(text, draft.currency);
      if (rate.test(text)) entries.set(label, { issue: 'rate' });
      else if (variants.test(text)) entries.set(label, { issue: 'ambiguous' });
      else if (amount !== undefined) entries.set(label, { quote: { amount, covered: false } });
      else entries.set(label, { issue: 'amount' });
    }
  }
  const scope = trip && !quoteQuestionStart.test(text) && !text.endsWith('?') ? travelScope(text) : undefined;
  const optional = trip && !text.endsWith('?') ? /\b([\p{L}\s,]+?)\s+(?:is|are)\s+optional\b/iu.exec(text)?.[1] : undefined;
  const optionalLabels = optional ? categoryLabels(optional, travelCategories) : [];
  if (!entries.size && !intake && !scope && !optionalLabels.length) return null;

  const costs = { ...previous?.costs };
  const costIssues = { ...previous?.costIssues };
  const staleCosts = new Set(previous?.staleCosts);
  const evidence: PurposeCostEvidence = { ...previous };
  let changedCosts = false;
  for (const [label, entry] of entries) {
    if ('issue' in entry) {
      costIssues[label] = entry.issue;
      continue;
    }
    if ('quote' in entry) costs[label] = entry.quote;
    else delete costs[label];
    delete costIssues[label];
    staleCosts.delete(label);
    changedCosts = true;
  }
  if (changedCosts) evidence.costs = costs;
  if (Object.keys(costIssues).length) evidence.costIssues = costIssues;
  else if (entries.size) delete evidence.costIssues;

  const intakeScope = intake?.scope;
  if (intakeScope?.mode === 'all') evidence.scope = {};
  else if (intakeScope?.mode === 'include') evidence.scope = {
    included: labelsForScope(intakeScope.categories),
    ...(intakeScope.excluded?.length ? { excluded: labelsForScope(intakeScope.excluded) } : {}),
  };
  else if (intakeScope?.mode === 'exclude') evidence.scope = {
    ...previous?.scope,
    excluded: [...new Set([...(previous?.scope?.excluded ?? []), ...(labelsForScope(intakeScope.categories) ?? [])])],
  };
  else if (scope) evidence.scope = scope.excluded
    ? { ...previous?.scope, excluded: [...new Set([...(previous?.scope?.excluded ?? []), ...scope.excluded])] }
    : scope;
  if (optionalLabels.length) evidence.scope = {
    ...evidence.scope,
    optional: [...new Set([...(evidence.scope?.optional ?? []), ...optionalLabels])],
  };

  const issuesInScope = Object.entries(costIssues).filter(([label]) =>
    !evidence.scope?.excluded?.includes(label) && (!evidence.scope?.included || evidence.scope.included.includes(label)));
  if (issuesInScope.length) evidence.issue = issuesInScope[0][1];
  else delete evidence.issue;

  const details = intake?.details;
  const entireTripChanged = changedKnownDetail(draft.timing, details?.timing) ||
    changedKnownDetail(previous?.duration, details?.duration) || changedKnownDetail(previous?.travelers, details?.travelers);
  const originChanged = changedKnownDetail(previous?.origin, details?.origin);
  for (const label of Object.keys(previous?.costs ?? {})) {
    const entry = entries.get(label);
    if (entry && !('issue' in entry)) continue;
    if (entireTripChanged || (originChanged && label === travelCategories[0].label)) staleCosts.add(label);
  }
  if (staleCosts.size) evidence.staleCosts = [...staleCosts];
  else delete evidence.staleCosts;
  for (const field of ['origin', 'duration', 'travelers'] as const) {
    if (details?.[field] === undefined) continue;
    Object.assign(evidence, { [field]: details[field] });
  }
  const supplied = new Set([...Object.keys(details ?? {}), ...(intakeScope || scope ? ['scope'] : [])]);
  if (intake?.issue) evidence.intakeIssue = intake.issue;
  else if (previous?.intakeIssue && (supplied.has(previous.intakeIssue.field) || intake?.defer === previous.intakeIssue.field)) delete evidence.intakeIssue;
  const deferred = [...new Set([...(previous?.deferred ?? []), ...(intake?.defer ? [intake.defer] : [])])].filter(field => !supplied.has(field));
  if (deferred.length) evidence.deferred = deferred;
  else delete evidence.deferred;
  return { ...draft, ...(details?.timing ? { timing: details.timing } : {}), evidence };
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
  const required = (isTravelPurpose(draft.purpose) && !scope
    ? travelEssentials.filter(label => included.includes(label))
    : included).filter(label => !scope?.optional?.includes(label));
  return { included, required };
}

function travelQuestion(draft: PurposeBudget, missing: readonly string[], stale: readonly string[]): Pick<PurposeFeasibility, 'nextQuestion' | 'nextField' | 'nextQuote'> {
  if (stale.length) return {
    nextQuote: stale[0],
    nextQuestion: 'Please reconfirm the whole-trip total for ' + stale[0].toLowerCase() + ' after the trip details changed.',
  };
  const field = nextTripIntakeField(draft);
  if (field && (missing.length || !draft.evidence?.scope)) return { nextField: field, nextQuestion: tripIntakeQuestion(field) };
  if (!missing.length) return {};
  const first = missing[0];
  return {
    nextQuote: first,
    nextQuestion: first === travelCategories[0].label
      ? 'Do you have a round-trip transport quote for everyone? Share the total, or tell me if it’s already covered.'
      : 'Do you have a whole-trip total for ' + first.toLowerCase() + '? You can also say if it’s already covered.',
  };
}

export function assessPurposeFeasibility(draft: PurposeBudget): PurposeFeasibility {
  const isTravel = isTravelPurpose(draft.purpose);
  const evidence = draft.evidence;
  const { included, required } = scopeFor(draft, evidenceCategories(draft.purpose));
  const stale = included.filter(label => evidence?.staleCosts?.includes(label));
  const lines = included.flatMap(label => evidence?.costs?.[label] && !stale.includes(label) ? [{ label, ...evidence.costs[label] }] : []);
  const missing = required.filter(label => !evidence?.costs?.[label] || stale.includes(label));
  const result = { lines, showIllustrativeSplit: false, allowGoalSave: false };
  if (evidence?.intakeIssue) return {
    ...result, status: 'invalid', label: 'Check that trip detail', detail: 'The other trip details are saved in this draft.',
    nextField: evidence.intakeIssue.field, nextQuestion: evidence.intakeIssue.prompt,
  };
  if (evidence?.issue) {
    const label = included.find(item => evidence.costIssues?.[item]);
    return {
      ...result, status: 'invalid', label: 'Check that cost',
      detail: evidence.issue === 'ambiguous' ? 'I need one total for each cost category. Your earlier costs are still in the draft.'
        : evidence.issue === 'uncertain' ? 'That item’s cost or coverage is still uncertain. Your earlier costs are still in the draft.'
        : evidence.issue === 'rate' ? 'That’s a rate or one-way price. I need the full-trip total for everyone.'
        : 'I couldn’t use that quote. Your earlier costs are still in the draft.',
      nextQuote: isTravel ? label : undefined,
      nextQuestion: 'What’s the total' + (label ? ' for ' + label.toLowerCase() : '') + ' in ' + draft.currency + '? You can also say if it’s already covered.',
    };
  }
  if (draft.total === undefined) return { ...result, status: 'needs-cap', label: 'Set a spending cap', detail: 'I can compare your costs once you share the total you want to spend.' };
  const knownCost = lines.reduce((sum, cost) => sum + cost.amount, 0);
  const remaining = draft.total - knownCost;
  const fmt = (value: number) => money(value, draft.currency);
  const withTotals = { ...result, knownCost, remaining };
  const next = isTravel ? travelQuestion(draft, missing, stale)
    : { nextQuestion: missing.length ? 'Share actual costs for ' + missing.join(', ').toLowerCase() + ', or say which are covered.' : undefined };
  if (remaining < 0) return {
    ...withTotals, status: 'over', label: 'Over the cap',
    detail: 'The costs you gave me total ' + fmt(knownCost) + '. They exceed your cap by ' + fmt(-remaining) + (missing.length ? ' before the remaining costs.' : '.'),
    nextQuestion: 'Which cost can you change, or do you want to revise the cap?',
  };
  if (remaining === 0) return {
    ...withTotals, status: 'at-cap', label: 'No room left under this cap',
    detail: 'The costs you gave me use the full ' + fmt(draft.total) + ' cap.' + (missing.length ? ' There is no room for the remaining costs.' : ' There is no buffer for price changes or extras.'),
    ...next,
    allowGoalSave: missing.length === 0,
  };
  if (!lines.length) return {
    ...withTotals, status: 'needs-costs', label: 'Cost check needed',
    detail: isTravel ? 'A spending cap sets a target. I need trip details and actual costs to tell whether it covers this trip.' : 'This cap can guide your allocations. Add actual costs to check whether it covers what you need.',
    ...next, showIllustrativeSplit: !isTravel, allowGoalSave: true,
  };
  if (missing.length || stale.length || (isTravel && !evidence?.scope)) return {
    ...withTotals, status: 'partial', label: 'Some costs still unknown',
    detail: 'The costs you gave me account for ' + fmt(knownCost) + ', leaving ' + fmt(remaining) + ' for the items still to price. I can’t confirm the full plan yet.',
    ...next, allowGoalSave: true,
  };
  return {
    ...withTotals, status: 'within', label: 'Reported costs fit the cap',
    detail: 'The costs you gave me leave ' + fmt(remaining) + ' under your cap for the scope shown. Keep room for extras and check that quotes still apply.',
    allowGoalSave: true,
  };
}

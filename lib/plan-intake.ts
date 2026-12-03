import { MAX_MONEY, PLAN_INCOME_MODES, PLAN_PRIORITIES, SPENDING_CATEGORIES, currencySymbol, isSupportedCurrency, minorUnitScale, validDate, type PlanProfile } from './finance';
import { shiftMonth } from './money-plan';

export const PLAN_QUESTIONS = ['priority', 'goal', 'target', 'income', 'protect'] as const;
export type PlanQuestion = typeof PLAN_QUESTIONS[number];

export const PRIORITY_LABELS: Record<NonNullable<PlanProfile['priority']>, string> = {
  budget: 'Stay within my budget', saving: 'Save for something', transactions: 'Understand my spending', bills: 'Stay ahead of bills',
};

const categoryWords: Record<string, RegExp> = {
  food: /\b(?:food|dining|grocer(?:y|ies)|eating out|takeaway|takeout)\b/i,
  shopping: /\b(?:shopping|clothes|clothing|electronics)\b/i,
  transport: /\b(?:transport|commut\w*|fuel|travel|cab|taxi)\b/i,
  housing: /\b(?:housing|rent|utilities|mortgage|internet)\b/i,
  subscriptions: /\b(?:subscriptions?|netflix|spotify|gym)\b/i,
  health: /\b(?:health|medical|medicine|therapy|pharmacy)\b/i,
  education: /\b(?:education|tuition|school|college|courses?)\b/i,
  entertainment: /\b(?:entertainment|movies?|concerts?|hobbies|games)\b/i,
};

type ReplySignals = Partial<{
  priority: PlanProfile['priority'];
  incomeMode: PlanProfile['incomeMode'];
  goalName: string;
  monthlyIncome: string;
  goalTarget: string;
  protectedCategories: string[];
}>;

export function nextPlanQuestion(profile: PlanProfile, skipped: ReadonlySet<PlanQuestion>): PlanQuestion | null {
  if (!profile.priority && !skipped.has('priority')) return 'priority';
  const hasGoal = profile.priority === 'saving' || profile.goalName || profile.goalTarget;
  if (hasGoal && !profile.goalName && !skipped.has('goal')) return 'goal';
  if (hasGoal && profile.goalName && (!profile.goalTarget || !profile.goalMonth) && !skipped.has('target')) return 'target';
  if ((!profile.incomeMode || (profile.incomeMode === 'entered' && profile.monthlyIncome === undefined)) && !skipped.has('income')) return 'income';
  if (!profile.protectedCategories && !skipped.has('protect')) return 'protect';
  return null;
}

const moneyToken = /(?<![\d.,\w])(?:[-−]\s*)?(?:(?:₹|US\$|CA\$|AU\$|NZ\$|HK\$|S\$|R\$|[$€£¥₩]|[Rr][Ss]\.?|[A-Z]{3})\s*)?\d[\d,]*(?:\.\d+)?(?:\s*(?:lakh(?:s)?|lac(?:s)?|thousand|million|[kKmM])\b)?(?![\w,]|[.]\d)/g;
const suffixMultipliers: Record<string, number> = { k: 1_000, thousand: 1_000, lakh: 100_000, lakhs: 100_000, lac: 100_000, lacs: 100_000, m: 1_000_000, million: 1_000_000 };
const symbolCodes: Record<string, string> = { '₹': 'INR', '$': 'USD', 'US$': 'USD', 'CA$': 'CAD', 'AU$': 'AUD', 'NZ$': 'NZD', 'HK$': 'HKD', 'S$': 'SGD', 'R$': 'BRL', '€': 'EUR', '£': 'GBP', '¥': 'JPY', '₩': 'KRW', RS: 'INR', 'RS.': 'INR' };
const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function amountsIn(reply: string) {
  return [...reply.matchAll(moneyToken)].filter(match => {
    const before = reply.slice(0, match.index);
    const after = reply.slice(match.index + match[0].length);
    const precedingWord = /\b([a-z]+)\s*$/i.exec(before)?.[1]?.toLowerCase() ?? '';
    if (/^(?:19|20|21)\d{2}$/.test(match[0].trim()) && (precedingWord === 'by' || monthNames.includes(precedingWord.slice(0, 3)))) return false;
    if (/^\s*(?:months?\b|years?\b|weeks?\b|days?\b|%|[-–/]\s*\d|(?:a|per|each|every)\s+(?:day|week|year)\b)/i.test(after)) return false;
    return !/(?:\d[-/]|\b(?:weekly|daily|annually|yearly))\s*$/i.test(before);
  });
}

export function parsePlanAmount(amount: string, currency: string, allowZero = false) {
  const match = /^\s*([^\d\s-]*?)\s*(\d[\d,]*)(?:\.(\d+))?(?:\s*([a-z]+))?\s*$/i.exec(amount);
  if (!match) return undefined;
  const [, symbol, grouped, fraction = '', suffix] = match;
  const marker = symbol.toUpperCase();
  if (marker && (symbolCodes[marker] ?? (isSupportedCurrency(marker) ? marker : symbol === currencySymbol(currency) ? currency : undefined)) !== currency) return undefined;
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})$/.test(grouped)) return undefined;
  const multiplier = suffix ? suffixMultipliers[suffix.toLowerCase()] : 1;
  if (!multiplier || grouped.length + fraction.length > 30) return undefined;
  const numerator = BigInt(grouped.replaceAll(',', '') + fraction) * BigInt(multiplier * minorUnitScale(currency));
  const divisor = BigInt(10) ** BigInt(fraction.length);
  const result = numerator / divisor;
  return numerator % divisor || result > BigInt(MAX_MONEY) || (!allowZero && !result) ? undefined : Number(result);
}

const durationWords = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
function goalDeadline(reply: string, month: string) {
  const exact = /\b(?:by\s+)?(\d{4}-\d{2})(?![\d-])\b/i.exec(reply)?.[1];
  if (exact && validDate(`${exact}-01`) && exact >= month) return exact;
  const named = /\bby\s+([a-z]{3,9})\s+(\d{4})\b/i.exec(reply);
  if (named) {
    const index = monthNames.indexOf(named[1].slice(0, 3).toLowerCase());
    const date = `${named[2]}-${String(index + 1).padStart(2, '0')}`;
    if (validDate(`${date}-01`) && date >= month) return date;
  }
  const duration = /\b(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(month|year)s?\b/i.exec(reply);
  if (duration) {
    const count = /^\d+$/.test(duration[1]) ? Number(duration[1]) : durationWords.indexOf(duration[1].toLowerCase());
    const months = count * (duration[2].toLowerCase() === 'year' ? 12 : 1);
    if (months > 0 && months <= 600) return shiftMonth(month, months - 1);
  }
}

function cleanGoalName(name: string) {
  const result = name.trim().replace(/^(?:a|an|the|my)\s+/i, '').trim();
  return result && result.length <= 100 && /\p{L}/u.test(result) ? result.charAt(0).toUpperCase() + result.slice(1) : undefined;
}

function guidedSignals(reply: string, question: PlanQuestion): ReplySignals {
  const goal = /\b(?:sav(?:e|ing)(?:\s+up)?(?:\s+(?:[₹$€£]\s*)?\d[\d.,]*(?:\s*(?:k|lakh|thousand))?)?\s+for|(?:want to|goal is to)\s+buy|saving goal is)\s+([^.,!?;\r\n]+?)(?=\s+(?:in|by|over|that|which|and|but|with|to cost)\b|[.,!?;\r\n]|$)/i.exec(reply)?.[1];
  const priority = goal || /\b(?:saving goal|emergency fund|save up|save for)\b/i.test(reply) ? 'saving'
    : /\b(?:bills?|subscriptions?|recurring)\b/i.test(reply) ? 'bills'
    : /\b(?:transactions?|categori[sz]\w*|understand|where.{0,20}go(?:ing|es)?)\b/i.test(reply) ? 'transactions'
    : /\b(?:sav(?:e|ing|ings)|savings|goal)\b/i.test(reply) ? 'saving'
    : /\b(?:budget\w*|spend\w*|plan|overspend\w*)\b/i.test(reply) ? 'budget' : undefined;
  const amounts = amountsIn(reply);
  const fromCue = (cue: RegExp) => amounts.find(({ index }) => cue.test(reply.slice(Math.max(0, index - 35), index)))?.[0].trim();
  const incomeLiteral = fromCue(/\b(?:earn|income|salary|take home|paid(?!\s+for)|make)\b[^\d;.!?]*$/i)
    ?? (question === 'income' && !/\b(?:spent|spend|paid for|cost|goal)\b/i.test(reply) ? amounts[0]?.[0].trim() : undefined);
  const statedTarget = fromCue(/\b(?:save|saving|target|goal|costs?)\b(?:(?!\b(?:income|salary|earn|per)\b)[^\d;.!?])*$/i);
  const targetLiteral = question === 'target' && !/\b(?:already|have)\s+saved\b/i.test(reply)
    ? statedTarget ?? amounts[0]?.[0].trim() : statedTarget === incomeLiteral ? undefined : statedTarget;
  const incomeMode = incomeLiteral ? 'entered' : /\b(?:varies|variable|irregular|freelance|fluctuat\w*)\b/i.test(reply) ? 'variable'
    : /\b(?:recorded income|use my ledger|use the recorded|salary every month)\b/i.test(reply) ? 'recorded' : undefined;
  const protectedPart = reply.match(/\b(?:protect|prioriti[sz]e|keep|essential|can(?:not|['’]t) cut|do not cut|don['’]t cut)\b\s+(.+)/i)?.[1] ?? (question === 'protect' ? reply : '');
  const protectedCategories = Object.keys(categoryWords).filter(category => categoryWords[category].test(protectedPart));
  const defaultProtection = question === 'protect' && /\b(?:essentials only|nothing specific|none|no preference|keep the basics)\b/i.test(reply);
  return { priority, incomeMode, monthlyIncome: incomeLiteral, goalTarget: targetLiteral,
    goalName: goal ?? (question === 'goal' && reply.trim().split(/\s+/).length <= 8 && !amounts.length ? reply : undefined),
    ...(protectedCategories.length || defaultProtection ? { protectedCategories } : {}),
  };
}

export function interpretPlanReply(reply: string, question: PlanQuestion, profile: PlanProfile, currency: string, month: string, modelSignals?: unknown): PlanProfile {
  const local = guidedSignals(reply, question);
  const ai = modelSignals && typeof modelSignals === 'object' && !Array.isArray(modelSignals) ? modelSignals as Record<string, unknown> : {};
  const grounded = amountsIn(reply).map(entry => entry[0].trim());
  const amount = (fallback: unknown, proposed: unknown, allowZero: boolean) => {
    for (const value of [proposed, fallback]) {
      if (typeof value !== 'string' || !grounded.includes(value.trim())) continue;
      const parsed = parsePlanAmount(value, currency, allowZero);
      if (parsed !== undefined) return parsed;
    }
  };
  const next = { ...profile };
  const priority = PLAN_PRIORITIES.find(item => item === ai.priority) ?? local.priority;
  if (priority && (!profile.priority || question === 'priority')) next.priority = priority;
  const name = typeof ai.goalName === 'string' && reply.toLowerCase().includes(ai.goalName.trim().toLowerCase()) ? ai.goalName : local.goalName;
  const goalName = name && cleanGoalName(name);
  if (goalName) {
    if (profile.goalName && goalName.toLowerCase() !== profile.goalName.toLowerCase()) { delete next.goalTarget; delete next.goalMonth; }
    next.goalName = goalName;
  }
  const incomeValue = amount(local.monthlyIncome, ai.monthlyIncome, true);
  const incomeMode = PLAN_INCOME_MODES.find(item => item === ai.incomeMode) ?? local.incomeMode;
  if (incomeValue !== undefined) { next.incomeMode = 'entered'; next.monthlyIncome = incomeValue; }
  else if (incomeMode && incomeMode !== 'entered') { next.incomeMode = incomeMode; delete next.monthlyIncome; }
  const target = amount(local.goalTarget, ai.goalTarget, false);
  if (target !== undefined) next.goalTarget = target;
  const deadline = (next.goalName || next.priority === 'saving' || question === 'target') ? goalDeadline(reply, month) : undefined;
  if (deadline) next.goalMonth = deadline;
  const aiProtect = Array.isArray(ai.protectedCategories) ? SPENDING_CATEGORIES.filter(category => (ai.protectedCategories as unknown[]).includes(category)) : [];
  if (local.protectedCategories || aiProtect.length) next.protectedCategories = [...new Set([...(question === 'protect' ? [] : next.protectedCategories ?? []), ...(local.protectedCategories ?? []), ...aiProtect])];
  return next;
}

export const chatLookups = ['spending', 'income', 'balance', 'budgets', 'bills', 'goals', 'affordability', 'compare'] as const;
export type ChatLookup = typeof chatLookups[number];

export type FinanceChatReply = {
  answer: string | null;
  reason?: 'unavailable';
  purpose?: string;
  lookup?: ChatLookup;
  detail?: string;
};

const polite = /^(?:(?:hi|hey)[,!.]?\s+)?(?:(?:please|can you|could you|would you|help me)\s+)+/i;
const monthlyScope = '(?:my money|(?:my |the |this |next )?month|(?:my |our |the |a |an |some )?(?:monthly |household |personal |category )?budgets?|(?:my |our |the )?(?:monthly |household )?finances)';
const monthlyRequest = new RegExp('^(?:plan|build|make|draft|create|set up|suggest|recommend)\\s+(?:out\\s+)?' + monthlyScope + '(?:\\s+for\\s+(?:this|next)\\s+month)?[.!?]*$', 'i');
const standalonePlan = /^(?:(?:start|create|build|make|draft)\s+(?:a |my |another |the )?)?(?:new |monthly |money |budget |financial )?plan[.!?]*$/i;
const savingsIntake = /^(?:(?:i (?:want|need|would like) to|let’s|let's)\s+)?save\s+for\s+\p{L}/iu;

export function startsMoneyPlan(message: string) {
  const text = message.trim().replace(polite, '');
  return monthlyRequest.test(text) || standalonePlan.test(text) || savingsIntake.test(text);
}

export function isChatQuestion(message: string) {
  const text = message.trim().replace(polite, '');
  return /^(?:how|what|where|which|when|why|show|check|review|compare|do i|can i|did i|tell me|am i|are my|is my|any bills|explain|and|what if|teach me|should i|could i|would i)\b/i.test(text)
    || /\?\s*$/.test(text) && !/^(?:add|log|record|create|set|update|change|track|schedule)\b/i.test(text);
}

export function isGeneralFinanceQuestion(message: string) {
  const text = message.trim().replace(polite, '');
  const coaching = /\b(?:how (?:can|could|do|should) (?:i|we) (?:better )?(?:manage|budget|plan|handle|stay|stick|build|organize|prioriti[sz]e)|what should (?:i|we) do|best way to|(?:advice|tips|ideas|strateg(?:y|ies)) (?:for|to|on|about)|give me (?:advice|tips|ideas))\b/i;
  return coaching.test(text) || (/^(?:what (?:is|are|does)|how (?:does|do)|explain|define|teach me)\b/i.test(text)
    && !/\b(?:my|our|me|i|this month|last month|today|yesterday)\b/i.test(text.replace(/\b(?:teach|tell|give) me\b/gi, '')));
}

export function isFinanceFollowUp(message: string) {
  return /^(?:and\b|what about\b|how about\b|why\b|compare that\b|instead\b|(?:this|last|next)\s+(?:month|week)\b)/i.test(message);
}

export function isPurposeBudgetReply(message: string) {
  const text = message.trim().replace(polite, '');
  return /^(?:(?:about|around|roughly|at most|up to)\s+)?(?:(?:[A-Z]{3}|rs\.?)\s*)?[\p{Sc}\d]/iu.test(text)
    || /^(?:by|before|in|within|next|this|reserve|allocate|set aside|earmark)\b/i.test(text)
    || /^(?:today|tomorrow|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{4})[.!?]?$/i.test(text)
    || /^how about\s+(?:a |an )?[\p{Sc}\d].*\b(?:cap|budget|limit)\b/iu.test(text)
    || /^(?:what if (?:i|we) )?(?:(?:i|we) (?:can spend|want to spend|have at most|can put aside)|(?:make|keep|cap|change|set) (?:it|this|the (?:budget|cap|limit))|(?:(?:my|the|our|total) )?(?:budget|cap|spending limit|total) (?:is|of|should be|would be))\b/i.test(text)
    || /^.{1,65}\s+(?:(?:will|would)\s+cost|costs?|(?:is|are) quoted at)\s+/i.test(text);
}

export function typedSpan(candidate: unknown, message: string, max = 160): string | undefined {
  if (typeof candidate !== 'string' || candidate.length > max || /[\r\n\t]/.test(candidate)) return;
  const value = candidate.trim().replace(/\s+/g, ' ');
  if (!value || !/[\p{L}\p{N}]/u.test(value)) return;
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?<![\\p{L}\\p{N}])' + escaped + '(?![\\p{L}\\p{N}])', 'iu')
    .exec(message.trim().replace(/\s+/g, ' '))?.[0];
}

export function lookupPrompt(lookup: unknown, detail: unknown, original: string): string | undefined {
  const scope = typedSpan(detail, original);
  if (typeof detail === 'string' && !scope) return;
  switch (lookup) {
    case 'spending': return 'How much did I spend ' + (scope ?? 'this month') + '?';
    case 'income': return 'How much income did I record ' + (scope ?? 'this month') + '?';
    case 'balance': return 'What is my balance ' + (scope ?? 'today') + '?';
    case 'budgets': return 'How much is left in my budgets ' + (scope ?? 'this month') + '?';
    case 'bills': return 'Which bills are due ' + (scope ?? 'this month') + '?';
    case 'goals': return 'How are my savings goals progressing ' + (scope ?? '') + '?';
    case 'affordability': return scope ? 'Can I afford ' + scope + '?' : undefined;
    case 'compare': return 'Compare my spending ' + (scope ?? 'this month vs last month');
  }
}

export function guidedFinanceReply(message: string): string {
  if (/\b(?:freelanc\w*|irregular|variable|inconsistent|unpredictable|invoices?)\b/i.test(message) && /\b(?:income|budget|cash flow|freelanc\w*)\b/i.test(message)) {
    return 'Start with your low-income month. List the essentials and bills it needs to cover, then decide how much to set aside from higher-income months. What’s your conservative monthly take-home, and what do your essential bills add up to?';
  }
  if (/\b(?:tax|investing|stocks?|funds?|insurance|credit score)\b/i.test(message)) {
    return 'I can help you organize what this would cost, compare assumptions, and see how it fits your budget. Which decision are you weighing, and what figures or options do you already have?';
  }
  if (/\b(?:debt|loan|credit card|repay|payoff|apr|emi)\b/i.test(message)) {
    return 'Let’s estimate the payoff. What balance, annual interest rate and monthly payment should I use? If you have several debts, start with one.';
  }
  if (/\b(?:emergency|save|savings?|goal|fund|retir\w*)\b/i.test(message)) {
    return 'Let’s work backward from the goal. What amount are you targeting, how much is already set aside, and when do you want to reach it?';
  }
  if (/\b(?:afford|price|cost|buy|purchase|plan|budget|cash ?flow|spend\w*)\b/i.test(message)) {
    return 'What outcome are you planning for, and what’s your biggest constraint: the total cost, a deadline, or how much you can put aside each month?';
  }
  if (/\b(?:bills?|subscriptions?|payments?|renew\w*|income)\b/i.test(message)) {
    return 'Which payment or income source should we look at? A name and the period you care about help me check the right entries.';
  }
  return 'What money decision are you trying to make? Tell me a goal, purchase, bill, or period you want to look at, and I’ll help you work through it.';
}

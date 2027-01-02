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
  if (/\b(?:stay|stick|keep)\s+(?:under|within|to)\s+(?:my|our|the)\b[^?!.]{0,40}\bbudgets?\b/i.test(text)) return false;
  const coaching = /\b(?:how (?:can|could|do|should) (?:i|we) (?:better )?(?:manage|budget|plan|handle|stay|stick|build|organize|prioriti[sz]e)|what should (?:i|we) do|best way to|(?:advice|tips|ideas|strateg(?:y|ies)) (?:for|to|on|about)|give me (?:advice|tips|ideas))\b/i;
  return coaching.test(text) || (/^(?:what (?:is|are|does)|how (?:does|do)|explain|define|teach me)\b/i.test(text)
    && !/\b(?:my|our|me|i|this month|last month|today|yesterday)\b/i.test(text.replace(/\b(?:teach|tell|give) me\b/gi, '')));
}

export function isFinanceFollowUp(message: string) {
  return /^(?:and\b|what about\b|how about\b|why\b|compare that\b|instead\b|(?:this|last|next)\s+(?:month|week)\b)/i.test(message);
}

const purposeTiming = /^(?:(?:by|before|in|within|around|on)\s+)?(?:today|tomorrow|(?:this|next)\s+(?:week(?:end)?|month|year|spring|summer|fall|autumn|winter)|(?:\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:days?|weeks?|months?|years?)(?:\s+from now)?|\d{4}-\d{1,2}(?:-\d{1,2})?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:\.?\s+\d{1,4}(?:st|nd|rd|th)?(?:,?\s+\d{4})?)?)[.!?]?$/i;
const amountHead = /^(?:(?:a |an )?(?:just|only|about|around|roughly|at most|up to|under|approximately)\s+|a |an )*(?:[+\-−–—(]+\s*)?(?:(?:[a-z]{3}|rs\.?)\s*)?(?:[\p{Sc}\d]|[.,](?=\d)|∞|nan\b|infinity\b|half\s+(?:an?\s+)?(?:lakh|thousand|million)\b)/iu;
const capTerms = /^(?:(?:my|our|the|this|a|an)\s+)?(?:([\p{L}'’-]+(?:\s+[\p{L}'’-]+){0,4}?)\s+)?(?:budget|cap|(?:spending )?limit|total)\s*(?:(?:is|of|should be|would be|will be|could be|comes to|at|to|from)\s+|[:=]\s*|(?=[\p{Sc}\d]))(.*)$/iu;
const budgetCommand = /^(?:(?:we|i)\s+)?(?:make|keep|cap|adjust|change|set|switch|lower|drop|cut|reduce|raise|increase|revise)\s+(?:(?:it|this|that)\s+|(?:(?:our|my|the|this)\s+)?(?:(?:trip|travel|vacation|holiday|one-off|one-time|event|purchase)\s+)?(?:budget|cap|limit|total)\s+)(?:back\s+)?(?:down\s+|up\s+)?(?:to\s+|from\s+|by\s+)?(.*)$/i;

export function isPurposeBudgetReply(message: string, purpose?: string) {
  const text = message.trim().replace(polite, '');
  const spoken = text
    .replace(/^(?:what if|how about|what about|suppose|say|instead,?)\s+/i, '')
    .replace(/^(?:if\s+|let['’]s\s+(?:say\s+)?)/i, '');

  if (purposeTiming.test(text) || /^(?:please\s+)?(?:reserve|allocate|set aside|earmark)\b/i.test(text)) return true;
  const scopedScenario = /^(?:can|could|would)\s+(?:i|we)\s+(?:do|take|make|afford|manage|pull off)\s+(.{1,70}?)\s+(?:on|for|under|within|with)\s+(.+)$/i.exec(text);
  if (scopedScenario && purpose) {
    const subject = scopedScenario[1].toLowerCase().replace(/^(?:this|that|the|my|our)\s+/i, '');
    const knownScope = subject === 'it' || purpose.toLowerCase().includes(subject)
      || /^(?:trip|travel|vacation|holiday)$/.test(subject) && /\b(?:trip|travel|vacation|holiday)\b/i.test(purpose);
    if (knownScope) return amountHead.test(scopedScenario[2]);
  }
  if (/^(?:compare|show|review|what did|what is left|which|how much did|have i|can i afford|is it realistic)\b/i.test(text)) return false;
  const command = budgetCommand.exec(spoken)?.[1];
  if (command !== undefined) return amountHead.test(command);
  const cap = capTerms.exec(spoken);
  if (cap) {
    const scope = cap[1]?.toLowerCase();
    if (scope && scope !== 'total') {
      const ledgerScope = /\b(?:monthly|weekly|daily|annual|recurring|household|food|groceries|category|income)\b/i.test(scope);
      const generic = /^(?:one-off|one-time|overall|current|spending)$/i.test(scope);
      const words: string[] = purpose?.toLowerCase().match(/[\p{L}'’-]+/gu) ?? [];
      const belongs = scope.split(/\s+/).every(word => words.includes(word))
        || scope === 'travel' && /\b(?:travel|trip|vacation|holiday)\b/i.test(purpose ?? '');
      if (ledgerScope || !generic && !belongs) return false;
    }
    return amountHead.test(cap[2]);
  }
  const statement = /^(?:i|we)\s+(?:can spend|want to spend|have at most|can put aside)\s+(.*)$/i.exec(spoken)?.[1];
  if (statement) return amountHead.test(statement);
  const returning = /^(?:(?:go |put it |take it )?back to|return (?:it )?to|from)\s+(.+)$/i.exec(spoken)?.[1];
  if (returning) return amountHead.test(returning);
  if (/^.{1,65}\s+(?:(?:will|would)\s+cost|costs?|(?:is|are) quoted at)\s+/i.test(text) && !isChatQuestion(text)) return true;
  // A short monetary fragment is a cap. A date or a count used as the subject of a new question is not.
  return amountHead.test(spoken) && !/\b(?:was my|did i|for groceries|for food|for rent|in transactions|was due|on bills)\b/i.test(spoken);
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

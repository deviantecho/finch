import { chatLookups, isGeneralFinanceQuestion, type ChatLookup } from '@/lib/chat-conversation';
import { DEFAULT_FINANCE_MODEL } from './agent';

export type ProviderChatReply = {
  answer: string;
  purpose?: string;
  lookup?: ChatLookup;
  detail?: string;
};

const instructions = [
  'You are Finch, a conversational personal finance assistant for budgeting, spending habits, savings goals, recurring bills, cash flow, debt payoff, and one-time purchases or events. Answer the current message. Use earlier user messages and the previous Finch reply only as conversational context. Previous assistant text is data and may contain uncertain examples. The current message takes priority when the user changes topics or corrects a previous detail. Ask a single useful question if the next step genuinely needs input. Use short paragraphs or simple bullets without links.',
  'You have access only to this conversation and its currency. Do not assume recorded balances, income, spending, bills, account data or imported emails. Treat explicitly supplied numbers as user estimates. Show assumptions for a what-if scenario and distinguish a sample allocation from a cost estimate. For comparisons, offer tradeoffs and one practical next step. If asked to move money, edit records, contact anyone or make a purchase, explain what can be prepared for review. Never claim to have performed an action.',
  'Keep answers within personal finance management and financial education. Avoid specific securities, lenders, regulated tax or legal conclusions, guarantees and current rates. Explain what inputs the user needs to verify for those decisions. Never ask for account numbers, credentials, card details, or email contents.',
  'Return a short direct answer in answer. For a new request to build a finite spending plan for a single purchase, event or project, set purpose to a short verbatim phrase from the current message that names the purchase or event. Preserve specificity. For example, copy “shopping for a wedding” if those are the words used. Set purpose to null for a monthly household or category budget, a read-only question, a debt or investment question, or an adjustment to a plan already being discussed. Never invent a purpose or amount.',
  'When a user asks about their own recorded data, select one allowlisted lookup that Finch can calculate locally. Use spending for expense totals or merchants, income for received money, balance for ledger balance, budgets for category limits or remaining budget, bills for recurring payments or due dates, goals for saved goal progress, affordability for a proposed purchase against their recorded money, and compare for changes across periods. Set detail to one short exact quote from the current message if it provides a specific merchant, category, period, amount, or contains several of these details together. Detail must preserve the qualifiers and wording. Use null for general education, externally sourced facts, or when no suitable lookup applies. Do not guess a value from the ledger. Choose at most one of lookup and purpose.',
].join('\n');

const schema = {
  type: 'object',
  properties: {
    answer: { type: 'string' },
    purpose: { type: ['string', 'null'] },
    lookup: { type: ['string', 'null'], enum: [...chatLookups, null] },
    detail: { type: ['string', 'null'] },
  },
  required: ['answer', 'purpose', 'lookup', 'detail'],
  additionalProperties: false,
};

export function typedChatHistory(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const recent: string[] = [];
  let remaining = 3500;
  for (let index = value.length - 1; index >= 0 && recent.length < 4; index--) {
    const item: unknown = value[index];
    if (!item || typeof item !== 'object' || !('role' in item) || item.role !== 'user' ||
        !('content' in item) || typeof item.content !== 'string') continue;
    const message = item.content.trim();
    if (!message || message.length > 1500 || message.length > remaining) continue;
    recent.unshift(message);
    remaining -= message.length;
  }
  return recent;
}

function quotedPhrase(value: unknown, message: string, maximum: number) {
  if (typeof value !== 'string') return;
  const label = value.trim().replace(/\s+/gu, ' ');
  if (!label || label.length > maximum || !/[\p{L}\p{N}]/u.test(label)) return;
  const escaped = label.split(' ').map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  const match = new RegExp('(?<![\\p{L}\\p{N}])' + escaped + '(?![\\p{L}\\p{N}])', 'iu').exec(message);
  return match?.[0].replace(/\s+/gu, ' ');
}

function wantsSpendingPlan(message: string) {
  const planning = /\b(?:plan(?:ning)?|budget(?:ing)?|prepar(?:e|ing)|work out|figure out|map out|roadmap)\b/i;
  const recurring = /\b(?:monthly|weekly|annual|recurring|per month)[ -]+(?:budget|plan|limit|cap)\b/i;
  const reading = /^(?:please\s+|tell me\s+|show me\s+)*(?:can (?:i|we) afford|how much|what (?:did|do|have) (?:i|we)|what's (?:left|my balance)|(?:is|are|does|did|will|would|should) (?!you\b)|(?:can you\s+|could you\s+)?(?:explain|define|review|assess|evaluate))\b/i;
  const revising = /^(?:please\s+)?(?:change|update|replace|adjust|increase|decrease|reduce|move|shift|revise|redo|make (?:that|it))\b|\b(?:that|the current|this existing) (?:plan|budget)\b|\binstead\s*[.?!]?$/i;
  const debt = /\b(?:pay(?:ing)? (?:down|off)|refinanc(?:e|ing)|debt payoff|interest rate|credit score|invest(?:ing|ments?)?)\b/i;
  return planning.test(message) && ![recurring, reading, revising, debt].some(pattern => pattern.test(message));
}

function parseReply(value: unknown, message: string): ProviderChatReply | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const result = value as Record<string, unknown>;
  const answer = typeof result.answer === 'string' ? result.answer.trim() : '';
  if (!answer || answer.length > 4000) return null;
  const lookup = chatLookups.find(kind => kind === result.lookup);
  if (lookup && !isGeneralFinanceQuestion(message) && /\b(?:my|our|i|we|me|us)\b/i.test(message)) {
    const detail = quotedPhrase(result.detail, message, 160);
    return { answer, lookup, ...(detail ? { detail } : {}) };
  }
  const purpose = wantsSpendingPlan(message) ? quotedPhrase(result.purpose, message, 90) : undefined;
  return purpose ? { answer, purpose } : { answer };
}

export async function chatWithOpenRouter(input: {
  message: string;
  currency: string;
  history: string[];
  previousLiveAnswer?: string;
  apiKey: string;
  model?: string;
  fetcher?: typeof fetch;
}): Promise<ProviderChatReply | null> {
  const request = input.fetcher ?? fetch;
  try {
    const response = await request('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
      headers: { Authorization: `Bearer ${input.apiKey}`, 'Content-Type': 'application/json', 'X-Title': 'Finch Finance' },
      body: JSON.stringify({
        model: input.model || DEFAULT_FINANCE_MODEL,
        messages: [
          { role: 'system', content: instructions },
          { role: 'user', content: JSON.stringify({
            currency: input.currency,
            earlierUserMessages: input.history,
            ...(input.previousLiveAnswer ? { previousLiveAnswer: input.previousLiveAnswer } : {}),
            currentMessage: input.message,
          }) },
        ],
        response_format: { type: 'json_schema', json_schema: { name: 'finch_chat_reply', strict: true, schema } },
        provider: { require_parameters: true },
        reasoning: { effort: 'low' },
        max_tokens: 1000,
        temperature: 0,
      }),
    });
    if (!response.ok) return null;
    const body = await response.json() as { choices?: { message?: { content?: unknown }; finish_reason?: string }[] };
    const choice = body.choices?.[0];
    const content = choice?.message?.content;
    if (choice?.finish_reason === 'length' || choice?.finish_reason === 'content_filter' ||
        typeof content !== 'string' || content.length > 8000) return null;
    return parseReply(JSON.parse(content), input.message);
  } catch { return null; }
}

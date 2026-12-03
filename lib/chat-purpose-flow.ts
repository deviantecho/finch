import { isPurposeBudgetReply } from './chat-conversation';
import { advancePurposeBudget, type PurposeBudget } from './chat-purpose';
import { applyPurposeEvidence, assessPurposeFeasibility, isPurposeFeasibilityQuestion, isTravelPurpose, nextTripIntakeField } from './purpose-feasibility';
import { isBareTripIntakeNumber } from './trip-intake';

type PurposeTurn = { updated: PurposeBudget } | { check: true; reply?: string };

function namedCapClause(message: string, purpose: string) {
  return message.split(/[;!?\n]+|,(?!\d)|\.(?=\s|$)/).find(clause => {
    const explicitCap = /\b(?:cap|budget|limit)\s*(?:(?:is|of|at|under|up to|capped at)\s+|[:=]\s*)[\p{Sc}\d]/iu;
    return explicitCap.test(clause) || /^\s*(?:my |our |the )?(?:cap|budget|limit)\b/i.test(clause) && isPurposeBudgetReply(clause, purpose);
  });
}

/** Keep an initial quote separate from the cap, even when both arrive in one message. */
export function withOpeningCostEvidence(draft: PurposeBudget, message: string): PurposeBudget {
  const recorded = applyPurposeEvidence({ purpose: draft.purpose, currency: draft.currency, timing: draft.timing }, message, { opening: true });
  if (!recorded) return draft;
  if (!recorded.evidence?.costs && !recorded.evidence?.issue) return { ...draft, timing: recorded.timing, evidence: recorded.evidence };
  const cap = namedCapClause(message, draft.purpose);
  return cap ? advancePurposeBudget(recorded, cap) : recorded;
}

/** Route a follow-up before starting another plan or reading the ledger. */
export function activePurposeTurn(draft: PurposeBudget, message: string): PurposeTurn | undefined {
  const evidence = applyPurposeEvidence(draft, message);
  if (evidence && isTravelPurpose(draft.purpose)) {
    const cap = namedCapClause(message, draft.purpose);
    if (cap) return { updated: advancePurposeBudget(evidence, cap) };
    const detailsOnly = evidence.evidence?.costs === draft.evidence?.costs && !evidence.evidence?.issue;
    const moneyBeforeDetails = /^(?:(?:about|around|roughly|up to)\s+)?(?:\p{Sc}\s*|(?:[A-Z]{3}|[Rr][Ss]\.?)\s*)\d|^\d[\d,.]*\s*(?:k|lakh|thousand|million)\b/iu;
    if (detailsOnly && moneyBeforeDetails.test(message.trim()) && isPurposeBudgetReply(message, draft.purpose)) {
      return { updated: advancePurposeBudget(evidence, message) };
    }
    return { updated: evidence };
  }
  if (isTravelPurpose(draft.purpose) && draft.total !== undefined) {
    const field = nextTripIntakeField(draft);
    if ((field === 'travelers' || field === 'duration') && /^[+\-−]?\d+(?:\.\d+)?[.!]?$/.test(message.trim())) {
      return { check: true, reply: field === 'travelers'
        ? 'Give me a whole number of travelers. If you meant to change the budget, say “cap” with the new amount.'
        : 'Give me the length in days or nights. If you meant to change the budget, say “cap” with the new amount.' };
    }
    if (isBareTripIntakeNumber(message)) return { check: true };
    const tripCostQuestion = /^(?:how much (?:would|will|does) (?:this|that|the|my|our) (?:trip|holiday|vacation) cost|what (?:would|will) (?:this|that|the|my|our) (?:trip|holiday|vacation) cost|do (?:i|we) have enough for (?:this|that|the) trip)[.!?]?$/i;
    if (tripCostQuestion.test(message.trim())) return { check: true };
    const missingPrice = /^(?:(?:i |we )?(?:don['’]t know|haven['’]t checked|have no) (?:the )?(?:flight |stay |hotel |ticket )?(?:costs?|prices?|quotes?)(?: yet)?|no quotes?(?: yet)?|no idea(?: yet)?)[.!?]?$/i;
    if (missingPrice.test(message.trim()) && assessPurposeFeasibility(draft).nextQuote) {
      return { check: true, reply: 'Start with a round-trip price for everyone and a total for the whole stay. If either is covered, tell me which. I’ll keep your budget while you check.' };
    }
  }
  if (evidence && (evidence.evidence?.costs !== draft.evidence?.costs || evidence.evidence?.issue)) return { updated: evidence };
  const next = evidence ?? draft;
  if (isPurposeBudgetReply(message, draft.purpose)) {
    const updated = advancePurposeBudget(next, message);
    return JSON.stringify(draft) === JSON.stringify(updated) ? { check: true } : { updated };
  }
  if (evidence) return { updated: evidence };
  if (isPurposeFeasibilityQuestion(message)) return { check: true };
}

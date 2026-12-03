import { isPurposeBudgetReply } from './chat-conversation';
import { advancePurposeBudget, type PurposeBudget } from './chat-purpose';
import { applyPurposeEvidence, isPurposeFeasibilityQuestion } from './purpose-feasibility';

type PurposeTurn = { updated: PurposeBudget } | { check: true };

/** Keep an initial quote separate from the cap, even when both arrive in one message. */
export function withOpeningCostEvidence(draft: PurposeBudget, message: string): PurposeBudget {
  const recorded = applyPurposeEvidence({ purpose: draft.purpose, currency: draft.currency }, message);
  if (!recorded) return draft;
  if (!recorded.evidence?.costs && !recorded.evidence?.issue) return { ...draft, evidence: recorded.evidence };

  const capClause = message.split(/[;!?\n]+|,(?!\d)|\.(?=\s|$)/).find(clause => {
    const explicitCap = /\b(?:cap|budget|limit)\s*(?:(?:is|of|at|under|up to|capped at)\s+|[:=]\s*)[\p{Sc}\d]/iu;
    return explicitCap.test(clause) || /^\s*(?:my |our |the )?(?:cap|budget|limit)\b/i.test(clause) && isPurposeBudgetReply(clause, draft.purpose);
  });
  const enriched = { ...recorded, timing: draft.timing };
  return capClause ? advancePurposeBudget(enriched, capClause) : enriched;
}

/** Route a follow-up before starting another plan or reading the ledger. */
export function activePurposeTurn(draft: PurposeBudget, message: string): PurposeTurn | undefined {
  const evidence = applyPurposeEvidence(draft, message);
  if (evidence && (evidence.evidence?.costs !== draft.evidence?.costs || evidence.evidence?.issue)) return { updated: evidence };
  const next = evidence ?? draft;
  if (isPurposeBudgetReply(message, draft.purpose)) {
    const updated = advancePurposeBudget(next, message);
    return JSON.stringify(draft) === JSON.stringify(updated) ? { check: true } : { updated };
  }
  if (evidence) return { updated: evidence };
  if (isPurposeFeasibilityQuestion(message)) return { check: true };
}

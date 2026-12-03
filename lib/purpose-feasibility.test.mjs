import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    if (['./chat-purpose', './finance', './money-plan', './plan-intake'].includes(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});

const { applyPurposeEvidence, assessPurposeFeasibility, isPurposeFeasibilityQuestion } = await import('./purpose-feasibility.ts');
const { advancePurposeBudget } = await import('./chat-purpose.ts');
const trip = { purpose: 'Switzerland for a trip', currency: 'INR', total: 3_000_000 };

test('a Switzerland cap is a target, not evidence of what the trip costs', () => {
  const result = assessPurposeFeasibility(trip);
  assert.equal(result.status, 'needs-costs');
  assert.equal(result.label, 'Cost check needed');
  assert.equal(result.showIllustrativeSplit, false);
  assert.equal(result.allowGoalSave, true);
  assert.deepEqual(result.lines, []);
  assert.match(result.nextQuestion, /leaving from.*traveling.*days or nights.*travelers.*cap needs to cover/i);
  const details = applyPurposeEvidence(trip, 'From Delhi for 5 nights, 2 adults, all-in');
  assert.equal(details.total, trip.total);
  assert.equal(details.evidence.origin, 'Delhi');
  assert.equal(details.evidence.duration, '5 nights');
  assert.equal(details.evidence.travelers, 2);
  assert.deepEqual(details.evidence.scope, {});
});

test('rejects an over-cap trip using only the reported flight total, then recalculates on a revised quote', () => {
  const high = applyPurposeEvidence(trip, 'Flights cost ₹42,000');
  const over = assessPurposeFeasibility(high);
  assert.equal(over.status, 'over');
  assert.equal(over.allowGoalSave, false);
  assert.equal(over.remaining, -1_200_000);
  assert.match(over.detail, /exceed.*₹12,000.*before the remaining costs/i);
  const revised = applyPurposeEvidence(high, 'Flights cost ₹12,000');
  const partial = assessPurposeFeasibility(revised);
  assert.equal(partial.status, 'partial');
  assert.equal(partial.knownCost, 1_200_000);
  assert.equal(partial.remaining, 1_800_000);
  assert.equal(partial.lines.length, 1);
  assert.equal(partial.showIllustrativeSplit, false);
});

test('accepts itemized known costs and explicit zero coverage without counting reservations', () => {
  const reserved = { ...trip, fixed: { Stay: 1_000_000 } };
  const result = assessPurposeFeasibility(applyPurposeEvidence(reserved, 'Flights cost 12,000 INR and lodging is free; meals: ₹1,500'));
  assert.equal(result.status, 'partial');
  assert.equal(result.knownCost, 1_350_000);
  assert.equal(result.remaining, 1_650_000);
  assert.deepEqual(result.lines, [
    { label: 'Getting there and back', amount: 1_200_000, covered: false },
    { label: 'Stay', amount: 0, covered: true },
    { label: 'Meals', amount: 150_000, covered: false },
  ]);
  const covered = assessPurposeFeasibility(applyPurposeEvidence(trip, 'Flights and hotel are already covered'));
  assert.equal(covered.lines.length, 2);
  assert.ok(covered.lines.every(line => line.amount === 0 && line.covered));
  assert.equal(applyPurposeEvidence(trip, 'Reserve ₹5,000 for flights'), null);
});

test('does not imply a full plan fits when priced items consume even exactly the full cap', () => {
  const result = assessPurposeFeasibility(applyPurposeEvidence(trip, 'Flights cost ₹30,000'));
  assert.equal(result.status, 'at-cap');
  assert.equal(result.remaining, 0);
  assert.equal(result.allowGoalSave, false);
  assert.match(result.detail, /no room for the remaining costs/i);
});

test('reports fit only for a complete explicit scope and distinguishes price headroom from missing items', () => {
  let scoped = applyPurposeEvidence(trip, 'The cap covers only flights and hotel');
  scoped = applyPurposeEvidence(scoped, 'Flights cost ₹18,000; Hotel is quoted at ₹7,000');
  const fits = assessPurposeFeasibility(scoped);
  assert.equal(fits.status, 'within');
  assert.equal(fits.remaining, 500_000);
  assert.equal(fits.lines.length, 2);
  assert.match(fits.detail, /scope shown.*quotes still apply/i);
  scoped = applyPurposeEvidence(scoped, 'Hotel is quoted at ₹12,000');
  assert.equal(assessPurposeFeasibility(scoped).status, 'at-cap');
  assert.equal(assessPurposeFeasibility(scoped).allowGoalSave, true);
  const excluded = applyPurposeEvidence(scoped, 'The cap excludes flights');
  assert.deepEqual(assessPurposeFeasibility(excluded).lines.map(line => line.label), ['Stay']);
  assert.equal(assessPurposeFeasibility(excluded).status, 'within');
  const reset = applyPurposeEvidence(excluded, 'It is all-in');
  assert.equal(assessPurposeFeasibility(reset).status, 'at-cap');
  assert.equal(assessPurposeFeasibility(reset).allowGoalSave, false);
});

test('can combine a cap change with duration without treating it as a quote', () => {
  const before = applyPurposeEvidence(trip, 'Flights cost ₹42,000');
  const withDuration = applyPurposeEvidence(before, '₹45k for 5 days');
  assert.equal(withDuration.evidence.costs, before.evidence.costs);
  assert.equal(withDuration.evidence.duration, '5 days');
  const revised = advancePurposeBudget(withDuration, '₹45k for 5 days');
  assert.equal(revised.total, 4_500_000);
  assert.equal(revised.evidence.duration, '5 days');
  assert.equal(assessPurposeFeasibility(revised).status, 'partial');
  const sameQuote = applyPurposeEvidence(before, 'Flights cost ₹42,000');
  assert.notEqual(sameQuote.evidence.costs, before.evidence.costs);
});

test('quote ambiguity, foreign currency, rates and unconfirmed zero cannot overwrite earlier evidence', () => {
  const initial = applyPurposeEvidence(trip, 'Flights cost ₹12,000');
  for (const message of [
    'Flights cost ₹10,000 or ₹12,000', 'Flights cost ₹14,000 and flights cost ₹16,000', 'Flights and hotel cost ₹15,000',
    'Flights cost $520', 'Flights cost 520 CHF', 'Flights cost INR 10,00', 'Flights cost ₹-100',
    'Flights cost ₹0', 'Hotel costs ₹1,200 per night', 'Hotel costs ₹1,200 each',
  ]) {
    const result = assessPurposeFeasibility(applyPurposeEvidence(initial, message));
    assert.equal(result.status, 'invalid', message);
    assert.equal(result.allowGoalSave, false, message);
    assert.deepEqual(result.lines, [{ label: 'Getting there and back', amount: 1_200_000, covered: false }], message);
  }
  assert.equal(applyPurposeEvidence(trip, 'Hotel is free cancellation'), null);
  assert.equal(applyPurposeEvidence(trip, 'Is the hotel free?'), null);
  assert.equal(applyPurposeEvidence(trip, 'Hotel is free?'), null);
});

test('never assumes coverage or a quote from negative, tentative, or partial statements', () => {
  const initial = applyPurposeEvidence(trip, 'Flights cost ₹12,000');
  for (const message of [
    "Flights aren't covered", 'Flights are not covered', 'Hotel may be free', 'Flight is not prepaid',
    'Flights are already paid, but only partially', 'Flights are already paid for, but only partially',
    'Hotels might cost ₹15,000', 'Flights cost maybe £200', 'Hotel costs ₹2,500, maybe',
  ]) {
    const draft = applyPurposeEvidence(initial, message);
    assert.equal(draft.evidence.issue, 'uncertain', message);
    assert.equal(draft.evidence.costs, initial.evidence.costs, message);
    assert.equal(assessPurposeFeasibility(draft).allowGoalSave, false, message);
  }
  const covered = applyPurposeEvidence(trip, 'Flights are covered');
  const corrected = applyPurposeEvidence(covered, "Flights aren't covered");
  assert.equal(assessPurposeFeasibility(corrected).status, 'needs-costs');
  assert.deepEqual(assessPurposeFeasibility(corrected).lines, []);
});

test('supports quoted costs for a non-travel purpose without inventing any unpaid price', () => {
  const wedding = { purpose: 'wedding shopping', currency: 'INR', total: 2_000_000 };
  assert.equal(assessPurposeFeasibility(wedding).showIllustrativeSplit, true);
  const evidence = applyPurposeEvidence(wedding, 'Outfits cost ₹18,000 and the gifts cost ₹2,500');
  const result = assessPurposeFeasibility(evidence);
  assert.equal(result.status, 'over');
  assert.equal(result.knownCost, 2_050_000);
  assert.equal(result.allowGoalSave, false);
});

test('keeps contextual feasibility separate from unrelated ledger questions', () => {
  assert.equal(isPurposeFeasibilityQuestion('Is that realistic?'), true);
  assert.equal(isPurposeFeasibilityQuestion('Can I afford this?'), true);
  assert.equal(isPurposeFeasibilityQuestion('Can I afford a new phone?'), false);
  assert.equal(isPurposeFeasibilityQuestion('What bills are due?'), false);
  assert.equal(applyPurposeEvidence(trip, 'What bills are due?'), null);
});

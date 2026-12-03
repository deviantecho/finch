import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    const siblings = ['./chat-conversation', './chat-purpose', './finance', './money-plan', './plan-intake', './purpose-feasibility', './trip-intake'];
    return next(siblings.includes(specifier) ? specifier + '.ts' : specifier, context);
  },
});

const { activePurposeTurn, withOpeningCostEvidence } = await import('./chat-purpose-flow.ts');
const { startPurposeBudget } = await import('./chat-purpose.ts');
const { assessPurposeFeasibility } = await import('./purpose-feasibility.ts');

const switzerland = 'I want to go to switzerland for a trip, help me plan the finances';
const edit = (draft, message) => {
  const result = activePurposeTurn(draft, message);
  assert.ok(result?.updated, message);
  return result.updated;
};

test('the pictured sequence revises the trip rather than starting or reading a monthly budget', () => {
  const initial = startPurposeBudget(switzerland, 'INR');
  assert.match(initial.purpose, /switzerland/i);
  assert.equal(initial.total, undefined);
  const original = edit(initial, '3 lakh');
  assert.equal(original.total, 30_000_000);
  const cheaper = edit(original, 'what if my budget is just 30k');
  assert.equal(cheaper.purpose, original.purpose);
  assert.equal(cheaper.total, 3_000_000);
  assert.equal(cheaper.previousTotal, 30_000_000);
  const check = assessPurposeFeasibility(cheaper);
  assert.equal(check.status, 'needs-costs');
  assert.equal(check.showIllustrativeSplit, false);
  assert.equal(check.nextField, 'origin');
  assert.match(check.nextQuestion, /leaving from|depart/i);
  assert.deepEqual(activePurposeTurn(cheaper, 'Is this realistic?'), { check: true });
  assert.equal(activePurposeTurn(cheaper, 'What is left in my monthly budget?'), undefined);
  assert.equal(activePurposeTurn(cheaper, 'What bills are due next month?'), undefined);
  assert.equal(activePurposeTurn(cheaper, 'Plan a budget for wedding shopping'), undefined);
});

test('explicit trip-budget phrasing keeps the destination and does not confuse dates with locations', () => {
  const trip = startPurposeBudget('Plan a trip budget for Switzerland', 'INR');
  assert.equal(trip.purpose, 'trip to Switzerland');
  assert.equal(edit(trip, 'Can I do Switzerland on 30k?').total, 3_000_000);
  const nextMonth = startPurposeBudget('Plan a trip budget for next month', 'INR');
  assert.match(nextMonth.purpose, /trip/i);
  assert.doesNotMatch(nextMonth.purpose, /\bto\b/i);
  assert.equal(nextMonth.timing, 'next month');
});

test('known quotes can disprove the cap and a corrected quote restores an evidence-based preview', () => {
  const initial = startPurposeBudget(switzerland, 'INR');
  const cap = edit(initial, '₹30k for 5 days');
  assert.equal(cap.total, 3_000_000);
  assert.equal(cap.evidence.duration, '5 days');
  const over = edit(cap, 'Flights cost ₹40,000 and hotel costs ₹10,000');
  const check = assessPurposeFeasibility(over);
  assert.equal(over.total, cap.total);
  assert.equal(check.knownCost, 5_000_000);
  assert.equal(check.remaining, -2_000_000);
  assert.equal(check.status, 'over');
  assert.equal(check.allowGoalSave, false);
  assert.equal(edit(over, 'Make the budget ₹55,000').total, 5_500_000);

  const badQuote = edit(over, 'Flights cost CHF 200');
  assert.equal(assessPurposeFeasibility(badQuote).status, 'invalid');
  assert.equal(badQuote.total, over.total);
  assert.deepEqual(badQuote.evidence.costs, over.evidence.costs);
  const corrected = edit(badQuote, 'Flights cost ₹12,000');
  assert.equal(assessPurposeFeasibility(corrected).status, 'partial');
  assert.equal(assessPurposeFeasibility(corrected).remaining, 800_000);
});

test('an opening quote is not interpreted as the spending cap', () => {
  const opening = 'Help me plan a budget for a trip to Switzerland; flights cost ₹45,000';
  const withQuote = withOpeningCostEvidence(startPurposeBudget(opening, 'INR'), opening);
  assert.equal(withQuote.total, undefined);
  assert.equal(assessPurposeFeasibility(withQuote).status, 'needs-cap');
  assert.equal(assessPurposeFeasibility(withQuote).lines[0].amount, 4_500_000);

  const capAndQuote = 'Help me plan a budget for a trip to Switzerland; flights cost ₹45,000; my cap is ₹30,000';
  const checked = withOpeningCostEvidence(startPurposeBudget(capAndQuote, 'INR'), capAndQuote);
  assert.equal(checked.total, 3_000_000);
  assert.equal(assessPurposeFeasibility(checked).remaining, -1_500_000);
});

test('the reported Malaysia details stay in the trip and prompt only for the missing length', () => {
  const initial = startPurposeBudget('plan a trip to malasiya', 'INR');
  const capped = edit(initial, '1 lakh');
  const details = edit(capped, 'delhi, in jan, 1, flight tickets going and back, stay, food, tourism');
  assert.equal(details.total, 10_000_000);
  assert.match(details.evidence.origin, /^Delhi$/i);
  assert.match(details.timing, /^Jan/i);
  assert.equal(details.evidence.travelers, 1);
  assert.match(details.evidence.scope.included.join(' '), /Meals/);
  assert.match(details.evidence.scope.included.join(' '), /Activities/);
  assert.equal(assessPurposeFeasibility(details).nextField, 'duration');
  assert.equal(activePurposeTurn(details, 'What is left in my monthly budget?'), undefined);
  const length = edit(details, '5 nights');
  assert.equal(length.evidence.duration, '5 nights');
  assert.equal(length.total, capped.total);
  assert.equal(assessPurposeFeasibility(length).nextField, undefined);
  assert.deepEqual(activePurposeTurn(length, 'What will this trip cost?'), { check: true });
  assert.match(activePurposeTurn(length, 'I haven’t checked the quotes yet').reply, /round-trip price/);
  const airfare = edit(length, '₹38k');
  assert.equal(airfare.total, capped.total);
  assert.equal(assessPurposeFeasibility(airfare).knownCost, 3_800_000);
});

test('a short traveler count or trip-length correction cannot overwrite a trip cap', () => {
  const initial = startPurposeBudget('Plan a trip budget for Malaysia', 'INR');
  const capped = edit(initial, '1 lakh');
  const entered = edit(capped, 'From Delhi in January 2027 for 5 nights');
  assert.equal(assessPurposeFeasibility(entered).nextField, 'travelers');
  assert.match(activePurposeTurn(entered, '99999').reply, /whole number of travelers/);
  const single = edit(entered, '1');
  assert.equal(single.evidence.travelers, 1);
  assert.equal(single.total, capped.total);
  assert.equal(edit(single, 'Make the budget ₹90,000').total, 9_000_000);
});

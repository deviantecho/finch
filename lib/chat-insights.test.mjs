import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

registerHooks({ resolve(specifier, context, next) {
  if (specifier === './finance' || specifier === './money-plan' || specifier === './plan-intake') return next(`${specifier}.ts`, context);
  return next(specifier, context);
} });

const { emptyState } = await import('./finance.ts');
const { answerLedgerQuestion } = await import('./chat-insights.ts');
const asOf = '2026-12-04';
const { seedState } = await import('./seed.ts');

for (const connector of ['and', 'with', 'to', 'vs', 'compared to']) {
  test('compares the requested named months joined by ' + connector, () => {
    const result = answerLedgerQuestion('Compare spending in October ' + connector + ' November 2026', seedState(), '2028-01-01');
    assert.match(result.answer, /₹19,186 in October 2026 and ₹23,307 in November 2026, ₹4,121 lower/);
    assert.doesNotMatch(result.answer, /September/);
  });
}

test('combines categories without a false merchant and keeps both on a period follow-up', () => {
  const state = seedState();
  const result = answerLedgerQuestion('How much did I spend on food and transport in November 2026?', state, asOf);
  assert.match(result.answer, /Food and Transport.+₹7,840/);
  assert.match(result.answer, /Food · ₹6,970\n- Transport · ₹870/);
  const other = answerLedgerQuestion('October?', state, asOf, result.contextQuestion);
  assert.match(other.answer, /Food and Transport.+₹3,360/);
  const separate = answerLedgerQuestion('And just food?', state, asOf, other.contextQuestion);
  assert.match(separate.answer, /Food.+₹2,490/);
  assert.doesNotMatch(separate.answer, /Transport/);
});

test('largest purchase uses a single transaction and links its evidence', () => {
  const result = answerLedgerQuestion('What is my biggest expense in November 2026?', seedState(), asOf);
  assert.match(result.answer, /₹12,000.+Rent/);
  assert.equal(result.evidence.transactionIds.length, 1);
});

for (const dates of ['2026-02-30', '2026-13', '2026-11-00', '2026-11-28 to 2026-11-01', '2026-12-01 to 2026-13-01']) {
  test('declines invalid periods instead of supplying unrelated totals for ' + dates, () => {
    const result = answerLedgerQuestion('What did I spend on ' + dates + '?', ledger(), asOf);
    assert.match(result.answer, /valid|start date/);
    assert.doesNotMatch(result.answer, /₹/);
    assert.equal(result.evidence, undefined);
  });
}

test('understands ordinal payday replies, excluding payday itself', () => {
  const state = ledger();
  const ask = answerLedgerQuestion('What bills are due before payday?', state, asOf);
  assert.match(answerLedgerQuestion('the 8th', state, asOf, ask.contextQuestion).answer, /Gym/);
  assert.doesNotMatch(answerLedgerQuestion('7th', state, asOf, ask.contextQuestion).answer, /Gym/);
  assert.match(answerLedgerQuestion('the 1st', state, asOf, ask.contextQuestion).answer, /Dec 31, 2026/);
});

test('budget coaching flags an overrun even when the combined limit has room', () => {
  const response = answerLedgerQuestion('How can I stay within my budgets?', seedState(), '2026-11-30');
  assert.match(response.answer, /₹6,693.+Start with Food.+₹1,470 over/);
});

function transaction(id, date, type, category, amount, description) {
  return { id, date, type, category, amount, description, createdAt: `${date}T12:00:00Z` };
}

function ledger() {
  return { ...emptyState(), openingBalance: 100_000,
    transactions: [
      transaction('nov-start', '2026-11-02', 'expense', 'food', 21_000, 'Deli'),
      transaction('nov-end', '2026-11-25', 'expense', 'food', 4_500, 'Corner Market'),
      transaction('dec-market', '2026-12-03', 'expense', 'food', 24_000, 'Corner Market'),
      transaction('dec-refund', '2026-12-04', 'refund', 'food', 4_000, 'Corner Market refund'),
      transaction('dec-pay', '2026-12-01', 'income', 'salary', 180_000, 'Pay recorded'),
      transaction('dec-rent', '2026-12-02', 'expense', 'housing', 70_000, 'Rent payment'),
      transaction('dec-transfer', '2026-12-02', 'transfer', 'other', 100_000, 'Transfer between banks'),
      transaction('future', '2026-12-10', 'expense', 'food', 30_000, 'Corner Market'),
    ],
    budgets: [{ id: 'food-budget', category: 'food', limit: 35_000 }],
    bills: [
      { id: 'rent', name: 'Rent', category: 'housing', amount: 95_000, day: 2, active: true },
      { id: 'gym', name: 'Gym', category: 'health', amount: 3_500, day: 7, active: true },
    ],
    goals: [{ id: 'laptop', name: 'Laptop', saved: 5_000, target: 20_000 }],
  };
}

test('spending includes refunds, scopes exact merchant matches and excludes future and transfer records', () => {
  const state = ledger();
  const before = JSON.stringify(state);
  const response = answerLedgerQuestion('How much did I spend at Corner Market this month?', state, asOf);
  assert.match(response.answer, /₹200 after refunds/);
  assert.deepEqual(response.evidence.transactionIds, ['dec-refund', 'dec-market']);
  const yesterday = answerLedgerQuestion('How much did I spend on food yesterday?', state, asOf);
  assert.match(yesterday.answer, /spending in Food.+₹240/);
  assert.deepEqual(yesterday.evidence.transactionIds, ['dec-market']);
  assert.equal(JSON.stringify(state), before);
});

test('follow-ups carry the previous intent and category over several turns', () => {
  const state = ledger();
  const initial = answerLedgerQuestion('How much did I spend on food this month?', state, asOf);
  const earlier = answerLedgerQuestion('What about last month?', state, asOf, initial.contextQuestion);
  assert.match(earlier.answer, /spending in Food for November 2026 was ₹255/);
  const followup = answerLedgerQuestion('And yesterday?', state, asOf, earlier.contextQuestion);
  assert.match(followup.answer, /spending in Food.+₹240/);
  const budget = answerLedgerQuestion('And rent?', state, asOf, 'How much is left in my food budget?');
  assert.match(budget.answer, /no recorded housing limit/);
});

test('monthly comparisons align an incomplete month with the same number of days', () => {
  const response = answerLedgerQuestion('Compare my food spending this month with last month. How much has changed?', ledger(), asOf);
  assert.match(response.answer, /₹200.+₹210.+₹10 lower/);
  assert.deepEqual(response.evidence.transactionIds, ['dec-refund', 'dec-market', 'nov-start']);
  const lower = answerLedgerQuestion('Was food spending lower than last month?', ledger(), asOf);
  assert.match(lower.answer, /₹10 lower/);
  assert.equal(lower.scenario, undefined);
});

test('budget and balance answers keep limit headroom separate from available balance', () => {
  const state = ledger();
  assert.match(answerLedgerQuestion('How much is left in my food budget?', state, asOf).answer, /₹350.+₹200.+₹150 against the limit/);
  const balance = answerLedgerQuestion('What is my balance after bills?', state, asOf);
  assert.match(balance.answer, /₹1,645.+₹285.+₹1,360/);
  const earlier = answerLedgerQuestion('What about yesterday?', state, asOf, balance.contextQuestion);
  assert.match(earlier.answer, /₹1,605/);
});

test('bill answers report the remaining match, the due day and only the relevant payment evidence', () => {
  const state = ledger();
  const rent = answerLedgerQuestion('When is my rent due this month?', state, asOf);
  assert.match(rent.answer, /₹950.+Dec 2, 2026.+₹250 still unmatched/);
  assert.deepEqual(rent.evidence.transactionIds, ['dec-rent']);
  assert.match(answerLedgerQuestion('Which bills are due next week?', state, asOf).answer, /Gym.+₹35.+Dec 7, 2026/);
});

test('income, activity and goal answers use the workspace currency', () => {
  const state = { ...ledger(), currency: 'USD' };
  assert.match(answerLedgerQuestion('How much did I earn this month?', state, asOf).answer, /income.+\$1,800/);
  const goal = answerLedgerQuestion('How is my savings goal for Laptop?', state, asOf);
  assert.match(goal.answer, /Laptop has \$50 saved toward \$200.+\$150 remaining/);
  assert.equal(goal.evidence, undefined);
  const rows = answerLedgerQuestion('Show transactions at Corner Market yesterday', state, asOf);
  assert.match(rows.answer, /1 matching transaction.+Corner Market · \$240 expense/s);
  assert.deepEqual(rows.evidence.transactionIds, ['dec-market']);
});

test('an empty or unsupported request does not turn into a fabricated spend or write action', () => {
  assert.match(answerLedgerQuestion('What did I spend today?', emptyState(), asOf).answer, /no posted expenses or refunds/);
  assert.equal(answerLedgerQuestion('Record a ₹240 expense', ledger(), asOf), null);
  assert.equal(answerLedgerQuestion('What is a good way to decorate my home?', ledger(), asOf), null);
});

test('an affordability scenario asks for the amount, then checks confirmed bills, a spending limit and a minimum buffer', () => {
  const state = ledger();
  const question = answerLedgerQuestion('Can I afford to buy more groceries?', state, asOf);
  assert.equal(question.scenario, true);
  assert.match(question.answer, /How much would this cost/);
  const result = answerLedgerQuestion('It costs ₹200 and I want to keep ₹1,200 as a buffer', state, asOf, question.contextQuestion);
  assert.match(result.answer, /₹1,645.+₹285.+₹200.+₹1,160 left.+Food limit would be ₹50 over.+below the ₹1,200 buffer/);
  assert.ok(!result.evidence.transactionIds.includes('future'));
  assert.match(answerLedgerQuestion('Can I afford a ₹200 purchase?', emptyState(), asOf).answer, /don’t have a recorded balance/);
  assert.match(answerLedgerQuestion('Can I afford a gym membership of ₹100 a month?', state, asOf).answer, /completed month with both income and spending/);
  assert.equal(answerLedgerQuestion('Add a ₹200 purchase', state, asOf), null);
});

test('savings projection reuses a saved goal and a deadline supplied in a follow-up', () => {
  const state = ledger();
  const question = answerLedgerQuestion('How long would it take to save for my Laptop?', state, asOf);
  assert.equal(question.scenario, true);
  assert.match(question.answer, /₹150 remains toward the ₹200 target/);
  const result = answerLedgerQuestion('I can put ₹60 a month', state, asOf, question.contextQuestion);
  assert.match(result.answer, /reach the target in 3 contributions/);
  const duration = answerLedgerQuestion('In three months', state, asOf, question.contextQuestion);
  assert.match(duration.answer, /3 monthly contributions.+₹50 each month/);
  const deadline = answerLedgerQuestion('And by February 2027?', state, asOf, result.contextQuestion);
  assert.match(deadline.answer, /3 monthly contributions through February 2027.+₹50 each month/);
  assert.match(answerLedgerQuestion('How much should I save to reach ₹900 in 3 months?', state, asOf).answer, /₹300 each month/);
  assert.match(answerLedgerQuestion('How much should I save to reach ₹900 by May?', state, asOf).answer, /through May 2027.+₹150 each month/);
});

test('reserve scenarios separate recorded essential spending from explicitly supplied assumptions', () => {
  const state = ledger();
  const initial = answerLedgerQuestion('How big should my emergency fund be?', state, asOf);
  assert.match(initial.answer, /₹255 recorded.+November 2026/);
  assert.match(initial.answer, /3 months of expenses · ₹765/);
  assert.deepEqual(initial.evidence.transactionIds, ['nov-end', 'nov-start']);
  const answer = answerLedgerQuestion('Emergency fund for six months with essentials of ₹10,000 per month', emptyState(), asOf);
  assert.match(answer.answer, /your estimate.+₹10,000.+6 months of expenses · ₹60,000/s);
  assert.equal(answer.evidence, undefined);
});

test('debt payoff asks for missing APR and checks a known rate or a payment smaller than interest', () => {
  const first = answerLedgerQuestion('How can I pay off a ₹10,000 loan if I can pay ₹2,000 per month?', emptyState(), asOf);
  assert.match(first.answer, /at least 5 payments.+APR/);
  const next = answerLedgerQuestion('APR is 12%', emptyState(), asOf, first.contextQuestion);
  assert.match(next.answer, /₹10,000 at 12% APR.+6 monthly payments.+interest/);
  const noInterest = answerLedgerQuestion('No interest', emptyState(), asOf, first.contextQuestion);
  assert.match(noInterest.answer, /0% APR.+5 payments/);
  assert.match(answerLedgerQuestion('At -12%', emptyState(), asOf, first.contextQuestion).answer, /Check the APR/);
  const tooLow = answerLedgerQuestion('Pay off debt of ₹10,000 at 24% APR with a monthly payment of ₹100', emptyState(), asOf);
  assert.match(tooLow.answer, /₹200.+₹100.+would not reduce/);
});

test('a spending-cut scenario avoids future transactions and calculates from the selected category', () => {
  const result = answerLedgerQuestion('What if I cut my food spending by 20% this month?', ledger(), asOf);
  assert.equal(result.scenario, true);
  assert.match(result.answer, /Food spending was ₹200.+would save ₹40 and bring it to ₹160/);
  assert.deepEqual(result.evidence.transactionIds, ['dec-refund', 'dec-market']);
  assert.match(answerLedgerQuestion('What if I spend 10% less on groceries?', ledger(), asOf).answer, /would save ₹20/);
  assert.match(answerLedgerQuestion('What can I do to stay within my food budget?', ledger(), asOf).answer, /27 days after today.+₹5.55 a day/);
});

test('bill horizons include only applicable schedules and requests for an unknown payday ask for its date', () => {
  const state = ledger();
  assert.match(answerLedgerQuestion('Which bills are due in the next 7 days?', state, asOf).answer, /Gym.+Dec 7, 2026/);
  const until = answerLedgerQuestion('What bills do I have before 2026-12-07?', state, asOf);
  assert.match(until.answer, /no confirmed recurring bills/);
  const payday = answerLedgerQuestion('What bills are due before payday?', state, asOf);
  assert.match(payday.answer, /When is your next payday/);
  const followup = answerLedgerQuestion('2026-12-10', state, asOf, payday.contextQuestion);
  assert.match(followup.answer, /Dec 4, 2026 to Dec 9, 2026.+Gym/s);
});

test('invalid affordability revisions ask for a correction instead of reusing the last price', () => {
  const state = ledger();
  const original = answerLedgerQuestion('Can I afford a phone for ₹900?', state, asOf);
  for (const [message, response] of [
    ['Price is CHF 200', /Use INR/],
    ['It costs usd 500 instead', /Use INR/],
    ['what if my new price is -₹900', /positive total/],
    ['Price is ₹4,00', /positive total/],
    ['Price is ₹1e5', /positive total/],
    ['Price is ₹500 or ₹1,000', /conflicting values/],
  ]) {
    const invalid = answerLedgerQuestion(message, state, asOf, original.contextQuestion);
    assert.match(invalid.answer, response, message);
    assert.doesNotMatch(invalid.answer, /would have|for this purchase/, message);
    const corrected = answerLedgerQuestion('Price is ₹700', state, asOf, invalid.contextQuestion);
    assert.match(corrected.answer, /₹700 for this purchase.+₹660 left/, message);
  }
});

test('mixed currencies never become a partial result in the workspace currency', () => {
  const state = ledger();
  assert.match(answerLedgerQuestion('Can I afford a fridge costing USD 100 and ₹2,500 delivery?', state, asOf).answer, /Use INR/);
  assert.match(answerLedgerQuestion('Can I afford a trip for ₹500 CHF?', state, asOf).answer, /Use INR/);
});

test('rate checks preserve the sign and refuse conflicting inputs in payoff and spending scenarios', () => {
  const state = ledger();
  const debt = answerLedgerQuestion('Pay off a ₹10,000 loan if I can pay ₹500 monthly', state, asOf);
  assert.match(answerLedgerQuestion('APR is −12%', state, asOf, debt.contextQuestion).answer, /Check the APR/);
  assert.match(answerLedgerQuestion('APR is 10% or 15%', state, asOf, debt.contextQuestion).answer, /conflicting values/);
  assert.match(answerLedgerQuestion('What if I cut groceries by −10%?', state, asOf).answer, /reduction from 0% to 100%/);
});

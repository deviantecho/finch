import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    if (['./finance', './plan-intake', './money-plan'].includes(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});

const { emptyState } = await import('./finance.ts');
const { applyLedgerDraft, parseLedgerTurn } = await import('./chat-ledger.ts');
const today = '2026-12-04';
const id = () => 'approved-entry';
const parse = (reply, state = emptyState(), pending) => parseLedgerTurn(reply, state, today, pending);

test('drafts a categorised transaction and edits the date before applying it', () => {
  const state = emptyState();
  const initial = parse('Log 240 for groceries', state);
  assert.equal(initial.ready, true);
  assert.equal(initial.fields.date, today);
  const revised = parse('yesterday', state, initial);
  assert.deepEqual(revised.fields, { amount: 24_000, category: 'food', name: 'Groceries', type: 'expense', date: '2026-12-03' });
  assert.match(revised.summary, /Expense · ₹240 · Groceries · Food/);
  const approved = applyLedgerDraft(state, revised, id);
  assert.equal(state.transactions.length, 0);
  assert.equal(approved.transactions[0].id, 'approved-entry');
  assert.equal(approved.transactions[0].date, '2026-12-03');
  assert.equal(parse('Log 240 for groceries yesterday', approved).ready, false);
  assert.throws(() => applyLedgerDraft(approved, revised, id), /matches a transaction already/);
});

test('asks for the amount and preserves the original payment across a reply', () => {
  const state = emptyState();
  const initial = parse('Log a grocery expense', state);
  assert.equal(initial.field, 'amount');
  const completed = parse('Rs. 240.50 yesterday', state, initial);
  assert.equal(completed.ready, true);
  assert.equal(completed.fields.name, 'Grocery');
  assert.equal(completed.fields.date, '2026-12-03');
  assert.equal(completed.fields.amount, 24_050);
});

test('makes the amount precise and handles UPI narration in the expense', () => {
  const draft = parse('PAID ₹1,24,500.05 VIA UPI AT Vijaya Textiles ON 2026-12-02');
  assert.equal(draft.ready, true);
  assert.equal(draft.fields.amount, 12_450_005);
  assert.equal(draft.fields.name, 'Vijaya Textiles');
  assert.equal(draft.fields.category, undefined);
  assert.match(draft.summary, /Other/);
  assert.equal(parse('I got paid 50k for salary today').fields.type, 'income');
  assert.equal(parse('Log a ₹350 refund from Amazon').fields.type, 'refund');
});

test('does not confuse read requests, dates, and multiple monetary amounts with writes', () => {
  assert.equal(parse('What did I spend on groceries yesterday?'), null);
  assert.equal(parse('Can you show my recurring bills?'), null);
  assert.equal(parse('Help me make a budget'), null);
  assert.equal(parse('Paid for dinner on 2026-12-03').field, 'amount');
  assert.equal(parse('Paid ₹350 for dinner tomorrow').field, 'date');
  assert.equal(parse('Paid 250 for food and 400 for a cab').field, 'amount');
  assert.equal(parse('Paid ₹250 for food and 400 for a cab').field, 'amount');
  assert.equal(parse('Log 10 groceries on 12/02/2026', { ...emptyState(), currency: 'USD' }).field, 'date');
});

test('declines another currency and retains non-decimal and three-decimal precision', () => {
  const dollar = { ...emptyState(), currency: 'USD' };
  assert.equal(parse('I paid rs. 50 for dinner', dollar).field, 'amount');
  assert.equal(parse('I paid 50 rupees for dinner', dollar).field, 'amount');
  assert.equal(parse('I paid inr 50 for dinner', dollar).field, 'amount');
  assert.equal(parse('I paid $50 for dinner', dollar).fields.amount, 5_000);
  assert.equal(parse('I paid JPY 720 for lunch', { ...emptyState(), currency: 'JPY' }).fields.amount, 720);
  assert.equal(parse('I paid KWD 2.125 for lunch', { ...emptyState(), currency: 'KWD' }).fields.amount, 2_125);
  assert.equal(parse('I paid JPY 2.5 for lunch', { ...emptyState(), currency: 'JPY' }).ready, false);
});

test('drafts a monthly budget, requires explicit replacement and checks the approved prior limit', () => {
  const state = emptyState();
  const budget = parse('Set a monthly food budget of 4500', state);
  assert.equal(budget.ready, true);
  const added = applyLedgerDraft(state, budget, id);
  assert.deepEqual(added.budgets, [{ id: 'approved-entry', category: 'food', limit: 450_000 }]);
  assert.equal(parse('Add a food budget of 5000', added).ready, false);
  const changed = parse('Update the food budget to ₹5,000', added);
  assert.equal(changed.ready, true);
  assert.match(changed.summary, /current limit ₹4,500/);
  assert.equal(applyLedgerDraft(added, changed, id).budgets[0].limit, 500_000);
  assert.throws(() => applyLedgerDraft({ ...added, budgets: [{ ...added.budgets[0], limit: 499_000 }] }, changed, id), /That budget changed/);
});

test('recognises an incomplete recurring bill and locks in the monthly day', () => {
  const state = emptyState();
  const draft = parse('Add a recurring bill for internet, 899 a month', state);
  assert.equal(draft.field, 'day');
  assert.equal(draft.fields.name, 'Internet');
  const answered = parse('24th', state, draft);
  assert.equal(answered.ready, true);
  const updated = applyLedgerDraft(state, answered, id);
  assert.deepEqual(updated.bills, [{ id: 'approved-entry', name: 'Internet', amount: 89_900, day: 24, category: 'housing', active: true }]);
  assert.equal(parse('Add an internet bill for 899 monthly due on 24th', updated).ready, false);
  assert.equal(parse('Add a weekly subscription for Netflix, ₹200 due on day 5', state).field, 'schedule');
  assert.equal(parse('Add Netflix ₹649 on the 5th every month').fields.name, 'Netflix');
  assert.equal(parse('My rent is ₹19,000 on the 5th every month').fields.name, 'Rent');
});

test('creates a separate savings goal without changing an existing one', () => {
  const state = { ...emptyState(), goals: [{ id: 'prior', name: 'Holiday', target: 45_000, saved: 500 }] };
  const goal = parse('Create a savings goal for iPhone of ₹1L by May 2027', state);
  assert.equal(goal.ready, true);
  const updated = applyLedgerDraft(state, goal, id);
  assert.deepEqual(updated.goals[0], state.goals[0]);
  assert.deepEqual(updated.goals[1], { id: 'approved-entry', name: 'iPhone', target: 10_000_000, saved: 0, targetMonth: '2027-05' });
});

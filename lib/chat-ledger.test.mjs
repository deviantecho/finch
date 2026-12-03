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

test('inexact money expressions cannot silently replace a transaction amount', () => {
  const state = emptyState();
  const previous = parse('Paid ₹400 for coffee today', state);
  assert.equal(previous.ready, true);
  for (const [request, followUp, correction = '₹300'] of [
    ['Paid 300/4 for coffee', false],
    ['Paid ₹3.4.5 for coffee', false],
    ['Paid -₹300 for coffee', false],
    ['Paid -INR 300 for coffee', false],
    ['Paid 1e3 for coffee with a ₹50 tip', false, '₹300 for coffee'],
    ['Actually 300/4', true],
    ['Actually 300+4', true],
  ]) {
    const draft = parse(request, state, followUp ? previous : undefined);
    assert.equal(draft.ready, false, request);
    assert.equal(draft.field, 'amount', request);
    assert.match(draft.prompt, /one exact amount/, request);
    assert.equal(draft.fields.amount, undefined, request);
    assert.throws(() => applyLedgerDraft(state, draft, id), /complete draft/, request);
    const corrected = parse(correction, state, draft);
    assert.equal(corrected.ready, true, request);
    assert.equal(corrected.fields.name, 'Coffee', request);
    assert.equal(corrected.fields.amount, 30_000, request);
  }
  assert.equal(previous.fields.amount, 40_000);
  assert.deepEqual(state.transactions, []);
});

test('relative months and partial dates wait for a date and keep the transaction amount', () => {
  for (const text of [
    'I paid ₹400 for coffee last December',
    'Paid ₹400 for coffee in November',
    'Paid ₹400 for coffee on May 9',
    'Paid ₹400 for coffee on 4/12',
  ]) {
    const draft = parse(text);
    assert.equal(draft.ready, false, text);
    assert.equal(draft.field, 'date', text);
    assert.equal(draft.fields.amount, 40_000, text);
    assert.equal(draft.fields.date, undefined, text);
    assert.equal(parse('4/11', emptyState(), draft).field, 'date', text);
    const corrected = parse('2026-11-13', emptyState(), draft);
    assert.equal(corrected.ready, true, text);
    assert.equal(corrected.fields.date, '2026-11-13', text);
    assert.equal(corrected.fields.name, 'Coffee', text);
  }
  assert.equal(parse('Paid ₹400 for coffee on 03/12/2026').fields.date, '2026-12-03');
});

test('a rate needs a posted total, while monthly bill and budget drafts accept a frequency', () => {
  for (const text of [
    'Record a 3500 INR/month expense for Coffee',
    'Paid ₹300 per night for lodging',
    'Paid ₹300 each for coffee',
    'Paid ₹3500 a month for gym',
  ]) {
    const draft = parse(text);
    assert.equal(draft.ready, false, text);
    assert.equal(draft.field, 'amount', text);
    assert.equal(draft.fields.amount, undefined, text);
    assert.match(draft.prompt, /rate.*exact total was paid/, text);
    const corrected = parse('₹400', emptyState(), draft);
    assert.equal(corrected.ready, true, text);
    assert.equal(corrected.fields.amount, 40_000, text);
  }
  assert.equal(parse('Set a food budget of ₹5000 per month').ready, true);
  assert.equal(parse('Add Netflix ₹649 on the 5th every month').ready, true);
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
  const conversational = parse('I pay Netflix ₹499 on the 5th every month');
  assert.equal(conversational.kind, 'bill');
  assert.equal(conversational.ready, true);
  assert.deepEqual(conversational.fields, { name: 'Netflix', amount: 49_900, day: 5, category: 'subscriptions', unsupportedSchedule: false });
});

test('creates a separate savings goal without changing an existing one', () => {
  const state = { ...emptyState(), goals: [{ id: 'prior', name: 'Holiday', target: 45_000, saved: 500 }] };
  const goal = parse('Create a savings goal for iPhone of ₹1L by May 2027', state);
  assert.equal(goal.ready, true);
  const updated = applyLedgerDraft(state, goal, id);
  assert.deepEqual(updated.goals[0], state.goals[0]);
  assert.deepEqual(updated.goals[1], { id: 'approved-entry', name: 'iPhone', target: 10_000_000, saved: 0, targetMonth: '2027-05' });
});

test('updates a named recurring bill only on approval and rejects a stale revision', () => {
  const spotify = { id: 'spotify', name: 'Spotify', amount: 14_900, day: 5, category: 'subscriptions', active: false };
  const other = { ...spotify, id: 'netflix', name: 'Netflix', active: true };
  const state = { ...emptyState(), bills: [spotify, other] };
  const draft = parse('Update the Spotify bill to ₹199', state);
  assert.equal(draft.ready, true);
  assert.match(draft.summary, /Spotify · ₹149 → ₹199 per month/);
  assert.deepEqual(state.bills[0], spotify);
  assert.deepEqual(applyLedgerDraft(state, draft, id).bills, [{ ...spotify, amount: 19_900 }, other]);
  assert.throws(() => applyLedgerDraft({ ...state, bills: [{ ...spotify, day: 6 }, other] }, draft, id), /recurring bill changed/);
  const sameName = { ...state, bills: [spotify, { ...spotify, id: 'duplicate' }] };
  assert.equal(parse('Update the Spotify bill to ₹199', sameName).ready, false);
  assert.equal(parse('Could you change my Vodafone bill to ₹299', state).field, 'name');
  const dayOnly = parse('Change my Spotify bill due date to the 12th', state);
  assert.equal(dayOnly.ready, true);
  assert.match(dayOnly.summary, /due day 5 → 12/);
  assert.deepEqual(applyLedgerDraft(state, dayOnly, id).bills[0], { ...spotify, day: 12 });
  const needsDay = parse('Update my Spotify bill to ₹199 due on the 32nd', state);
  assert.equal(needsDay.field, 'day');
  const corrected = parse('12th', state, needsDay);
  assert.deepEqual(applyLedgerDraft(state, corrected, id).bills[0], { ...spotify, amount: 19_900, day: 12 });
});

test('records cumulative savings progress without transferring funds or editing the goal', () => {
  const laptop = { id: 'laptop', name: 'Laptop', target: 240_000, saved: 4_500, targetMonth: '2027-05' };
  const state = { ...emptyState(), openingBalance: 53_000, goals: [laptop] };
  const draft = parse('Add ₹2000 to my Laptop savings goal', state);
  assert.equal(draft.ready, true);
  assert.match(draft.summary, /Laptop · saved ₹45 → ₹2,045 .*savings tracking only/);
  assert.deepEqual(state.goals[0], laptop);
  const saved = applyLedgerDraft(state, draft, id);
  assert.deepEqual(saved.goals[0], { ...laptop, saved: 204_500 });
  assert.deepEqual(saved.transactions, state.transactions);
  assert.equal(saved.openingBalance, state.openingBalance);
  assert.throws(() => applyLedgerDraft(saved, draft, id), /savings goal changed/);
  assert.equal(parse('I saved ₹1,000 toward my Laptop savings goal', state).ready, true);
  const absolute = parse('Set progress on my Laptop savings goal to ₹0', state);
  assert.equal(absolute.ready, true);
  assert.equal(applyLedgerDraft(state, absolute, id).goals[0].saved, 0);
  const missing = parse('Add ₹2000 to my savings goal', state);
  assert.equal(missing.field, 'name');
  assert.equal(parse('Laptop', state, missing).ready, true);
  assert.equal(parse('How much did I put toward my Laptop savings goal?', state), null);
});

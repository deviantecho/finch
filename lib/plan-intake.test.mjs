import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    if (['./finance', './plan-intake', './money-plan'].includes(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});

const { interpretPlanReply, nextPlanQuestion, parsePlanAmount } = await import('./plan-intake.ts');

test('plan questions walk priority, goal, target, income, then protect', () => {
  const none = new Set();
  assert.equal(nextPlanQuestion({}, none), 'priority');
  assert.equal(nextPlanQuestion({ priority: 'budget' }, none), 'income');
  assert.equal(nextPlanQuestion({ priority: 'saving' }, none), 'goal');
  assert.equal(nextPlanQuestion({ priority: 'saving', goalName: 'Bike' }, none), 'target');
  assert.equal(
    nextPlanQuestion({ priority: 'saving', goalName: 'Bike', goalTarget: 20000000, goalMonth: '2027-12' }, none),
    'income',
  );
  assert.equal(
    nextPlanQuestion({ priority: 'budget', incomeMode: 'recorded' }, none),
    'protect',
  );
  assert.equal(
    nextPlanQuestion({ priority: 'budget', incomeMode: 'recorded', protectedCategories: [] }, none),
    null,
  );
});

test('skipped questions are not asked again', () => {
  assert.equal(nextPlanQuestion({}, new Set(['priority'])), 'income');
  assert.equal(nextPlanQuestion({ priority: 'saving' }, new Set(['goal', 'target'])), 'income');
});

test('plan amounts parse to integer minor units across formats', () => {
  assert.equal(parsePlanAmount('₹50,000', 'INR'), 5000000);
  assert.equal(parsePlanAmount('1,23,456', 'INR'), 12345600);
  assert.equal(parsePlanAmount('2 lakh', 'INR'), 20000000);
  assert.equal(parsePlanAmount('1.5k', 'INR'), 150000);
  assert.equal(parsePlanAmount('$1,200.50', 'USD'), 120050);
  assert.equal(parsePlanAmount('Rs. 750', 'INR'), 75000);
});

test('plan amounts reject mismatched currency, zero, and malformed values', () => {
  assert.equal(parsePlanAmount('₹100', 'USD'), undefined);
  assert.equal(parsePlanAmount('$100', 'INR'), undefined);
  assert.equal(parsePlanAmount('0', 'INR'), undefined);
  assert.equal(parsePlanAmount('0', 'INR', true), 0);
  assert.equal(parsePlanAmount('abc', 'INR'), undefined);
  assert.equal(parsePlanAmount('1,2,3', 'INR'), undefined);
  assert.equal(parsePlanAmount('-500', 'INR'), undefined);
});

test('a saving reply fills priority, goal, target, and deadline together', () => {
  const next = interpretPlanReply(
    'I want to save for a bike, target 2 lakh by December 2027',
    'priority', {}, 'INR', '2026-12',
  );
  assert.equal(next.priority, 'saving');
  assert.equal(next.goalName, 'Bike');
  assert.equal(next.goalTarget, 20000000);
  assert.equal(next.goalMonth, '2027-12');
});

test('an income reply records the entered monthly income', () => {
  const next = interpretPlanReply('I earn 85000 a month', 'income', { priority: 'budget' }, 'INR', '2026-12');
  assert.equal(next.incomeMode, 'entered');
  assert.equal(next.monthlyIncome, 8500000);
});

test('a protect reply maps words to spending categories', () => {
  const next = interpretPlanReply('protect food and rent', 'protect', { priority: 'budget' }, 'INR', '2026-12');
  assert.deepEqual([...next.protectedCategories].sort(), ['food', 'housing']);
});

test('model-proposed amounts that are not in the reply are rejected', () => {
  const next = interpretPlanReply(
    'save for a trip', 'target',
    { priority: 'saving', goalName: 'Trip' }, 'INR', '2026-12',
    { goalTarget: '500000', monthlyIncome: '90000' },
  );
  assert.equal(next.goalTarget, undefined);
  assert.equal(next.monthlyIncome, undefined);
});

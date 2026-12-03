import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

registerHooks({ resolve(specifier, context, next) {
  if (specifier === './finance' || specifier === './money-plan') return next(`${specifier}.ts`, context);
  return next(specifier, context);
} });

const { changeWorkspaceCurrency, emptyState, validateState } = await import('./finance.ts');
const { interpretPlanReply, nextPlanQuestion, parsePlanAmount } = await import('./plan-intake.ts');
const { applyMoneyPlan, buildMoneyPlan, draftCashFlow } = await import('./money-plan.ts');

const asOf = '2026-12-04';
const item = (id, date, amount, type, category, description) => ({ id, date, amount, type, category, description, createdAt: `${date}T12:00:00Z` });

function ledger() {
  const state = emptyState();
  const months = ['2026-09', '2026-10', '2026-11'];
  state.transactions = months.flatMap((month, i) => [
    item(`pay-${i}`, `${month}-02`, [110_000, 90_000, 120_000][i], 'income', 'salary', 'Salary'),
    item(`rent-${i}`, `${month}-02`, 40_000, 'expense', 'housing', 'Rent payment'),
    item(`membership-${i}`, `${month}-05`, 10_000, 'expense', 'subscriptions', 'Office membership'),
    item(`shopping-${i}`, `${month}-15`, 20_000, 'expense', 'shopping', 'Clothes'),
    item(`groceries-${i}`, `${month}-18`, 10_000, 'expense', 'food', 'Corner market'),
    item(`meal-${i}`, `${month}-22`, 6_000, 'expense', 'food', 'Food delivery'),
  ]);
  state.bills = [{ id: 'rent', name: 'Rent', amount: 45_000, category: 'housing', day: 2, active: true }];
  state.budgets = [{ id: 'shopping', category: 'shopping', limit: 20_000 }];
  return state;
}

test('one reply sets stated income, the goal, and spending to protect before drafting', () => {
  const reply = 'I take home ₹42k each month. I want to save ₹24,000 for a laptop in six months. Keep subscriptions and transport.';
  const result = interpretPlanReply(reply, 'priority', {}, 'INR', '2026-12');
  assert.deepEqual(result, { priority: 'saving', incomeMode: 'entered', monthlyIncome: 4_200_000, goalName: 'Laptop', goalTarget: 2_400_000,
    goalMonth: '2027-05', protectedCategories: ['transport', 'subscriptions'] });
  assert.equal(nextPlanQuestion(result, new Set()), null);
  assert.equal(nextPlanQuestion({ priority: 'saving', goalName: 'Laptop' }, new Set()), 'target');
  assert.equal(nextPlanQuestion({ priority: 'saving', goalName: 'Laptop' }, new Set(['target'])), 'income');
});

test('money in replies keeps currency and precision and rejects unsaid model amounts', () => {
  assert.equal(parsePlanAmount('JPY 2.5k', 'JPY'), 2_500);
  assert.equal(parsePlanAmount('KWD 12.345', 'KWD'), 12_345);
  assert.equal(parsePlanAmount('₹1.2 lakh', 'INR'), 12_000_000);
  assert.equal(parsePlanAmount('₹1.001', 'INR'), undefined);
  assert.equal(parsePlanAmount('¥10,000', 'USD'), undefined);
  const result = interpretPlanReply('I want to save for a laptop in 8 months.', 'priority', {}, 'USD', '2026-12', {
    goalName: 'Villa', goalTarget: '88000', monthlyIncome: '2500', incomeMode: 'entered',
  });
  assert.equal(result.goalName, 'Laptop');
  assert.equal(result.goalTarget, undefined);
  assert.equal(result.monthlyIncome, undefined);
  assert.equal(result.goalMonth, '2027-07');
  const amountInContext = interpretPlanReply('I want to save and my salary is $750 per month.', 'priority', {}, 'USD', '2026-12');
  assert.equal(amountInContext.monthlyIncome, 75_000);
  assert.equal(amountInContext.goalTarget, undefined);
  const revised = interpretPlanReply('By July 2027.', 'target', { goalName: 'Laptop', goalTarget: 2_400_000 }, 'INR', '2026-12');
  assert.equal(revised.goalMonth, '2027-07');
  assert.equal(revised.goalTarget, 2_400_000);
  assert.equal(interpretPlanReply('I earn $250 a week', 'income', {}, 'USD', '2026-12').monthlyIncome, undefined);
  assert.equal(interpretPlanReply('I spent $300 this month', 'income', {}, 'USD', '2026-12').monthlyIncome, undefined);
});

test('budget drafts use the low-income month, leave room for bills, and use only selected cuts', () => {
  const state = ledger();
  state.transactions.push(item('planned-pay', '2026-12-28', 900_000, 'income', 'salary', 'Future pay'));
  const profile = { priority: 'saving', incomeMode: 'variable', goalName: 'Laptop', goalTarget: 10_000, goalMonth: '2027-01', protectedCategories: [] };
  const plan = buildMoneyPlan(state, profile, asOf);
  assert.equal(plan.income, 90_000);
  assert.equal(plan.typicalIncome, 110_000);
  assert.equal(plan.goal.monthly, 5_000);
  assert.equal(plan.actions.find(action => action.id === 'budget-subscriptions').limit, 10_000);
  assert.equal(plan.actions.find(action => action.id === 'budget-housing').limit, 45_000);
  assert.equal(plan.actions.find(action => action.id === 'budget-shopping').limit, 17_000);
  assert.deepEqual(draftCashFlow(plan, new Set()), { spending: 91_000, headroom: -1_000, limits: new Map() });
  assert.deepEqual(draftCashFlow(plan, new Set(['budget-shopping'])), { spending: 88_000, headroom: 2_000, limits: new Map([['shopping', 17_000]]) });
  const protectedPlan = buildMoneyPlan(state, { ...profile, protectedCategories: ['shopping'] }, asOf);
  assert.equal(protectedPlan.actions.some(action => action.id === 'budget-shopping'), false);
});

test('sparse spending stays provisional and a goal can be drafted without a ledger', () => {
  const state = emptyState();
  state.transactions = [item('current', '2026-12-02', 1_000, 'expense', 'food', 'Groceries')];
  const plan = buildMoneyPlan(state, { incomeMode: 'entered', monthlyIncome: 100_000, goalName: 'Books', goalTarget: 12_000, goalMonth: '2027-01' }, asOf);
  assert.equal(plan.goal.monthly, 6_000);
  assert.equal(plan.actions.some(action => action.kind === 'budget'), false);
  assert.equal(draftCashFlow(plan, new Set()).headroom, null);
});

test('bill and category suggestions include ledger evidence, and approval only saves selected actions', () => {
  const state = ledger();
  state.transactions.push(item('unclear', '2026-11-23', 6_000, 'expense', 'other', 'Corner market'));
  state.transactions.push(item('second-delivery', '2026-11-28', 4_000, 'expense', 'food', 'Food delivery'));
  state.transactions.push(item('delivery-refund', '2026-11-28', 1_000, 'refund', 'food', 'Food delivery refund'));
  const profile = { priority: 'transactions', goalName: 'Laptop', goalTarget: 10_000, goalMonth: '2027-01' };
  const plan = buildMoneyPlan(state, profile, asOf);
  const bill = plan.actions.find(action => action.kind === 'bill');
  const category = plan.actions.find(action => action.kind === 'category');
  assert.equal(bill.bill.name, 'Office membership');
  assert.equal(bill.evidence.length, 3);
  assert.equal(category.entry.id, 'unclear');
  assert.equal(category.category, 'food');
  assert.equal(plan.habits[0].total, 9_000);
  assert.equal(plan.habits[0].purchaseCount, 2);
  let nextId = 0;
  const applied = applyMoneyPlan(state, profile, plan, new Set([category.id, bill.id, 'savings-goal']), () => `new-${++nextId}`);
  assert.deepEqual(applied.planProfile, profile);
  assert.equal(applied.goals[0].targetMonth, '2027-01');
  assert.equal(applied.goals[0].saved, 0);
  assert.equal(applied.bills.length, 2);
  assert.equal(applied.budgets.length, 1);
  assert.equal(applied.transactions.find(entry => entry.id === 'unclear').category, 'food');
  assert.equal(state.transactions.find(entry => entry.id === 'unclear').category, 'other');
  assert.equal(buildMoneyPlan(applied, profile, asOf).actions.some(action => ['bill', 'category', 'goal'].includes(action.kind)), false);
});

test('saved preferences preserve minor units during a currency switch', () => {
  const state = { ...ledger(), planProfile: { priority: 'saving', incomeMode: 'entered', monthlyIncome: 150_050, goalTarget: 251_200, goalName: 'Trip', goalMonth: '2027-02' } };
  const changed = validateState(changeWorkspaceCurrency(state, 'KWD'));
  assert.equal(changed.planProfile.monthlyIncome, 1_500_500);
  assert.equal(changed.planProfile.goalTarget, 2_512_000);
  assert.equal(changed.planProfile.goalMonth, '2027-02');
  assert.throws(() => validateState({ ...state, planProfile: { goalTarget: Infinity } }));
  assert.throws(() => validateState({ ...state, planProfile: { protectedCategories: ['salary'] } }));
});

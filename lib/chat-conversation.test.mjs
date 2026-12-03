import assert from 'node:assert/strict';
import test from 'node:test';
import { guidedFinanceReply, isChatQuestion, isGeneralFinanceQuestion, isPurposeBudgetReply, lookupPrompt, startsMoneyPlan, typedSpan } from './chat-conversation.ts';

test('the monthly planner requires a clear household budgeting or savings goal intent', () => {
  for (const prompt of ['Help me plan a budget', 'Plan my budgets', 'Can you draft a monthly plan?', 'I want to save for a laptop']) {
    assert.equal(startsMoneyPlan(prompt), true, prompt);
  }
  for (const prompt of ['help me plan for shopping for a wedding', 'help me plan for two purchases', 'How should I plan for moving?', 'Can you predict my cash flow?']) {
    assert.equal(startsMoneyPlan(prompt), false, prompt);
  }
});

test('general coaching stays distinct from personal ledger questions and polite write requests', () => {
  assert.equal(isGeneralFinanceQuestion('How do I budget with irregular freelance income?'), true);
  assert.equal(isGeneralFinanceQuestion('Explain how an emergency reserve works.'), true);
  assert.equal(isGeneralFinanceQuestion('How much income did I record last month?'), false);
  assert.equal(isGeneralFinanceQuestion('Can you show my food budget?'), false);
  assert.equal(isChatQuestion('Can you tell me what is due?'), true);
  assert.equal(isChatQuestion('Could you add a bill for Netflix?'), false);
  assert.match(guidedFinanceReply('How do I budget with irregular freelance income?'), /low-income month/);
});

test('purpose drafts accept revisions but leave unrelated amounts for general chat', () => {
  for (const prompt of ['₹20,000 by 2027-05', 'May 2027', 'Reserve ₹5,500 for clothes', 'What if we make it ₹22,000?', 'Gifts cost ₹1,000.']) {
    assert.equal(isPurposeBudgetReply(prompt), true, prompt);
  }
  for (const prompt of ['Can I afford a ₹30,000 phone?', 'How much did I spend this month?', 'I want to save ₹6,000 monthly']) {
    assert.equal(isPurposeBudgetReply(prompt), false, prompt);
  }
});

test('model lookup choices remain read-only and use only details in the current question', () => {
  const original = 'What’s my burn rate for Groceries last month?';
  assert.equal(lookupPrompt('spending', 'for groceries last month', original), 'How much did I spend for Groceries last month?');
  assert.equal(lookupPrompt('spending', undefined, original), 'How much did I spend this month?');
  assert.equal(lookupPrompt('spending', 'for takeout in July', original), undefined);
  assert.equal(lookupPrompt('delete', 'Groceries', original), undefined);
  assert.equal(lookupPrompt('affordability', '₹12,000', original), undefined);
  assert.equal(typedSpan('rice', 'what did I pay for Price?', 90), undefined);
});

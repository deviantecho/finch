import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    if (['./finance', './plan-intake', './money-plan'].includes(specifier)) return next(specifier + '.ts', context);
    return next(specifier, context);
  },
});

const {
  advancePurposeBudget, createPurposeBudget, purposeBudgetBreakdown, purposeBudgetPrompt, startPurposeBudget,
} = await import('./chat-purpose.ts');

test('routes the reported travel request to a cap question with the purpose intact', () => {
  const draft = startPurposeBudget('help me plan a budget for travel', 'INR');
  assert.equal(draft.purpose, 'travel');
  assert.equal(draft.total, undefined);
  assert.match(purposeBudgetPrompt(draft), /total spending limit.*travel/i);
  assert.deepEqual(purposeBudgetBreakdown(draft), []);
});

test('takes one total in a follow-up and offers an exact travel split', () => {
  const first = startPurposeBudget('Help me plan a budget for travel in May 2027.', 'INR');
  assert.equal(first.timing, 'May 2027');
  const draft = advancePurposeBudget(first, '₹30,000 next month');
  assert.equal(first.total, undefined);
  assert.equal(draft.total, 3_000_000);
  assert.equal(draft.timing, 'next month');
  assert.equal(purposeBudgetPrompt(draft), '');
  assert.deepEqual(purposeBudgetBreakdown(draft), [
    { label: 'Getting there', amount: 1_050_000 },
    { label: 'Stay', amount: 900_000 },
    { label: 'Food and local transport', amount: 450_000 },
    { label: 'Activities', amount: 300_000 },
    { label: 'Buffer', amount: 300_000 },
  ]);
});

test('accepts a cap and optional date in the original turn', () => {
  const draft = startPurposeBudget('I need a budget for a trip to Goa with a total cap of ₹1,25,000.50 by July 2027.', 'INR');
  assert.equal(draft.purpose, 'trip to Goa');
  assert.equal(draft.total, 12_500_050);
  assert.equal(draft.timing, 'July 2027');
  const split = purposeBudgetBreakdown(draft);
  assert.ok(split.every(row => Number.isSafeInteger(row.amount) && row.amount >= 0));
  assert.equal(split.reduce((sum, row) => sum + row.amount, 0), draft.total);
  const amountFirst = startPurposeBudget('Plan a budget of ₹12,345.67 for travel', 'INR');
  assert.equal(amountFirst.purpose, 'travel');
  assert.equal(amountFirst.total, 1_234_567);
});

test('timing and party size are not mistaken for cash and a date is optional', () => {
  let draft = startPurposeBudget('I want a travel budget', 'USD');
  assert.equal(draft.purpose, 'travel');
  draft = advancePurposeBudget(draft, 'by May 2027. 3 nights for 2 people.');
  assert.equal(draft.timing, 'May 2027');
  assert.equal(draft.total, undefined);
  draft = advancePurposeBudget(draft, '$1,200.55');
  assert.equal(draft.total, 120_055);
  assert.equal(purposeBudgetPrompt(draft), '');
  assert.equal(purposeBudgetBreakdown(draft).reduce((sum, row) => sum + row.amount, 0), 120_055);
  assert.equal(startPurposeBudget('Draft a budget for a trip with $1,000', 'USD').timing, undefined);
});

test('asks for clarification on multiple amounts, negatives, or the wrong currency', () => {
  const empty = startPurposeBudget('Help me make a budget for my birthday', 'INR');
  const ambiguous = advancePurposeBudget(empty, '₹15,000 or ₹20,000');
  assert.match(purposeBudgetPrompt(ambiguous), /more than one amount/i);
  assert.deepEqual(purposeBudgetBreakdown(ambiguous), []);
  assert.match(purposeBudgetPrompt(advancePurposeBudget(empty, '$200')), /positive total.*INR/i);
  assert.match(purposeBudgetPrompt(advancePurposeBudget(empty, '−150')), /positive total.*INR/i);
  const approved = advancePurposeBudget(ambiguous, '15k');
  assert.equal(approved.total, 1_500_000);
  assert.equal(purposeBudgetPrompt(approved), '');
  assert.deepEqual(purposeBudgetBreakdown(approved).map(row => row.label), ['Venue and setup', 'Food and drinks', 'Activities and extras', 'Buffer']);
});

test('keeps monthly, general planning, and read-only requests in their existing flows', () => {
  for (const sentence of [
    'Plan my budgets', 'Set a monthly budget for travel', 'Set a budget for groceries', 'Set the transport budget to ₹3,500', 'Show my budget for travel', 'What is the budget for my wedding?', 'Create a savings goal for travel of ₹20,000',
    'How much have I spent shopping for the wedding?', 'Log a wedding shopping expense of ₹5,000', 'Add a recurring bill for my venue',
    'Help me plan a monthly budget for wedding shopping', 'Set an annual travel budget', 'Set up a recurring bill for my wedding',
    'Help me plan how to pay off debt from my wedding', 'How can I reduce what I spent on gifts?',
  ]) assert.equal(startPurposeBudget(sentence, 'INR'), null, sentence);
  assert.equal(startPurposeBudget('Draft a budget for kitchen cabinets', 'INR').purpose, 'kitchen cabinets');
});

test('turns the reported wedding shopping request into an attendee budget', () => {
  const draft = startPurposeBudget('help me plan for shopping for a wedding', 'INR');
  assert.equal(draft.purpose, 'wedding shopping');
  assert.match(purposeBudgetPrompt(draft), /total spending limit.*wedding shopping/i);
  const planned = advancePurposeBudget(draft, 'My limit is ₹24,000 by June 2027');
  assert.equal(planned.timing, 'June 2027');
  const split = purposeBudgetBreakdown(planned);
  assert.deepEqual(split.map(row => row.label), ['Outfits', 'Shoes and accessories', 'Gifts', 'Tailoring and alterations', 'Buffer']);
  assert.equal(split.reduce((sum, row) => sum + row.amount, 0), 2_400_000);
  assert.equal(startPurposeBudget('Help me plan for shopping for a 2027 wedding', 'INR').total, undefined);
});

test('recognizes natural one-time planning and purchase phrases', () => {
  const cases = [
    ['How should I budget for a wedding outfit and gift?', 'wedding outfit and gift', 'Outfits'],
    ['I’m planning a move to Boston next month', 'move to Boston', 'Moving and transport'],
    ['Help me prepare for my upcoming semester', 'semester', 'Fees'],
    ['What should I budget for a new laptop?', 'new laptop', 'Main purchase'],
    ['Can you help me plan my birthday party?', 'birthday party', 'Venue and setup'],
    ['What would a budget for starting a balcony garden look like?', 'starting a balcony garden', 'Main expense'],
  ];
  for (const [message, purpose, firstBucket] of cases) {
    const started = startPurposeBudget(message, 'INR');
    assert.equal(started?.purpose, purpose, message);
    const drafted = advancePurposeBudget(started, '12k');
    assert.equal(purposeBudgetBreakdown(drafted)[0].label, firstBucket, message);
  }
  const fromStructuredIntent = createPurposeBudget('Balcony garden', 'INR', 'I can spend ₹6,500 by May.');
  assert.equal(fromStructuredIntent.total, 650_000);
  assert.equal(fromStructuredIntent.timing, 'May');
  assert.equal(createPurposeBudget('food', 'INR', '₹6,000'), null);
});

test('reserves stated category amounts, redistributes the balance, and handles cap conflicts', () => {
  const draft = startPurposeBudget('Budget for wedding shopping under ₹10,000', 'INR');
  const withOutfit = advancePurposeBudget(draft, 'Reserve ₹5,500 for clothes');
  const withGift = advancePurposeBudget(withOutfit, 'A gift will cost ₹1,250');
  const split = purposeBudgetBreakdown(withGift);
  assert.equal(split.find(row => row.label === 'Outfits').amount, 550_000);
  assert.equal(split.find(row => row.label === 'Gifts').amount, 125_000);
  assert.equal(split.reduce((sum, row) => sum + row.amount, 0), 1_000_000);
  const conflict = advancePurposeBudget(withGift, 'Make the cap ₹6,000');
  assert.match(purposeBudgetPrompt(conflict), /reserved amounts exceed your total/i);
  assert.deepEqual(purposeBudgetBreakdown(conflict), []);
  const resolved = advancePurposeBudget(conflict, 'Reserve ₹350 for gifts');
  assert.equal(purposeBudgetPrompt(resolved), '');
  const final = purposeBudgetBreakdown(resolved);
  assert.equal(final.reduce((sum, row) => sum + row.amount, 0), 600_000);
  assert.equal(final.find(row => row.label === 'Gifts').amount, 35_000);
  assert.match(purposeBudgetPrompt(advancePurposeBudget(draft, 'Reserve ₹2000 for rent')), /which category/i);
});

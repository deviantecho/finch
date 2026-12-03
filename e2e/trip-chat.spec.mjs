import { expect, test } from '@playwright/test';

const initialPrompt = 'plan a trip to malasiya';
const userDetails = 'delhi, in jan, 1, flight tickets going and back, stay, food, tourism';

async function openFinch(page) {
  const writes = [];
  await page.route('**/api/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path === '/api/workspace') {
      await route.fulfill({ json: { user: null, aiConfigured: true, storageConfigured: false } });
      return;
    }
    if (request.method() === 'GET') {
      await route.continue();
      return;
    }
    writes.push(`${request.method()} ${path}`);
    if (path === '/api/chat') {
      await route.fulfill({ json: { answer: null, reason: 'unavailable' } });
      return;
    }
    await route.abort('blockedbyclient');
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: /AI replies/i })).toHaveAttribute('aria-pressed', 'true');
  const demoBefore = await page.evaluate(() => localStorage.getItem('finch-demo-v1'));
  const card = page.locator('.chat-purpose-card');
  return {
    card,
    details: card.locator('dl[aria-label="Trip details"]'),
    question: card.locator('[data-trip-field]'),
    quote: card.locator('[data-trip-quote]'),
    thread: page.getByRole('log', { name: 'Conversation' }),
    async assertReadOnly() {
      expect(writes).toEqual([]);
      expect(await page.evaluate(() => localStorage.getItem('finch-demo-v1'))).toBe(demoBefore);
    },
  };
}

async function say(page, message) {
  const composer = page.getByRole('textbox', { name: 'Message Finch' });
  await composer.fill(message);
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.locator('.chat-message.chat-user').last()).toContainText(message.replace(/\s+/g, ' '));
}

async function startTrip(page, card, { destination = initialPrompt, cap = '1 lakh', minorCap = 10_000_000 } = {}) {
  await say(page, destination);
  await expect(card).toBeVisible();
  await say(page, cap);
  await expect(card).toHaveAttribute('data-purpose-total', String(minorCap));
}

test('accepts the exact Malaysia reply without relying on the provider', async ({ page }) => {
  const chat = await openFinch(page);
  await startTrip(page, chat.card);
  await expect(chat.question).toHaveCount(1);
  await expect(chat.question).toHaveAttribute('data-trip-field', 'origin');
  await say(page, userDetails);
  await expect(chat.card).toContainText(/malasiya|malaysia/i);
  await expect(chat.details).toContainText(/Delhi/i);
  await expect(chat.details).toContainText(/January|\bJan\b/i);
  await expect(chat.details).toContainText(/\b1\s+(?:person|travell?er)|travell?ers\s*[:·]?\s*1/i);
  await expect(chat.details).toContainText(/(?:flights|getting there and back)/i);
  await expect(chat.details).toContainText(/(?:tourism|activities)/i);
  await expect(chat.question).toHaveCount(1);
  await expect(chat.question).toHaveAttribute('data-trip-field', 'duration');
  await expect(chat.card).toHaveAttribute('data-purpose-total', '10000000');
  await expect(chat.thread).not.toContainText(/What money decision are you trying to make|Live AI is temporarily unavailable/i);
  await say(page, '5 nights');
  await expect(chat.details).toContainText(/5 nights/i);
  await expect(chat.quote).toHaveCount(1);
  await expect(chat.quote).toContainText(/(?:quote|total cost|whole-trip total)/i);
  await say(page, '₹38k');
  await expect(chat.card.locator('[data-purpose-cost="3800000"]')).toHaveCount(1);
  await expect(chat.card).toHaveAttribute('data-purpose-total', '10000000');
  await say(page, 'Make the budget ₹90,000');
  await expect(chat.card).toHaveAttribute('data-purpose-total', '9000000');
  await expect(chat.card.locator('[data-purpose-cost="3800000"]')).toHaveCount(1);
  await chat.assertReadOnly();
});

test('remembers split answers, treats a bare traveler count as a count, and handles corrections', async ({ page }) => {
  const chat = await openFinch(page);
  await startTrip(page, chat.card, { destination: 'Plan a trip to Japan', cap: '₹80,000', minorCap: 8_000_000 });
  await say(page, 'New Delhi');
  await expect(chat.details).toContainText(/New Delhi/i);
  await expect(chat.question).toHaveAttribute('data-trip-field', 'timing');
  await say(page, 'February 2027');
  await expect(chat.details).toContainText(/February 2027|Feb 2027/i);
  await expect(chat.question).toHaveAttribute('data-trip-field', 'duration');
  await say(page, '5 days and 6 nights');
  await expect(chat.details).not.toContainText(/5 days|6 nights/i);
  await expect(chat.question).toHaveAttribute('data-trip-field', 'duration');
  await say(page, '4 nights');
  await expect(chat.details).toContainText(/4 nights/i);
  await expect(chat.question).toHaveAttribute('data-trip-field', 'travelers');
  await say(page, '1');
  await expect(chat.details).toContainText(/\b1\s+(?:person|travell?er)|travell?ers\s*[:·]?\s*1/i);
  await expect(chat.card).toHaveAttribute('data-purpose-total', '8000000');
  await say(page, '2 travelers');
  await expect(chat.details).toContainText(/\b2\s+(?:people|travell?ers)|travell?ers\s*[:·]?\s*2/i);
  await expect(chat.details).toContainText(/New Delhi/i);
  await expect(chat.card).toHaveAttribute('data-purpose-total', '8000000');
  await chat.assertReadOnly();
});

test('accepts reordered labeled details and keeps a mobile planner readable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const chat = await openFinch(page);
  await startTrip(page, chat.card, { destination: 'Plan a trip to Greece' });
  await say(page, 'Travelers: 2\nDuration: 5 nights\nFrom: New Delhi\nWhen: February 2027\nCovers: airfare + stay + meals');
  await expect(chat.details).toContainText(/New Delhi/i);
  await expect(chat.details).toContainText(/February 2027|Feb 2027/i);
  await expect(chat.details).toContainText(/5 nights/i);
  await expect(chat.details).toContainText(/\b2\s+(?:people|travell?ers)|travell?ers\s*[:·]?\s*2/i);
  await expect(chat.details).toContainText(/meals|food/i);
  await expect(chat.card).not.toContainText(/how many (?:days|nights|people|travell?ers)/i);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await chat.assertReadOnly();
});

test('keeps ambiguous rates and quotes out of the whole-trip total and requires approval', async ({ page }) => {
  const chat = await openFinch(page);
  await startTrip(page, chat.card);
  await say(page, userDetails);
  await expect(chat.card).toContainText(/Delhi/i);
  await say(page, 'Hotel costs ₹2,500 per night');
  await expect(chat.card).toHaveAttribute('data-feasibility', 'invalid');
  await expect(chat.card.locator('[data-purpose-cost]')).toHaveCount(0);
  await expect(chat.card).toContainText(/(?:whole-trip|full trip|total for)/i);
  await say(page, 'Flights are ₹20,000 and ₹30,000 options');
  await expect(chat.card).toHaveAttribute('data-feasibility', 'invalid');
  await expect(chat.card.locator('[data-purpose-cost]')).toHaveCount(0);
  await say(page, 'Flights: ₹1,12,000; stay: ₹15,000.50');
  await expect(chat.card).toHaveAttribute('data-feasibility', 'over');
  await expect(chat.card).toContainText(/₹27,000\.50/);
  await expect(chat.card.getByRole('button', { name: /as savings goal/i })).toHaveCount(0);
  await say(page, 'Save as savings goal');
  await expect(chat.thread).toContainText(/(?:over|exceed)[^\n]+₹27,000\.50/i);
  await say(page, 'Flights cost ₹15,000');
  await expect(chat.card).toHaveAttribute('data-feasibility', 'partial');
  await expect(chat.card).toContainText(/₹69,999\.50/);
  await expect(chat.card).toHaveAttribute('data-purpose-total', '10000000');
  await chat.assertReadOnly();
});

test('rechecks a flight quote after changing the departure city', async ({ page }) => {
  const chat = await openFinch(page);
  await startTrip(page, chat.card);
  await say(page, 'Travelers: 1\nDuration: 5 nights\nFrom: Delhi\nWhen: January\nCovers: airfare');
  await expect(chat.details).toContainText(/Delhi/i);
  await say(page, 'Flights cost ₹30,000');
  await expect(chat.card).toHaveAttribute('data-feasibility', 'within');
  await expect(chat.card.locator('[data-purpose-cost="3000000"]')).toHaveCount(1);
  await say(page, 'From Mumbai');
  await expect(chat.details).toContainText(/Mumbai/i);
  await expect(chat.card).toHaveAttribute('data-feasibility', 'needs-costs');
  await expect(chat.card.locator('[data-purpose-cost="3000000"]')).toHaveCount(0);
  await say(page, 'Flights cost ₹34,000');
  await expect(chat.card).toHaveAttribute('data-feasibility', 'within');
  await expect(chat.card.locator('[data-purpose-cost="3400000"]')).toHaveCount(1);
  await chat.assertReadOnly();
});

test('answers a ledger question without consuming it or dropping the trip', async ({ page }) => {
  const chat = await openFinch(page);
  await startTrip(page, chat.card);
  await say(page, userDetails);
  await expect(chat.card).toContainText(/Delhi/i);
  await say(page, 'How much did I spend in November 2026?');
  await expect(chat.thread.locator('.chat-message.chat-finch').filter({ hasText: /(?:spending|expenses or refunds).{0,100}Nov(?:ember)? 2026/i })).toHaveCount(1);
  await expect(chat.card).toContainText(/malasiya|malaysia/i);
  await expect(chat.card).toContainText(/Delhi/i);
  await expect(chat.card).toHaveAttribute('data-purpose-total', '10000000');
  await chat.assertReadOnly();
});

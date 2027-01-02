import { expect, test } from '@playwright/test';

const guest = { user: null, version: 0, storageConfigured: true, aiConfigured: false };
const account = {
  ...guest, user: { name: 'Test', username: 'test' }, version: 7,
  state: { transactions: [], budgets: [], bills: [], goals: [], audit: [], currency: 'INR', openingBalance: 80000 },
};

const composer = page => page.getByRole('textbox', { name: 'Message Finch' });
const nav = async (page, name) => {
  if (await page.getByRole('button', { name: 'Open navigation' }).isVisible()) {
    await page.getByRole('button', { name: 'Open navigation' }).click();
  }
  await page.locator('[data-page="' + name + '"]').click();
};

async function say(page, text) {
  await composer(page).fill(text);
  await composer(page).press('Enter');
  await expect(page.locator('.chat-user').last()).toContainText(text);
}

test.beforeEach(async ({ page }) => {
  page.on('pageerror', error => { throw error; });
});

test('demo works without a database, answers follow-ups and never saves a draft implicitly', async ({ page }) => {
  await page.goto('/');
  const last = page.locator('.chat-finch').last();
  for (const [text, result] of [
    ['How much did I spend this month?', /November 2026 was ₹23,307/],
    ['Compare spending in October and November 2026', /₹19,186.+₹23,307.+₹4,121/],
    ['How much did I spend on food and transport in November 2026?', /₹7,840/],
    ['October', /₹3,360/],
    ['What did I spend on 2026-02-30?', /isn’t valid/],
    ['How can I stay within my food budget?', /₹1,470 over.+a day/],
    ['What bills are due before payday?', /next payday/],
    ['the 8th', /Spotify/],
    ['Can I afford a phone for 90k?', /shortfall/],
    ['What if it costs 20k?', /₹61,023 left/],
  ]) {
    await say(page, text);
    await expect(last).toContainText(result);
  }
  await say(page, 'I spent 250 on lunch yesterday');
  await say(page, 'actually 320');
  await expect(page.getByRole('log')).toContainText(/₹320 · Lunch · Food · 2026-11-29/);
  await say(page, 'cancel');
  expect(await page.evaluate(() => localStorage.getItem('finch-demo-v1'))).toBeNull();
});

test('dark mode follows the system, respects overrides and persists after reload', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  const root = page.locator('html');
  await expect(root).toHaveCSS('color-scheme', 'dark');
  await expect(composer(page)).toBeVisible();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(root).toHaveCSS('color-scheme', 'light');
  await page.getByLabel('Appearance', { exact: true }).selectOption('dark');
  await page.reload();
  await expect(root).toHaveCSS('color-scheme', 'dark');
  await nav(page, 'Settings');
  await expect(page.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Light' }).click();
  await expect(root).toHaveCSS('color-scheme', 'light');
  await page.getByRole('button', { name: 'System' }).click();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveCSS('color-scheme', 'dark');
});

test('narrow phone layout fits every section and the transaction editor in dark mode', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(composer(page)).toBeVisible();
  for (const name of ['Overview', 'Transactions', 'Budgets', 'Recurring bills', 'Money review', 'Savings goals', 'Settings', 'Ask Finch']) {
    await nav(page, name);
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), name).toBeLessThanOrEqual(1);
    if (name === 'Transactions') {
      await page.getByRole('button', { name: 'Add transaction' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      expect(await page.getByRole('dialog').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await page.keyboard.press('Escape');
    }
  }
});

test('the cached fallback opens offline and never caches requests for account data', async ({ page, context }) => {
  await page.goto('/');
  await expect(composer(page)).toBeVisible();
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  const paths = await page.evaluate(async () => {
    const cache = await caches.open((await caches.keys()).find(key => key.startsWith('finch-shell-')));
    return (await cache.keys()).map(request => new URL(request.url).pathname);
  });
  expect(paths.length).toBeGreaterThan(2);
  expect(paths.every(path => path === '/favicon.svg' || path.startsWith('/_next/static/'))).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Reconnect' })).toBeVisible();
  await say(page, 'How much did I spend this month?');
  await expect(page.getByRole('log')).toContainText('₹23,307');
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Reconnect' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('a transient server failure recovers on the second read without discarding typed text', async ({ page }) => {
  let reads = 0;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.addInitScript(() => localStorage.setItem('finch-workspace-mode', 'personal'));
  await page.route('**/api/workspace', async route => {
    if (++reads === 1) return route.fulfill({ status: 503, body: 'Unavailable' });
    await pending;
    await route.fulfill({ json: account });
  });
  await page.goto('/');
  await composer(page).pressSequentially('Draft');
  release();
  await expect(page.getByRole('button', { name: 'My workspace' })).toBeEnabled();
  await expect(composer(page)).toHaveValue('Draft');
  expect(reads).toBe(2);
});

test('a rate-limited workspace stays usable and reconnects only on request', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/workspace', route => ++reads === 1
    ? route.fulfill({ status: 429, body: 'Too Many Requests' }) : route.fulfill({ json: account }));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Reconnect' })).toBeVisible();
  expect(reads).toBe(1);
  await page.getByRole('button', { name: 'Reconnect' }).click();
  await expect(page.getByRole('button', { name: 'My workspace' })).toHaveAttribute('aria-pressed', 'true');
  expect(reads).toBe(2);
});

test('a lost save response leaves the draft intact and never retries the write', async ({ page }) => {
  let writes = 0;
  await page.addInitScript(() => localStorage.setItem('finch-workspace-mode', 'personal'));
  await page.route('**/api/workspace', route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: account });
    writes++;
    return route.abort();
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'My workspace' })).toHaveAttribute('aria-pressed', 'true');
  await say(page, 'I paid 350 for lunch');
  const save = page.getByRole('button', { name: 'Save draft' });
  await save.click();
  await expect(page.locator('.toast[role=alert]')).toContainText('confirm this save');
  await expect(save).toBeEnabled();
  expect(writes).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem('finch-demo-v1'))).toBeNull();
});

test('broken AI and review responses do not crash chat or block navigation', async ({ page }) => {
  await page.route('**/api/workspace', route => route.fulfill({ json: { ...guest, aiConfigured: true } }));
  await page.route('**/api/chat', route => route.fulfill({ json: { answer: { bad: true } } }));
  await page.route('**/api/review', route => route.fulfill({ json: { answer: 'Missing steps' } }));
  await page.goto('/');
  await expect(page.getByRole('button', { name: /AI replies/ })).toBeVisible();
  await say(page, 'Explain inflation');
  await expect(page.locator('.chat-finch').last()).toBeVisible();
  await nav(page, 'Money review');
  await page.getByRole('button', { name: 'Run money review' }).click();
  await expect(page.locator('.toast[role=alert]')).toContainText('Incomplete review');
  await nav(page, 'Ask Finch');
  await say(page, 'What is my biggest expense?');
  await expect(page.getByRole('log')).toContainText('₹12,000');
});

test('large ledgers page through records and search the full list', async ({ page }) => {
  await page.addInitScript(state => {
    state.transactions = Array.from({ length: 10000 }, (_, id) => ({
      id: String(id), amount: 1000, description: 'Purchase ' + id, date: '2026-11-03',
      type: 'expense', category: 'food', createdAt: '2026-11-03T00:00:00Z',
    }));
    localStorage.setItem('finch-demo-v1', JSON.stringify(state));
  }, account.state);
  await page.goto('/');
  await nav(page, 'Transactions');
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(50);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(rows.first()).toContainText('Purchase 50');
  await page.getByLabel('Search transactions').fill('Purchase 9999');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Purchase 9999');
});

test('older WebViews without currency discovery can still load the ledger', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Intl, 'supportedValuesOf', { value: undefined });
    Object.defineProperty(Intl, 'DisplayNames', { value: undefined });
  });
  await page.goto('/');
  await expect(composer(page)).toBeVisible();
  await nav(page, 'Settings');
  await expect(page.locator('#workspace-currency')).toHaveValue('INR');
  await expect(page.locator('#workspace-currency option[value="EUR"]')).toHaveCount(1);
});

test('blocked browser storage still allows changing appearance and using chat', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Storage unavailable', 'SecurityError'); },
    });
  });
  await page.goto('/');
  await expect(composer(page)).toBeVisible();
  await page.getByLabel('Appearance', { exact: true }).selectOption('dark');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await say(page, 'What was my income this month?');
  await expect(page.getByRole('log')).toContainText('₹42,000');
});

test('a returning browser can open Finch during a hosting 429', async ({ page, context, baseURL }) => {
  await page.goto('/');
  await expect(composer(page)).toBeVisible();
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  let limited = false;
  await context.route(baseURL + '/', route => {
    limited = true;
    return route.fulfill({ status: 429, body: 'Too Many Requests' });
  });
  await page.reload();
  expect(limited).toBe(true);
  await expect(composer(page)).toBeVisible();
  await say(page, 'How much did I spend this month?');
  await expect(page.getByRole('log')).toContainText('₹23,307');
});

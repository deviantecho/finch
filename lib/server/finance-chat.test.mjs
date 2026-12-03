import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const fixture = { configured: true, quotas: true, used: [] };
globalThis.__finchChatFixture = fixture;
const doubles = {
  '@/lib/server/auth': 'export const getAuthenticatedUser = async req => req.headers.get("cookie") === "finch-test=allow" ? { userId: "private-user" } : null;',
  '@/lib/server/database': 'export const storageConfigured = () => globalThis.__finchChatFixture.configured;',
  '@/lib/server/limits': 'export const consumeLimit = async scope => { globalThis.__finchChatFixture.used.push(scope); return globalThis.__finchChatFixture.quotas; }; export const visitorIdentity = () => "fixture-visitor";',
};
registerHooks({ resolve(specifier, context, next) {
  if (Object.hasOwn(doubles, specifier)) return { url: 'data:text/javascript,' + encodeURIComponent(doubles[specifier]), shortCircuit: true };
  if (specifier.startsWith('@/')) return next(new URL('../../' + specifier.slice(2) + '.ts', import.meta.url).href, context);
  if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
    try { return next(specifier + '.ts', context); } catch {}
  }
  return next(specifier, context);
} });
const { chatWithOpenRouter, typedChatHistory } = await import('./finance-chat.ts');
const { POST } = await import('../../app/api/chat/route.ts');

const mockChoice = (value, reason = 'stop') => Response.json({
  choices: [{ finish_reason: reason, message: { content: JSON.stringify(value) } }],
});
const result = (answer, fields = {}) => ({ answer, purpose: null, lookup: null, detail: null, ...fields });
const modelReply = (message, value) => chatWithOpenRouter({
  message, currency: 'INR', history: [], apiKey: 'synthetic-example-key',
  fetcher: async () => mockChoice(value),
});
const origin = new URL(process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || 'https://finch.test').origin;
const request = (body, headers = {}) => new Request(origin + '/api/chat', {
  method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body),
});

const personal = { mode: 'personal', currency: 'INR', message: 'How do I get ahead of irregular bills?', consent: true };

test('chat history keeps recent user messages and excludes assistant or tool text', () => {
  const turns = [
    ...Array.from({ length: 7 }, (_, i) => ({ role: 'user', content: ` message ${i} ` })),
    { role: 'assistant', content: 'Private ledger total' }, { role: 'tool', content: 'Gmail transaction' },
    { role: 'user', content: 'x'.repeat(1501) }, null,
  ];
  assert.deepEqual(typedChatHistory(turns), ['message 3', 'message 4', 'message 5', 'message 6']);
  assert.deepEqual(typedChatHistory(turns.concat(Array.from({ length: 4 }, () => ({ role: 'user', content: 'x'.repeat(1500) })))).map(text => text.length), [9, 9, 1500, 1500]);
});

test('purpose suggestions preserve source wording and guard read-only, recurring, debt and revision turns', async () => {
  const answer = 'What total are you comfortable with?';
  assert.deepEqual(await modelReply('Can we plan for shopping for a wedding?', result(answer, { purpose: 'SHOPPING  for a wedding' })),
    { answer, purpose: 'shopping for a wedding' });
  assert.deepEqual(await modelReply('Can we plan for shopping for a wedding?', result(answer, { purpose: 'wedding shopping' })), { answer });
  assert.deepEqual(await modelReply('Can we plan for weddings and birthdays?', result(answer, { purpose: 'wedding' })), { answer });
  for (const message of [
    'Can I afford to plan a wedding?', 'Change the plan for the wedding', 'Make a monthly budget for the wedding',
    'Help me plan a debt payoff before the wedding', 'Does it make sense to budget for the wedding?',
    'Could you review my plan for the wedding?', 'Explain what a wedding budget is.',
  ]) assert.deepEqual(await modelReply(message, result(answer, { purpose: 'wedding' })), { answer });
});

test('only allowlisted lookups survive and detail is copied from the current user turn', async () => {
  const answer = 'Finch can check your records.';
  const message = 'Did I spend less on C++ for August?';
  assert.deepEqual(await modelReply(message, result(answer, { lookup: 'compare', detail: 'C++ FOR August', purpose: 'August' })),
    { answer, lookup: 'compare', detail: 'C++ for August' });
  assert.deepEqual(await modelReply(message, result(answer, { lookup: 'compare', detail: 'last year' })), { answer, lookup: 'compare' });
  assert.deepEqual(await modelReply(message, result(answer, { lookup: 'export_records', detail: 'August' })), { answer });
  assert.deepEqual(await modelReply('What is a recurring bill?', result(answer, { lookup: 'bills' })), { answer });
});

test('model failures and truncated or malformed answers become unavailable', async () => {
  const message = 'Help me compare savings methods.';
  for (const fetcher of [
    async () => new Response('Provider details', { status: 429 }),
    async () => mockChoice(result('incomplete'), 'length'),
    async () => mockChoice({ answer: ' '.repeat(25) }),
    async () => Response.json({ choices: [{ message: { content: 'invalid JSON' } }] }),
    async () => { throw new Error('private provider error'); },
  ]) assert.equal(await chatWithOpenRouter({ message, currency: 'INR', history: [], apiKey: 'synthetic-example-key', fetcher }), null);
});

test('chat requires same-origin JSON, explicit consent, and a personal login', async () => {
  assert.equal((await POST(request(personal, { Origin: 'https://cross-origin.test' }))).status, 403);
  assert.equal((await POST(request({ ...personal, mode: 'demo', consent: 'true' }))).status, 400);
  assert.equal((await POST(request(personal))).status, 401);
  assert.equal((await POST(request({ ...personal, mode: 'demo', message: 'x'.repeat(1501) }))).status, 400);
});

test('provider sees only consented typed text and currency, and quota is checked first', async t => {
  const priorKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'synthetic-example-key';
  t.after(() => {
    if (priorKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = priorKey;
    fixture.quotas = true;
    fixture.configured = true;
  });
  const provider = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer synthetic-example-key');
    const { messages, response_format, tools } = JSON.parse(options.body);
    assert.equal(tools, undefined);
    assert.equal(response_format.json_schema.strict, true);
    assert.equal(messages.length, 2);
    assert.deepEqual(JSON.parse(messages[1].content), {
      currency: 'INR', earlierUserMessages: ['Some income comes in quarterly.'],
      previousLiveAnswer: 'Previous strategy. '.repeat(80).slice(0, 1200), currentMessage: personal.message,
    });
    return mockChoice(result('Build a buffer for the next bill cycle.'));
  });
  const browserPayload = {
    ...personal,
    previousAnswer: '  ' + 'Previous strategy. '.repeat(80) + '  ',
    history: [
      { role: 'user', content: 'Some income comes in quarterly.' },
      { role: 'assistant', content: 'Last month you spent ₹18,521.' },
    ],
    ledger: { transactions: ['mails from bank'] }, profile: { name: 'Only in Finch' }, cookie: 'also ignored',
  };
  const response = await POST(request(browserPayload, { Cookie: 'finch-test=allow' }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { answer: 'Build a buffer for the next bill cycle.' });
  assert.deepEqual(fixture.used, ['chat:user:private-user', 'review:global']);
  assert.equal(provider.mock.callCount(), 1);

  fixture.quotas = false;
  assert.equal((await POST(request(browserPayload, { Cookie: 'finch-test=allow' }))).status, 429);
  assert.equal(provider.mock.callCount(), 1);

  fixture.configured = false;
  assert.deepEqual(await (await POST(request({ ...personal, mode: 'demo' }))).json(), { answer: null, reason: 'unavailable' });
  assert.equal(provider.mock.callCount(), 1);
});

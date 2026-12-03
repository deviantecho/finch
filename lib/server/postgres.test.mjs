import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { PGlite } from "@electric-sql/pglite";
import { schemaSQL, initializeSchema } from "../../db/schema.mjs";

// PGlite runs real PostgreSQL in WASM. It is an in-memory test dependency only;
// deployed persistence always uses the configured remote PostgreSQL connection.
const database = new PGlite();
await database.exec(schemaSQL);
after(() => database.close());
const mockURL = "data:text/javascript,export const query=(...args)=>globalThis.__finchTestDatabase.query(...args);export const storageConfigured=()=>globalThis.__finchTestDatabase.configured";
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "./database" || specifier === "@/lib/server/database") return { url: mockURL, shortCircuit: true };
  if (specifier.startsWith("@/")) return next(new URL(`../../${specifier.slice(2)}.ts`, import.meta.url).href, context);
  if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) { try { return next(`${specifier}.ts`, context); } catch {} }
  return next(specifier, context);
} });
const { HttpError } = await import("./http.ts");
globalThis.__finchTestDatabase = {
  configured: true,
  async query(sql, values = []) {
    if (!this.configured) throw new HttpError(503, "Personal workspaces are not configured yet.");
    const result = await database.query(sql, values);
    return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
  },
};
const { readWorkspace, saveWorkspace, reserveReview } = await import("./workspace.ts");
const { getAuthenticatedUser, sessionCookie, sessionCookieName, sessionToken } = await import("./auth.ts");
const { digest, consumeLimit } = await import("./limits.ts");
const { emptyState } = await import("../finance.ts");
const workspaceAPI = await import("../../app/api/workspace/route.ts");
const registerAPI = await import("../../app/api/auth/register/route.ts");
const loginAPI = await import("../../app/api/auth/login/route.ts");
const logoutAPI = await import("../../app/api/auth/logout/route.ts");
const reviewAPI = await import("../../app/api/review/route.ts");
const plannerAPI = await import("../../app/api/plan/interpret/route.ts");
const request = (path, body, cookie, extra = {}) => new Request(`https://finch.test${path}`, { method: body === undefined ? "GET" : "POST", headers: { Origin: "https://finch.test", "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...extra }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const password = "synthetic-test-password-only";
async function account(username) {
  const response = await registerAPI.POST(request("/api/auth/register", { username, password, name: username }));
  assert.equal(response.status, 201, await response.clone().text());
  const cookie = response.headers.get("set-cookie").split(";")[0];
  return { response, cookie, user: await getAuthenticatedUser(request("/api/workspace", undefined, cookie)) };
}

test("schema initializes repeatedly without removing existing users", async () => {
  const client = { async query(sql) { return database.exec(sql); } };
  await initializeSchema(client);
  await initializeSchema(client);
  const result = await database.query("SELECT count(*)::int AS count FROM finch_users");
  assert.equal(result.rows[0].count, 0);
});

test("PostgreSQL owner isolation and optimistic versions prevent overwrites", async () => {
  const alice = randomUUID(), bob = randomUUID();
  await database.query("INSERT INTO finch_users(id,username,name,password_hash) VALUES ($1,'sql_alice','Alice','test'),($2,'sql_bob','Bob','test')", [alice, bob]);
  const first = emptyState(); first.openingBalance = 12345;
  assert.equal(await saveWorkspace(alice, first, 0), 1);
  assert.equal((await readWorkspace(alice)).state.openingBalance, 12345);
  assert.equal((await readWorkspace(bob)).state.openingBalance, 0);
  await assert.rejects(saveWorkspace(alice, first, 0), error => error.status === 409);
  const attempts = await Promise.allSettled([saveWorkspace(alice, first, 1), saveWorkspace(alice, first, 1)]);
  assert.equal(attempts.filter(x => x.status === "fulfilled").length, 1);
  assert.equal(attempts.find(x => x.status === "rejected").reason.status, 409);
  assert.equal((await readWorkspace(alice)).version, 2);
  await assert.rejects(readWorkspace(`${alice}' OR 1=1 --`));
});

test("PostgreSQL UPSERT quotas are atomic under concurrent attempts", async () => {
  const attempts = await Promise.allSettled(Array.from({ length: 8 }, () => reserveReview(request("/api/review"), null)));
  assert.equal(attempts.filter(x => x.status === "fulfilled").length, 5);
  assert.ok(attempts.filter(x => x.status === "rejected").every(x => x.reason.status === 429));
});

test("registration stores salted hashes and opaque sessions, never passwords or raw tokens", async () => {
  const first = await account("test_alice");
  const body = await first.response.json();
  assert.deepEqual(body.user, { name: "test_alice", username: "test_alice", email: "test_alice" });
  assert.equal(body.token, undefined); assert.equal(body.password, undefined);
  assert.match(first.response.headers.get("set-cookie"), /HttpOnly; SameSite=Lax; Max-Age=604800/);
  const token = sessionToken(request("/", undefined, first.cookie));
  const stored = await database.query("SELECT password_hash FROM finch_users WHERE id = $1", [first.user.userId]);
  assert.match(stored.rows[0].password_hash, /^scrypt:32768:8:3:/);
  assert.equal(stored.rows[0].password_hash.includes(password), false);
  const sessions = await database.query("SELECT token_hash FROM finch_sessions WHERE user_id = $1", [first.user.userId]);
  assert.equal(sessions.rows[0].token_hash, digest(token));
  assert.notEqual(sessions.rows[0].token_hash, token);
  const duplicate = await registerAPI.POST(request("/api/auth/register", { username: "TEST_ALICE", password }));
  assert.equal(duplicate.status, 409);
});

test("header impersonation and forged or duplicated cookies cannot authenticate", async () => {
  const impostor = request("/api/workspace", undefined, undefined, { "oai-authenticated-user-id": "alice", "oai-authenticated-user-email": "alice@example.test", "x-user-id": "alice" });
  assert.equal(await getAuthenticatedUser(impostor), null);
  const response = await workspaceAPI.GET(impostor);
  const body = await response.json();
  assert.equal(body.user, null); assert.equal(body.state, null);
  assert.equal(await getAuthenticatedUser(request("/", undefined, `${sessionCookieName()}=${"x".repeat(43)}`)), null);
  assert.equal(sessionToken(request("/", undefined, `${sessionCookieName()}=${"x".repeat(43)}; ${sessionCookieName()}=${"y".repeat(43)}`)), null);
});

test("login verifies the password, creates a new session, and logout revokes it", async () => {
  const wrong = await loginAPI.POST(request("/api/auth/login", { username: "test_alice", password: "wrong-password-value" }));
  const missing = await loginAPI.POST(request("/api/auth/login", { username: "missing_user", password: "wrong-password-value" }));
  assert.equal(wrong.status, 401); assert.equal(missing.status, 401);
  assert.deepEqual(await wrong.json(), await missing.json());
  const first = await loginAPI.POST(request("/api/auth/login", { username: "test_alice", password }));
  const second = await loginAPI.POST(request("/api/auth/login", { username: "test_alice", password }));
  assert.equal(first.status, 200); assert.equal(second.status, 200);
  const firstCookie = first.headers.get("set-cookie").split(";")[0];
  const secondCookie = second.headers.get("set-cookie").split(";")[0];
  assert.notEqual(firstCookie, secondCookie);
  assert.ok(await getAuthenticatedUser(request("/", undefined, firstCookie)));
  const logout = await logoutAPI.POST(request("/api/auth/logout", {}, firstCookie));
  assert.equal(logout.status, 200); assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
  assert.equal(await getAuthenticatedUser(request("/", undefined, firstCookie)), null);
  assert.ok(await getAuthenticatedUser(request("/", undefined, secondCookie)));
});

test("expired sessions fail closed and production cookies have secure host scope", async () => {
  const created = await account("expiry_test");
  await database.query("UPDATE finch_sessions SET expires_at = now() - interval '1 second' WHERE user_id = $1", [created.user.userId]);
  assert.equal(await getAuthenticatedUser(request("/", undefined, created.cookie)), null);
  const before = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = "production";
    const cookie = sessionCookie("test");
    assert.match(cookie, /^__Host-finch_session=/); assert.match(cookie, /; Secure$/); assert.match(cookie, /Path=\//); assert.doesNotMatch(cookie, /Domain=/);
  } finally { if (before === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = before; }
});

test("actual workspace routes scope updates to cookie owner and reject stale writes", async () => {
  const alice = await account("route_alice"), bob = await account("route_bob");
  const state = { ...emptyState(), currency: "KWD", openingBalance: 765432, planProfile: { priority: "saving", goalName: "Fictional laptop", goalTarget: 123000 } };
  const put = (cookie, version) => new Request("https://finch.test/api/workspace", { method: "PUT", headers: { Origin: "https://finch.test", "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify({ state, version, userId: bob.user.userId }) });
  assert.equal((await workspaceAPI.PUT(put(alice.cookie, 0))).status, 200);
  assert.equal((await workspaceAPI.PUT(put(alice.cookie, 0))).status, 409);
  const aliceState = (await (await workspaceAPI.GET(request("/api/workspace", undefined, alice.cookie))).json()).state;
  const bobState = (await (await workspaceAPI.GET(request("/api/workspace", undefined, bob.cookie))).json()).state;
  assert.equal(aliceState.openingBalance, 765432);
  assert.equal(aliceState.currency, "KWD");
  assert.deepEqual(aliceState.planProfile, state.planProfile);
  assert.equal(bobState.openingBalance, 0);
  assert.equal(bobState.currency, "INR");
  assert.equal(bobState.planProfile, undefined);
  assert.equal((await workspaceAPI.PUT(put("", 0))).status, 401);
});

test("auth endpoints reject cross-origin requests and oversized credentials", async () => {
  assert.equal((await registerAPI.POST(request("/api/auth/register", { username: "attacker", password }, undefined, { Origin: "https://evil.test" }))).status, 403);
  assert.equal((await registerAPI.POST(request("/api/auth/register", { username: "long_password", password: "x".repeat(5000) }))).status, 413);
  assert.equal((await loginAPI.POST(request("/api/auth/login", { username: "test_alice", password: "short" }))).status, 400);
});

test("login throttling is checked before expensive password verification", async () => {
  for (let i = 0; i < 15; i++) await consumeLimit("auth:account:throttled_user", 15, 15 * 60 * 1000);
  assert.equal((await loginAPI.POST(request("/api/auth/login", { username: "throttled_user", password }))).status, 429);
});

test("guided personal reviews require no provider consent; live personal reviews do", async () => {
  const user = await account("review_user");
  const before = process.env.OPENROUTER_API_KEY;
  try {
    delete process.env.OPENROUTER_API_KEY;
    const guided = await reviewAPI.POST(request("/api/review", { mode: "personal", month: "2026-11" }, user.cookie));
    assert.equal(guided.status, 200); assert.equal((await guided.json()).mode, "guided");
    process.env.OPENROUTER_API_KEY = "test-only-never-transmitted";
    const missingConsent = await reviewAPI.POST(request("/api/review", { mode: "personal", month: "2026-11" }, user.cookie));
    assert.equal(missingConsent.status, 400); assert.match((await missingConsent.json()).error, /Confirm/);
  } finally { if (before === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = before; }
});

test("a provider rejection returns a labeled guided review with the recorded totals", async (context) => {
  const user = await account("fallback_review_user");
  const before = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-only-never-transmitted";
  context.after(() => {
    if (before === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = before;
  });
  const provider = context.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: { message: "Private upstream billing details" } }, { status: 402 }));
  const state = emptyState();
  state.transactions.push({
    id: "fixture-row", type: "expense", amount: 25075, category: "food", description: "Synthetic groceries",
    date: "2026-11-10", createdAt: "2026-11-10T00:00:00Z",
  });
  const response = await reviewAPI.POST(request("/api/review", { mode: "demo", month: "2026-11", question: "Review my spending", state }, user.cookie));
  const review = await response.json();
  assert.equal(response.status, 200);
  assert.equal(review.mode, "guided");
  assert.match(review.answer, /Net spending is ₹250\.75/);
  assert.match(review.answer, /AI provider is unavailable/);
  assert.doesNotMatch(review.answer, /upstream billing details/);
  assert.equal(provider.mock.callCount(), 1);
});

test("personal Gmail records are reviewed without sending derived data to a provider", async (context) => {
  const user = await account("gmail_review_user");
  const before = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-only-never-transmitted";
  context.after(() => {
    if (before === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = before;
  });
  const provider = context.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected provider call with Gmail-derived ledger");
  });
  const state = emptyState();
  state.transactions.push({
    id: "gmail-" + "d".repeat(64), type: "expense", amount: 30000, category: "food", description: "Synthetic alert import",
    date: "2026-11-10", createdAt: "2026-11-10T10:00:00Z",
  });
  await saveWorkspace(user.user.userId, state, 0);
  const response = await reviewAPI.POST(request("/api/review", { mode: "personal", month: "2026-11", consent: true }, user.cookie));
  const review = await response.json();
  assert.equal(response.status, 200);
  assert.equal(review.mode, "guided");
  assert.match(review.answer, /Net spending is ₹300/);
  assert.match(review.answer, /includes Gmail imports/);
  const reply = await plannerAPI.POST(request("/api/plan/interpret", { mode: "personal", consent: true, currency: "INR", question: "priority", message: "Let's plan my spending" }, user.cookie));
  assert.equal(reply.status, 200);
  assert.deepEqual(await reply.json(), { signals: null });
  assert.equal(provider.mock.callCount(), 0);
});

test("planning interpretation requires consent and forwards only typed input, question and currency", async (context) => {
  const user = await account("planner_privacy_user");
  const before = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-only-never-transmitted";
  context.after(() => { if (before === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = before; });
  const wrapped = (response) => Response.json({ choices: [{ message: { content: JSON.stringify(response) }, finish_reason: 'stop' }] });
  const provider = context.mock.method(globalThis, "fetch", async (endpoint, options) => {
    assert.equal(endpoint, "https://openrouter.ai/api/v1/chat/completions");
    const payload = JSON.parse(options.body);
    assert.equal(payload.response_format.type, 'json_schema');
    assert.equal(payload.provider.require_parameters, true);
    assert.deepEqual(JSON.parse(payload.messages[1].content), { reply: 'I want a plan for my bills', question: 'priority', currency: 'INR' });
    return wrapped({ priority: 'bills', monthlyIncome: null, protectedCategories: ['salary'], unexpected: 'ignore this' });
  });
  const body = { mode: 'demo', currency: 'INR', question: 'priority', message: 'I want a plan for my bills', state: { privateRecord: 'should not be transmitted' } };
  assert.equal((await plannerAPI.POST(request('/api/plan/interpret', body))).status, 400);
  assert.equal((await plannerAPI.POST(request('/api/plan/interpret', { ...body, mode: 'personal', consent: true }))).status, 401);
  const accepted = await plannerAPI.POST(request('/api/plan/interpret', { ...body, consent: true }, user.cookie));
  assert.equal(accepted.status, 200);
  assert.deepEqual((await accepted.json()).signals, { priority: 'bills', incomeMode: null, goalName: null, monthlyIncome: null, goalTarget: null, protectedCategories: [] });
  assert.equal(provider.mock.callCount(), 1);
});

test("unconfigured storage exposes demo-only status without pretending persistence", async () => {
  globalThis.__finchTestDatabase.configured = false;
  try {
    const response = await workspaceAPI.GET(request("/api/workspace"));
    const body = await response.json();
    assert.equal(body.storageConfigured, false); assert.equal(body.aiConfigured, false); assert.equal(body.user, null);
    assert.equal((await registerAPI.POST(request("/api/auth/register", { username: "unconfigured", password }))).status, 503);
  } finally { globalThis.__finchTestDatabase.configured = true; }
});

#!/usr/bin/env node
// Read-only deployment checks. Optional FINCH_SMOKE_COOKIE is consumed from the
// environment and never printed; it is only sent to the supplied app origin.
// `--review` explicitly opts into one live model review if AI is configured.
// `--auth` signs in using FINCH_SMOKE_USERNAME/PASSWORD, then revokes that session.
import assert from "node:assert/strict";

const args = process.argv.slice(2);
const candidate = args.find(arg => !arg.startsWith("--")) || "http://127.0.0.1:5173";
const origin = new URL(candidate).origin;
if (!/^https?:$/.test(new URL(origin).protocol)) throw new Error("Use an HTTP(S) app URL.");
const runLive = args.includes("--review");
let cookie = process.env.FINCH_SMOKE_COOKIE;
let checks = 0;
let failures = 0;
const check = async (name, work) => {
  try { await work(); checks++; console.log(`PASS ${name}`); }
  catch (error) { failures++; console.error(`FAIL ${name}: ${error.message}`); }
};
const request = (path, options = {}) => fetch(new URL(path, origin), { ...options, redirect: "manual", signal: AbortSignal.timeout(options.timeout || 120000) });
const write = (path, body, method = "POST", authenticated = false) => request(path, { method, headers: { "Content-Type": "application/json", Origin: origin, ...(authenticated && cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
const read = async response => {
  assert.match(response.headers.get("content-type") || "", /application\/json/, "Expected JSON; app may require sign-in or may not be deployed yet.");
  return response.json();
};
let config = null;

if (args.includes("--local-auth")) throw new Error("Simulated sign-in was removed. Use --auth with FINCH_SMOKE_USERNAME and FINCH_SMOKE_PASSWORD.");
if (args.includes("--auth")) {
  if (!process.env.FINCH_SMOKE_USERNAME || !process.env.FINCH_SMOKE_PASSWORD) throw new Error("Set FINCH_SMOKE_USERNAME and FINCH_SMOKE_PASSWORD to an existing test account.");
  const signIn = await write("/api/auth/login", { username: process.env.FINCH_SMOKE_USERNAME, password: process.env.FINCH_SMOKE_PASSWORD });
  assert.equal(signIn.status, 200, "Test account sign-in failed.");
  cookie = signIn.headers.getSetCookie().map(value => value.split(";")[0]).join("; ");
  if (!cookie) throw new Error("The server did not supply a sign-in cookie.");
}

await check("health endpoint", async () => {
  const response = await request("/api/health");
  assert.equal(response.status, 200);
  assert.equal((await read(response)).status, "ok");
});
await check("anonymous workspace reveals no personal data", async () => {
  const response = await request("/api/workspace");
  assert.equal(response.status, 200);
  config = await read(response);
  assert.equal(config.user, null);
  assert.equal(config.state, null);
  assert.equal(typeof config.aiConfigured, "boolean");
  assert.equal(typeof config.storageConfigured, "boolean");
  assert.match(response.headers.get("cache-control") || "", /no-store/);
});
await check("Sites identity headers cannot impersonate a user", async () => {
  const response = await request("/api/workspace", { headers: { "oai-authenticated-user-id": "fake-user", "oai-authenticated-user-email": "fake@example.test" } });
  const result = await read(response);
  assert.equal(result.user, null); assert.equal(result.state, null);
});
await check("anonymous personal writes are rejected", async () => {
  assert.equal((await write("/api/workspace", { state: {}, version: 0 }, "PUT")).status, 401);
});
await check("anonymous personal reviews are rejected", async () => {
  assert.equal((await write("/api/review", { mode: "personal", month: "2026-11", question: "Review my finances." })).status, 401);
});
await check("cross-origin writes are rejected", async () => {
  const response = await request("/api/workspace", { method: "PUT", headers: { "Content-Type": "application/json", Origin: "https://untrusted.example" }, body: "{}" });
  assert.equal(response.status, 403);
});
await check("origin-less writes are rejected", async () => {
  const response = await request("/api/workspace", { method: "PUT", headers: { "Content-Type": "application/json" }, body: "{}" });
  assert.equal(response.status, 403);
});
await check("invalid review month is rejected", async () => {
  assert.equal((await write("/api/review", { mode: "demo", month: "2026-13", state: {} })).status, 400);
});
await check("malformed demo records are rejected", async () => {
  assert.equal((await write("/api/review", { mode: "demo", month: "2026-11", state: { transactions: [] } })).status, 400);
});

if (config && (!config.aiConfigured || runLive)) {
  await check(config.aiConfigured ? "live tool-based demo review" : "guided demo review", async () => {
    const state = { currency: "INR", openingBalance: 100000, budgets: [{ id: "b-food", category: "food", limit: 100000 }], bills: [], goals: [], audit: [], transactions: [{ id: "smoke-expense", type: "expense", amount: 25000, category: "food", description: "Synthetic grocery purchase", date: "2026-11-05", createdAt: "2026-11-05T10:00:00Z" }] };
    const response = await write("/api/review", { mode: "demo", month: "2026-11", question: "Summarize my recorded spending and remaining budget for November. Keep it brief.", state });
    const result = await read(response);
    assert.equal(response.status, 200, result.error || "Review did not complete.");
    assert.equal(result.mode, config.aiConfigured ? "live" : "guided");
    assert.equal(typeof result.answer, "string");
    assert.ok(result.answer.length > 15);
    assert.ok(Array.isArray(result.steps) && result.steps.length > 0);
    if (result.mode === "live") {
      assert.equal(result.computedSummary.expense, 25000);
      assert.equal(result.computedSummary.balance, 75000);
      assert.equal(result.computedSummary.remainingBudget, 75000);
    }
  });
} else if (config?.aiConfigured) console.log("SKIP live provider call (pass --review to opt into one model-backed review)");

if (cookie) await check("authenticated personal workspace read", async () => {
  const response = await request("/api/workspace", { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  const workspace = await read(response);
  assert.ok(workspace.user && typeof workspace.user.email === "string");
  assert.equal(typeof workspace.user.username, "string");
  assert.equal(workspace.state.currency, "INR");
  assert.equal(Number.isInteger(workspace.version), true);
});

if (cookie && config) await check(config.aiConfigured ? "live personal review requires explicit provider consent" : "guided personal review works without provider consent", async () => {
  const response = await write("/api/review", { mode: "personal", month: "2026-11", question: "Review my finances." }, "POST", true);
  const result = await read(response);
  if (config.aiConfigured) {
    assert.equal(response.status, 400);
    assert.match(result.error, /Confirm.*AI provider/);
  } else {
    assert.equal(response.status, 200);
    assert.equal(result.mode, "guided");
    assert.ok(typeof result.answer === "string" && result.answer.length > 15);
  }
});

if (cookie && args.includes("--auth")) await check("logout revokes the test session", async () => {
  const response = await write("/api/auth/logout", {}, "POST", true);
  assert.equal(response.status, 200);
  const revoked = await request("/api/workspace", { headers: { Cookie: cookie } });
  assert.equal((await read(revoked)).user, null);
});

console.log(`${checks} checks passed; ${failures} failed. No personal records were modified.`);
if (failures) process.exitCode = 1;

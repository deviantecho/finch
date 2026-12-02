import test from "node:test";
import assert from "node:assert/strict";
import { requireSameOrigin, requireReviewConsent, readJSON, validMonth, errorResponse, HttpError } from "./http.ts";

test("cross-origin and origin-less writes are rejected", () => {
  for (const origin of [undefined, "https://attacker.test", "null"]) {
    const headers = { "Content-Type": "application/json", ...(origin ? { Origin: origin } : {}) };
    assert.throws(() => requireSameOrigin(new Request("https://finch.test/api/workspace", { method: "PUT", headers, body: "{}" })), error => error.status === 403);
  }
});

test("same-origin JSON is accepted; form writes rejected", () => {
  const request = new Request("https://finch.test/api/workspace", { method: "PUT", headers: { Origin: "https://finch.test", "Content-Type": "application/json; charset=utf-8" }, body: "{}" });
  assert.doesNotThrow(() => requireSameOrigin(request));
  assert.throws(() => requireSameOrigin(new Request("https://finch.test/api/workspace", { method: "PUT", headers: { Origin: "https://finch.test", "Content-Type": "text/plain" }, body: "{}" })), error => error.status === 415);
});

test("canonical origin handles internal hosting URLs without trusting forged host headers", () => {
  const before = process.env.APP_URL;
  process.env.APP_URL = "https://finch.example";
  try {
    assert.doesNotThrow(() => requireSameOrigin(new Request("http://localhost:10000/api/workspace", { method: "PUT", headers: { Origin: "https://finch.example", "Content-Type": "application/json" }, body: "{}" })));
    assert.throws(() => requireSameOrigin(new Request("https://evil.example/api/workspace", { method: "PUT", headers: { Origin: "https://evil.example", "X-Forwarded-Host": "finch.example", "Content-Type": "application/json" }, body: "{}" })), error => error.status === 403);
  } finally { if (before === undefined) delete process.env.APP_URL; else process.env.APP_URL = before; }
});

test("streamed body limits apply without content length", async () => {
  await assert.rejects(readJSON(new Request("https://finch.test", { method: "POST", body: JSON.stringify({ x: "a".repeat(150) }) }), 100), error => error.status === 413);
});

test("JSON primitives and malformed content are rejected", async () => {
  for (const body of ["[]", "null", "1", "not json"]) {
    await assert.rejects(readJSON(new Request("https://finch.test", { method: "POST", body })), error => error.status === 400);
  }
  assert.deepEqual(await readJSON(new Request("https://finch.test", { method: "POST", body: '{"version":0}' })), { version: 0 });
});

test("invalid calendar months are rejected", () => {
  for (const value of ["2026-00", "2026-13", "26-01", "2026-1", null]) assert.throws(() => validMonth(value));
  assert.equal(validMonth("2026-11"), "2026-11");
});

test("unexpected errors never leak implementation details", async () => {
  const response = errorResponse(new Error("secret provider request"));
  assert.equal(response.status, 500);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal((await response.text()).includes("secret"), false);
  assert.equal(errorResponse(new HttpError(409, "Conflict")).status, 409);
});

test("live personal review requires explicit boolean consent", () => {
  for (const consent of [undefined, null, false, "true", 1, {}]) {
    assert.throws(() => requireReviewConsent("personal", consent, true), error => error.status === 400);
  }
  assert.doesNotThrow(() => requireReviewConsent("personal", true, true));
  assert.doesNotThrow(() => requireReviewConsent("demo", undefined, true));
});

test("guided personal review does not require provider consent", () => {
  for (const consent of [undefined, null, false]) {
    assert.doesNotThrow(() => requireReviewConsent("personal", consent, false));
  }
});

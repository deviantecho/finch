import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// visitorIdentity and digest do not touch the database; stub it so importing
// limits.ts never opens a pool.
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "./database") {
    return { url: "data:text/javascript,export const query=async()=>({rows:[],rowCount:0});", shortCircuit: true };
  }
  return next(specifier, context);
} });

const { digest, visitorIdentity } = await import("./limits.ts");

function requestWithForwardedFor(value) {
  return new Request("https://finch.test/api/review", {
    headers: value === undefined ? {} : { "x-forwarded-for": value },
  });
}

function withRender(value, run) {
  const before = process.env.RENDER;
  if (value === undefined) delete process.env.RENDER;
  else process.env.RENDER = value;
  try { run(); } finally {
    if (before === undefined) delete process.env.RENDER;
    else process.env.RENDER = before;
  }
}

test("forwarded addresses are ignored off Render so quotas cannot be spoofed", () => {
  withRender(undefined, () => {
    assert.equal(visitorIdentity(requestWithForwardedFor("203.0.113.7")), "shared-anonymous");
  });
  withRender("false", () => {
    assert.equal(visitorIdentity(requestWithForwardedFor("203.0.113.7")), "shared-anonymous");
  });
});

test("on Render the first forwarded address identifies the visitor", () => {
  withRender("true", () => {
    assert.equal(visitorIdentity(requestWithForwardedFor("203.0.113.7, 198.51.100.2")), "203.0.113.7");
    assert.equal(visitorIdentity(requestWithForwardedFor(" 2001:db8::1 ")), "2001:db8::1");
  });
});

test("on Render a missing or malformed forwarded address falls back to the shared quota", () => {
  withRender("true", () => {
    assert.equal(visitorIdentity(requestWithForwardedFor(undefined)), "shared-anonymous");
    assert.equal(visitorIdentity(requestWithForwardedFor("not-an-ip")), "shared-anonymous");
    assert.equal(visitorIdentity(requestWithForwardedFor("999.0.113.7")), "shared-anonymous");
  });
});

test("digest is a stable sha256 hex string that separates scopes", () => {
  assert.match(digest("review:visitor:203.0.113.7"), /^[a-f0-9]{64}$/);
  assert.equal(digest("review:global"), digest("review:global"));
  assert.notEqual(digest("review:global"), digest("review:user:1"));
});

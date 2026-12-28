import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({ resolve(specifier, context, next) {
  if (specifier === "./http") return next(specifier + ".ts", context);
  return next(specifier, context);
} });

const { hashPassword, validatePassword, verifyPassword } = await import("./password.ts");

test("validatePassword accepts 12 to 128 characters and rejects anything else", () => {
  assert.equal(validatePassword("a".repeat(12)), "a".repeat(12));
  assert.equal(validatePassword("a".repeat(128)), "a".repeat(128));
  for (const value of ["a".repeat(11), "a".repeat(129), "", 123456789012, null, undefined]) {
    assert.throws(() => validatePassword(value), error => error.status === 400);
  }
  // Multibyte characters count once each toward the character limit.
  assert.equal(validatePassword("é".repeat(128)).length, 128);
});

test("hashPassword stores a scrypt record that verifies only the right password", async () => {
  const stored = await hashPassword("correct horse battery staple");
  assert.match(stored, /^scrypt:32768:8:3:[a-f0-9]{32}:[a-f0-9]{128}$/);
  assert.equal(await verifyPassword("correct horse battery staple", stored), true);
  assert.equal(await verifyPassword("correct horse battery staple!", stored), false);
  // A fresh salt each time, so identical passwords never store identically.
  assert.notEqual(await hashPassword("correct horse battery staple"), stored);
});

test("verifyPassword rejects malformed and missing stored hashes", async () => {
  assert.equal(await verifyPassword("correct horse battery staple", "not-a-hash"), false);
  assert.equal(await verifyPassword("correct horse battery staple", "scrypt:16384:8:1:" + "0".repeat(32) + ":" + "0".repeat(128)), false);
  // Unknown users still pay for a derivation against the dummy hash, then fail.
  assert.equal(await verifyPassword("correct horse battery staple", null), false);
});

test("hashPassword refuses passwords outside the accepted length", async () => {
  await assert.rejects(hashPassword("short"), error => error.status === 400);
});

test("a third concurrent derivation is turned away instead of queueing", async () => {
  const attempts = [hashPassword("concurrent-password-one"), hashPassword("concurrent-password-two"), hashPassword("concurrent-password-three")];
  const results = await Promise.allSettled(attempts);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 2);
  const rejected = results.filter(result => result.status === "rejected");
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.status, 429);
});

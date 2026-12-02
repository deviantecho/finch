import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { HttpError } from "./http";

// OWASP scrypt profile: 32 MiB, r=8, p=3. Async crypto keeps Node responsive.
const parameters = { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 };
let activeDerivations = 0;
async function derive(password: string, salt: string): Promise<Buffer> {
  if (activeDerivations >= 2) throw new HttpError(429, "Sign-in is busy. Please wait a moment and try again.");
  activeDerivations++;
  try {
    return await new Promise<Buffer>((resolve, reject) => scrypt(password, salt, 64, parameters, (error, key) => error ? reject(error) : resolve(key)));
  } finally { activeDerivations--; }
}

export function validatePassword(value: unknown): string {
  if (typeof value !== "string" || value.length < 12 || value.length > 128 || Buffer.byteLength(value, "utf8") > 512) throw new HttpError(400, "Use a password between 12 and 128 characters.");
  return value;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const key = await derive(validatePassword(password), salt);
  return `scrypt:32768:8:3:${salt}:${key.toString("hex")}`;
}

const dummyHash = `scrypt:32768:8:3:${"0".repeat(32)}:${"0".repeat(128)}`;
export async function verifyPassword(password: string, storedHash: string | null): Promise<boolean> {
  const stored = storedHash || dummyHash;
  const match = /^scrypt:32768:8:3:([a-f0-9]{32}):([a-f0-9]{128})$/.exec(stored);
  if (!match) return false;
  // Unknown users perform the same expensive derivation as known users.
  const key = await derive(validatePassword(password), match[1]);
  return timingSafeEqual(key, Buffer.from(match[2], "hex")) && storedHash !== null;
}

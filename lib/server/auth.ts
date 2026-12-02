import { randomBytes, randomUUID } from "node:crypto";
import { query, storageConfigured } from "./database";
import { consumeLimit, digest, visitorIdentity } from "./limits";
import { hashPassword, validatePassword, verifyPassword } from "./password";
import { HttpError } from "./http";

export type AuthUser = { userId: string; username: string; name: string; email: string };
const sessionLifetime = 7 * 24 * 60 * 60;
export function sessionCookieName(): string { return process.env.NODE_ENV === "production" ? "__Host-finch_session" : "finch_session"; }

export function sessionToken(request: Request): string | null {
  const name = sessionCookieName();
  const entries = (request.headers.get("cookie") || "").split(";").map(part => part.trim()).filter(part => part.startsWith(`${name}=`));
  if (entries.length !== 1) return null;
  const token = entries[0].slice(name.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export function sessionCookie(token: string, clear = false): string {
  return `${sessionCookieName()}=${clear ? "" : token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${clear ? 0 : sessionLifetime}${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;
}

export function normalizeUsername(value: unknown): string {
  if (typeof value !== "string") throw new HttpError(400, "Enter your username.");
  const username = value.trim().toLowerCase();
  if (!/^[a-z0-9_-]{3,32}$/.test(username)) throw new HttpError(400, "Use 3–32 letters, numbers, underscores or hyphens for your username.");
  return username;
}

export function publicUser(user: AuthUser) { return { name: user.name, email: user.email, username: user.username }; }

export async function getAuthenticatedUser(request: Request): Promise<AuthUser | null> {
  const token = sessionToken(request);
  if (!token || !storageConfigured()) return null;
  const { rows } = await query<{ id: string; username: string; name: string }>("SELECT u.id, u.username, u.name FROM finch_sessions s JOIN finch_users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > now()", [digest(token)]);
  const user = rows[0];
  // Compatibility only: email contains a username, not a verified address.
  return user ? { userId: user.id, username: user.username, name: user.name, email: user.username } : null;
}

async function throttleAuth(request: Request, username: string, registering: boolean): Promise<void> {
  const quarterHour = 15 * 60 * 1000;
  if (!await consumeLimit(`auth:account:${username}`, 15, quarterHour)
    || !await consumeLimit(`auth:visitor:${visitorIdentity(request)}`, 40, quarterHour)
    || !await consumeLimit("auth:global", 120, quarterHour)
    || (registering && !await consumeLimit("register:global", 50, 24 * 60 * 60 * 1000))) {
    throw new HttpError(429, "Too many sign-in attempts. Please try again later.");
  }
}

async function createSession(user: AuthUser) {
  const token = randomBytes(32).toString("base64url");
  await query("INSERT INTO finch_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3::timestamptz)", [digest(token), user.userId, new Date(Date.now() + sessionLifetime * 1000).toISOString()]);
  return { user, token };
}

export async function register(request: Request, body: Record<string, unknown>) {
  const username = normalizeUsername(body.username);
  const password = validatePassword(body.password);
  const name = body.name === undefined || body.name === "" ? username : body.name;
  if (typeof name !== "string" || !name.trim() || name.trim().length > 60 || /[\u0000-\u001f]/.test(name)) throw new HttpError(400, "Use a display name between 1 and 60 characters.");
  await throttleAuth(request, username, true);
  const passwordHash = await hashPassword(password);
  const id = randomUUID();
  const { rowCount } = await query("INSERT INTO finch_users (id, username, name, password_hash) VALUES ($1, $2, $3, $4) ON CONFLICT (username) DO NOTHING RETURNING id", [id, username, name.trim(), passwordHash]);
  if (rowCount !== 1) throw new HttpError(409, "That username is unavailable. Choose another or sign in.");
  return createSession({ userId: id, username, name: name.trim(), email: username });
}

export async function login(request: Request, body: Record<string, unknown>) {
  const username = normalizeUsername(body.username);
  const password = validatePassword(body.password);
  await throttleAuth(request, username, false);
  const { rows } = await query<{ id: string; username: string; name: string; password_hash: string }>("SELECT id, username, name, password_hash FROM finch_users WHERE username = $1", [username]);
  const user = rows[0];
  if (!await verifyPassword(password, user?.password_hash ?? null) || !user) throw new HttpError(401, "The username or password is incorrect.");
  return createSession({ userId: user.id, username: user.username, name: user.name, email: user.username });
}

export async function logout(request: Request): Promise<void> {
  const token = sessionToken(request);
  if (token && storageConfigured()) await query("DELETE FROM finch_sessions WHERE token_hash = $1", [digest(token)]);
}

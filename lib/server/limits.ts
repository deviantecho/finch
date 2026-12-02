import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { query } from "./database";

export function digest(value: string): string { return createHash("sha256").update(value).digest("hex"); }

export function visitorIdentity(request: Request): string {
  // Only Render's edge is trusted to provide a forwarded address. On other
  // hosts anonymous visitors share a quota until a trusted proxy is configured.
  if (process.env.RENDER !== "true") return "shared-anonymous";
  const address = request.headers.get("x-forwarded-for")?.split(",")[0].trim();
  return address && isIP(address) ? address : "shared-anonymous";
}

let lastCleanup = 0;
export async function consumeLimit(scope: string, maximum: number, windowMs: number): Promise<boolean> {
  const now = Date.now();
  const bucket = Math.floor(now / windowMs);
  const key = `${bucket}:${digest(scope)}`;
  const expires = new Date((bucket + 1) * windowMs).toISOString();
  const { rowCount } = await query("INSERT INTO finch_rate_limits (key, count, expires_at) VALUES ($1, 1, $3::timestamptz) ON CONFLICT (key) DO UPDATE SET count = finch_rate_limits.count + 1 WHERE finch_rate_limits.count < $2 RETURNING count", [key, maximum, expires]);
  if (now - lastCleanup > 60 * 60 * 1000) {
    lastCleanup = now;
    await query("DELETE FROM finch_rate_limits WHERE expires_at < now()");
    await query("DELETE FROM finch_sessions WHERE expires_at < now()");
  }
  return rowCount === 1;
}

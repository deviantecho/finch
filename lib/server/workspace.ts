import { emptyState, validateState, type FinanceState } from "@/lib/finance";
import { query } from "./database";
import { HttpError } from "./http";
import { consumeLimit, visitorIdentity } from "./limits";

export async function readWorkspace(userId: string): Promise<{ state: FinanceState; version: number }> {
  const { rows } = await query<{ state_json: unknown; version: number }>("SELECT state_json, version FROM finch_workspaces WHERE user_id = $1", [userId]);
  if (!rows[0]) return { state: emptyState(), version: 0 };
  return { state: validateState(rows[0].state_json), version: rows[0].version };
}

export async function saveWorkspace(userId: string, state: FinanceState, version: number): Promise<number> {
  const payload = JSON.stringify(state);
  const result = version === 0
    ? await query("INSERT INTO finch_workspaces (user_id, state_json, version) VALUES ($1, $2::jsonb, 1) ON CONFLICT (user_id) DO NOTHING RETURNING version", [userId, payload])
    : await query("UPDATE finch_workspaces SET state_json = $1::jsonb, version = version + 1, updated_at = now() WHERE user_id = $2 AND version = $3 RETURNING version", [payload, userId, version]);
  if (result.rowCount !== 1) throw new HttpError(409, "Your workspace changed in another tab. Reload before making more changes.");
  return Number(result.rows[0].version);
}

export async function reserveReview(request: Request, userId: string | null): Promise<void> {
  const day = 24 * 60 * 60 * 1000;
  const identity = userId ? `user:${userId}` : `visitor:${visitorIdentity(request)}`;
  if (!await consumeLimit(`review:${identity}`, userId ? 20 : 5, day)) throw new HttpError(429, "Today's AI review limit has been reached. Your finance tools remain available; try another review tomorrow.");
  if (!await consumeLimit("review:global", 100, day)) throw new HttpError(429, "The demo's daily AI allowance has been used. Please try tomorrow.");
}

import { getAuthenticatedUser, publicUser } from "@/lib/server/auth";
import { storageConfigured } from "@/lib/server/database";
import { validateState } from "@/lib/finance";
import { json, errorResponse, HttpError, readJSON, requireSameOrigin } from "@/lib/server/http";
import { readWorkspace, saveWorkspace } from "@/lib/server/workspace";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const user = await getAuthenticatedUser(request);
    const config = { aiConfigured: Boolean(process.env.OPENROUTER_API_KEY) && storageConfigured(), storageConfigured: storageConfigured() };
    if (!user) return json({ user: null, state: null, version: 0, ...config });
    const workspace = await readWorkspace(user.userId);
    return json({ user: publicUser(user), ...workspace, ...config });
  } catch (error) { return errorResponse(error); }
}

export async function PUT(request: Request) {
  try {
    requireSameOrigin(request);
    const user = await getAuthenticatedUser(request);
    if (!user) throw new HttpError(401, "Sign in to save your personal workspace.");
    const body = await readJSON(request);
    if (!Number.isSafeInteger(body.version) || Number(body.version) < 0 || Number(body.version) > 2147483646) throw new HttpError(400, "A valid workspace version is required.");
    let state;
    try { state = validateState(body.state); }
    catch { throw new HttpError(400, "Some finance records are invalid. Check amounts, dates, and required fields."); }
    const version = await saveWorkspace(user.userId, state, Number(body.version));
    return json({ version, savedAt: new Date().toISOString() });
  } catch (error) { return errorResponse(error); }
}

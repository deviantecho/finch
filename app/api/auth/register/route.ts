import { publicUser, register, sessionCookie } from "@/lib/server/auth";
import { errorResponse, json, readJSON, requireSameOrigin } from "@/lib/server/http";

export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const { user, token } = await register(request, await readJSON(request, 4096));
    const response = json({ user: publicUser(user) }, 201);
    response.headers.set("Set-Cookie", sessionCookie(token));
    return response;
  } catch (error) { return errorResponse(error); }
}

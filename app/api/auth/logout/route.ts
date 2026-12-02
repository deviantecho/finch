import { logout, sessionCookie } from "@/lib/server/auth";
import { errorResponse, json, readJSON, requireSameOrigin } from "@/lib/server/http";

export const runtime = "nodejs";
export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    await readJSON(request, 4096);
    await logout(request);
    const response = json({ signedOut: true });
    response.headers.set("Set-Cookie", sessionCookie("", true));
    return response;
  } catch (error) { return errorResponse(error); }
}

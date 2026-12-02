export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

export function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) return json({ error: error.message }, error.status);
  return json({ error: "The request could not be completed. Please try again." }, 500);
}

export function requireSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  // Render forwards to an internal Node address. Pin writes to the public origin.
  const configuredURL = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL;
  const site = configuredURL ? new URL(configuredURL).origin : new URL(request.url).origin;
  if (!origin || origin !== site) throw new HttpError(403, "This action must originate from Finch.");
  const type = request.headers.get("content-type")?.split(";")[0].trim();
  if (type !== "application/json") throw new HttpError(415, "Send JSON data.");
}

export async function readJSON(request: Request, limit = 1_500_000): Promise<Record<string, unknown>> {
  if (Number(request.headers.get("content-length")) > limit) throw new HttpError(413, "The upload is too large.");
  if (!request.body) throw new HttpError(400, "A request body is required.");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new HttpError(413, "The upload is too large.");
    }
    text += decoder.decode(value, { stream: true });
  }
  text += decoder.decode();
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("object required");
    return value;
  } catch {
    throw new HttpError(400, "The request contains invalid JSON.");
  }
}

export function validMonth(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) {
    throw new HttpError(400, "Choose a valid review month.");
  }
  return value;
}

export function requireReviewConsent(mode: string, consent: unknown, liveAIConfigured: boolean): void {
  if (liveAIConfigured && mode === "personal" && consent !== true) {
    throw new HttpError(400, "Confirm that selected transaction details may be sent to the AI provider before reviewing your personal workspace.");
  }
}

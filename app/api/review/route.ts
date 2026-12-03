import { getAuthenticatedUser } from "@/lib/server/auth";
import { isGmailTransaction } from "@/lib/bank-alert";
import { storageConfigured } from "@/lib/server/database";
import { validateState, reviewFinance, type FinanceState } from "@/lib/finance";
import { ReviewProviderUnavailable, runFinanceAgent } from "@/lib/server/agent";
import { json, errorResponse, HttpError, readJSON, requireSameOrigin, requireReviewConsent, validMonth } from "@/lib/server/http";
import { readWorkspace, reserveReview } from "@/lib/server/workspace";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const body = await readJSON(request);
    if (body.mode !== "demo" && body.mode !== "personal") throw new HttpError(400, "Choose a demo or personal workspace.");
    const month = validMonth(body.month);
    const question = body.question === undefined ? "Review my money this month: spending changes, upcoming bills and one useful next step." : body.question;
    if (typeof question !== "string" || question.trim().length < 3 || question.length > 1500) throw new HttpError(400, "Ask a question between 3 and 1,500 characters.");
    const user = await getAuthenticatedUser(request);
    const liveAIConfigured = Boolean(process.env.OPENROUTER_API_KEY) && storageConfigured();
    let state: FinanceState;
    if (body.mode === "personal") {
      if (!user) throw new HttpError(401, "Sign in to review your personal finances.");
      state = (await readWorkspace(user.userId)).state;
    } else {
      try { state = validateState(body.state); }
      catch { throw new HttpError(400, "The demo data is invalid. Reset the demo and try again."); }
    }
    const guided = (note: string) => {
      const report = reviewFinance(state, month);
      const answer = [report.summary, ...report.findings.map(finding => finding.title + ": " + finding.detail), note].join("\n\n");
      return json({ mode: "guided", answer, steps: report.tools, findings: report.findings });
    };
    if (state.transactions.some(isGmailTransaction)) {
      return guided("This rules-based review includes Gmail imports and runs without an external AI provider.");
    }
    if (!liveAIConfigured) return guided("This is a rules-based review. Live AI is not configured.");
    requireReviewConsent(body.mode, body.consent, liveAIConfigured);
    await reserveReview(request, user?.userId ?? null);
    try {
      return json(await runFinanceAgent({ state, month, question: question.trim(), apiKey: process.env.OPENROUTER_API_KEY!, model: process.env.OPENROUTER_MODEL }));
    } catch (error) {
      if (!(error instanceof ReviewProviderUnavailable)) throw error;
      return guided("The AI provider is unavailable. These guided checks summarize the ledger. Try another AI review later.");
    }
  } catch (error) { return errorResponse(error); }
}

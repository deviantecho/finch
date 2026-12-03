import { isGmailTransaction } from '@/lib/bank-alert';
import { isSupportedCurrency } from '@/lib/finance';
import { PLAN_QUESTIONS } from '@/lib/plan-intake';
import { getAuthenticatedUser } from '@/lib/server/auth';
import { storageConfigured } from '@/lib/server/database';
import { errorResponse, HttpError, json, readJSON, requireSameOrigin } from '@/lib/server/http';
import { interpretWithOpenRouter } from '@/lib/server/plan-interpretation';
import { readWorkspace, reserveReview } from '@/lib/server/workspace';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const body = await readJSON(request, 5_000);
    if (body.mode !== 'demo' && body.mode !== 'personal') throw new HttpError(400, 'Choose a workspace.');
    if (body.consent !== true) throw new HttpError(400, 'Allow OpenRouter to interpret your reply first.');
    const question = PLAN_QUESTIONS.find(value => value === body.question);
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!question || !isSupportedCurrency(body.currency) || !message || message.length > 500) throw new HttpError(400, 'Provide a planning answer up to 500 characters.');
    const user = await getAuthenticatedUser(request);
    if (body.mode === 'personal') {
      if (!user) throw new HttpError(401, 'Sign in to use AI-assisted replies in your workspace.');
      const { state } = await readWorkspace(user.userId);
      if (state.currency !== body.currency) throw new HttpError(409, 'Your workspace currency changed. Reload and try again.');
      if (state.transactions.some(isGmailTransaction)) return json({ signals: null });
    }
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey || !storageConfigured()) return json({ signals: null });
    await reserveReview(request, user?.userId ?? null);
    const signals = await interpretWithOpenRouter({ message, question, currency: body.currency, apiKey, model: process.env.OPENROUTER_MODEL });
    return json({ signals });
  } catch (error) { return errorResponse(error); }
}

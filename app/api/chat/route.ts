import { isSupportedCurrency } from '@/lib/finance';
import { getAuthenticatedUser } from '@/lib/server/auth';
import { storageConfigured } from '@/lib/server/database';
import { chatWithOpenRouter, typedChatHistory } from '@/lib/server/finance-chat';
import { errorResponse, HttpError, json, readJSON, requireSameOrigin } from '@/lib/server/http';
import { consumeLimit, visitorIdentity } from '@/lib/server/limits';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  try {
    requireSameOrigin(request);
    const body = await readJSON(request, 24_000);
    if (body.mode !== 'demo' && body.mode !== 'personal') throw new HttpError(400, 'Choose a workspace.');
    if (body.consent !== true) throw new HttpError(400, 'Allow OpenRouter to answer your typed messages first.');

    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message || message.length > 1500 || !isSupportedCurrency(body.currency)) {
      throw new HttpError(400, 'Choose a workspace currency and enter a message up to 1,500 characters.');
    }

    const user = await getAuthenticatedUser(request);
    if (body.mode === 'personal' && !user) throw new HttpError(401, 'Sign in to use live chat in your workspace.');
    const apiKey = process.env.OPENROUTER_API_KEY;
    const unavailable = { answer: null, reason: 'unavailable' };
    if (!apiKey || !storageConfigured()) return json(unavailable);

    const day = 24 * 60 * 60 * 1000;
    const identity = user ? `user:${user.userId}` : `visitor:${visitorIdentity(request)}`;
    if (!await consumeLimit(`chat:${identity}`, user ? 20 : 5, day) || !await consumeLimit('review:global', 100, day)) {
      throw new HttpError(429, 'Today’s live AI allowance is used up. You can still use the guided finance tools.');
    }

    const previousLiveAnswer = typeof body.previousAnswer === 'string' ? body.previousAnswer.trim().slice(0, 1200) : '';
    const reply = await chatWithOpenRouter({
      message, currency: body.currency, history: typedChatHistory(body.history), previousLiveAnswer,
      apiKey, model: process.env.OPENROUTER_MODEL,
    });
    return json(reply ?? unavailable);
  } catch (error) { return errorResponse(error); }
}

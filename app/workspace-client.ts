import { validateState } from '@/lib/finance';

export type AccountUser = { name: string; email: string; username?: string };
type WorkspaceResponse = {
  user: AccountUser | null;
  state: unknown;
  version: number;
  aiConfigured: boolean;
  storageConfigured: boolean;
};

export function preferredWorkspace() {
  try { return localStorage.getItem('finch-workspace-mode'); } catch { return null; }
}

export function rememberWorkspace(mode: 'personal' | 'demo') {
  try { localStorage.setItem('finch-workspace-mode', mode); } catch { /* Tab-only preference. */ }
}

export async function responseBody<T>(response: Response, fallback: string): Promise<T> {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || typeof data !== 'object' || Array.isArray(data)) {
    if (!response.ok && typeof data?.error === 'string') throw new Error(data.error);
    throw new Error(fallback);
  }
  return data as T;
}

// Only retry reads. A lost reply to a write may mean the server already saved it.
export async function loadWorkspace(signal?: AbortSignal) {
  const message = 'Finch couldn’t reach your account. The demo is still available.';
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController();
    const stop = () => controller.abort();
    const timer = setTimeout(stop, 12_000);
    signal?.addEventListener('abort', stop);
    try {
      const response = await fetch('/api/workspace', { signal: controller.signal, cache: 'no-store' });
      if (response.status === 429) throw new Error('Finch is busy. Try connecting again in a moment.');
      if (response.status >= 500 && !attempt) {
        await new Promise(resolve => setTimeout(resolve, 750));
        if (signal?.aborted) throw new Error(message);
        continue;
      }
      const data = await responseBody<WorkspaceResponse>(response, message);
      if (typeof data.aiConfigured !== 'boolean' || typeof data.storageConfigured !== 'boolean') throw new Error(message);
      if (data.user && (typeof data.user.name !== 'string' || !Number.isSafeInteger(data.version))) throw new Error(message);
      return { ...data, state: data.user ? validateState(data.state) : null };
    } catch (error) {
      if (signal?.aborted) throw error;
      if (error instanceof TypeError || controller.signal.aborted) {
        if (!attempt && navigator.onLine) continue;
        throw new Error(message);
      }
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
  }
}

export async function saveWorkspace(state: unknown, version: number) {
  const uncertain = 'Couldn’t confirm this save. Reload your workspace and check the latest records before trying again.';
  const response = await fetch('/api/workspace', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state, version }), signal: AbortSignal.timeout(30_000),
  }).catch(() => { throw new Error(uncertain); });
  if (response.status === 409) throw new Error('This workspace changed in another tab. Reload before trying again. Your change was not saved.');
  const data = await responseBody<{ version: number }>(response, uncertain);
  if (data.version !== version + 1) throw new Error(uncertain);
  return data.version;
}

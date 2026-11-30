import { LLMError, type FetchLike } from './types.js';

/** POST JSON with a timeout; maps HTTP failures to LLMError with a retryable flag. */
export async function postJson(
  fetchImpl: FetchLike,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: combined,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new LLMError(`Request to ${new URL(url).host} failed: ${msg}`, undefined, true);
  }
  const text = await res.text();
  if (!res.ok) {
    const retryable = res.status === 408 || res.status === 409 || res.status === 429 || res.status >= 500;
    throw new LLMError(`${new URL(url).host} returned ${res.status}: ${text.slice(0, 500)}`, res.status, retryable);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new LLMError(`${new URL(url).host} returned non-JSON body: ${text.slice(0, 200)}`, res.status, true);
  }
}

export function joinUrl(base: string, path: string): string {
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

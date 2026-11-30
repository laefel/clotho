import type { ExperimentDTO, PlayerDTO, RatingValue, ThreadDetail, TreeResponse } from '../../server/api-types';

export type * from '../../server/api-types';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(method !== 'GET' ? { 'x-clotho': '1' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) throw new ApiError(data.message ?? `Request failed (${res.status})`, res.status, data.error ?? 'error');
  return data as T;
}

export type ThreadAction = 'deeper' | 'widen' | 'follow' | 'dismiss' | 'pause' | 'drop' | 'revive' | 'retry';
export type PlayerCommand = 'pause' | 'resume' | 'next' | 'previous';

export const api = {
  tree: () => request<TreeResponse>('GET', '/api/tree'),
  experiment: () => request<ExperimentDTO>('GET', '/api/experiment'),
  thread: (id: number) => request<ThreadDetail>('GET', `/api/threads/${id}`),
  startSeed: (prompt: string) => request<{ threadId: number }>('POST', '/api/seeds', { prompt }),
  threadAction: (id: number, action: ThreadAction) => request<{ ok: true }>('POST', `/api/threads/${id}/${action}`),
  addNote: (threadId: number, text: string, trackId?: string | null) =>
    request<{ id: number }>('POST', `/api/threads/${threadId}/notes`, { text, trackId }),
  deleteNote: (id: number) => request<void>('DELETE', `/api/notes/${id}`),
  rate: (roundId: number, trackId: string, value: RatingValue | null) =>
    request<{ ok: true }>('POST', '/api/ratings', { roundId, trackId, value }),
  player: () => request<PlayerDTO>('GET', '/api/player'),
  play: (roundId: number, position = 0) => request<{ ok: true }>('POST', '/api/player/play', { roundId, position }),
  playerCommand: (command: PlayerCommand) => request<{ ok: true }>('POST', `/api/player/${command}`),
  logout: () => fetch('/auth/logout', { method: 'POST' }),
};

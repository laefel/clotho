import { createContext, useContext } from 'react';
import type { PlayerDTO } from './api';

export interface AppContextValue {
  /** Bumped after every mutation so views refetch. */
  version: number;
  bump(): void;
  toast(message: string, kind?: 'info' | 'error'): void;
  /** Report an API error as a toast (sends you to sign-in on 401). */
  fail(err: unknown): void;
  player: PlayerDTO | undefined;
  refreshPlayer(): void;
  openNote(threadId: number, threadName: string, trackId?: string | null, trackName?: string): void;
  go(hash: string): void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('AppContext missing');
  return ctx;
}

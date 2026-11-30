import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, type PlayerDTO } from './api';
import { AppContext, type AppContextValue } from './context';
import { ExperimentView } from './components/ExperimentView';
import { Home } from './components/Home';
import { Login } from './components/Login';
import { PlayerBar } from './components/PlayerBar';
import { NoteSheet, SeedSheet } from './components/Sheets';
import { ThreadView } from './components/ThreadView';
import { usePolled, useRoute } from './hooks';

interface NoteTarget {
  threadId: number;
  threadName: string;
  trackId?: string | null;
  trackName?: string;
}

export function App() {
  const [route, go] = useRoute();
  const [version, setVersion] = useState(0);
  const [toastState, setToast] = useState<{ message: string; kind: 'info' | 'error' } | null>(null);
  const [note, setNote] = useState<NoteTarget | null>(null);
  const [seedOpen, setSeedOpen] = useState(false);
  const [player, setPlayer] = useState<PlayerDTO>();
  const playerReload = useRef<() => void>(() => {});
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const bump = useCallback(() => setVersion((v) => v + 1), []);
  const toast = useCallback((message: string, kind: 'info' | 'error' = 'info') => {
    setToast({ message, kind });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  // Poll faster while the agent is working, slowly otherwise.
  const [fast, setFast] = useState(false);
  const tree = usePolled(() => api.tree(), fast ? 2500 : 20_000, [version]);
  const building = tree.data?.threads.some((t) => t.building) ?? false;
  useEffect(() => setFast(building), [building]);

  const fail = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) {
        void tree.reload();
        return;
      }
      toast(err instanceof Error ? err.message : 'Something went wrong', 'error');
    },
    [toast, tree],
  );

  const ctx: AppContextValue = useMemo(
    () => ({
      version,
      bump,
      toast,
      fail,
      player,
      refreshPlayer: () => playerReload.current(),
      openNote: (threadId, threadName, trackId, trackName) => setNote({ threadId, threadName, trackId, trackName }),
      go,
    }),
    [version, bump, toast, fail, player, go],
  );

  if (tree.error instanceof ApiError && tree.error.status === 401) return <Login />;
  if (!tree.data) {
    return (
      <div className="login">
        <span className="eyebrow">{tree.error ? 'Could not reach Clotho. Retrying…' : 'Loading…'}</span>
      </div>
    );
  }

  return (
    <AppContext.Provider value={ctx}>
      <div className="app">
        {route.name === 'thread' ? (
          <ThreadView key={route.id} id={route.id} threads={tree.data.threads} />
        ) : route.name === 'experiment' ? (
          <ExperimentView />
        ) : (
          <Home tree={tree.data} tab={route.tab} onNewSeed={() => setSeedOpen(true)} />
        )}
      </div>
      <PlayerBar onPlayer={setPlayer} registerReload={(fn) => (playerReload.current = fn)} />
      {note && (
        <NoteSheet
          target={note}
          onClose={() => setNote(null)}
          onSaved={() => {
            setNote(null);
            toast(`Note saved to ${note.threadName}. It steers this thread and its branches.`);
            bump();
          }}
        />
      )}
      {seedOpen && (
        <SeedSheet
          onClose={() => setSeedOpen(false)}
          onStarted={(id) => {
            setSeedOpen(false);
            bump();
            go(`#/thread/${id}`);
          }}
        />
      )}
      {toastState && (
        <div role="status" className={`toast${toastState.kind === 'error' ? ' error' : ''}`}>
          {toastState.message}
        </div>
      )}
    </AppContext.Provider>
  );
}

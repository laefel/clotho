import { useCallback, useEffect, useRef, useState } from 'react';

/** Hash routes: #/ (home), #/map, #/thread/:id, #/experiment */
export type Route = { name: 'home'; tab: 'active' | 'map' } | { name: 'thread'; id: number } | { name: 'experiment' };

function parse(hash: string): Route {
  const m = hash.match(/^#\/thread\/(\d+)/);
  if (m) return { name: 'thread', id: Number(m[1]) };
  if (hash.startsWith('#/experiment')) return { name: 'experiment' };
  return { name: 'home', tab: hash.startsWith('#/map') ? 'map' : 'active' };
}

export function useRoute(): [Route, (hash: string) => void] {
  const [route, setRoute] = useState(() => parse(window.location.hash));
  useEffect(() => {
    const onChange = () => {
      setRoute(parse(window.location.hash));
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  const go = useCallback((hash: string) => {
    window.location.hash = hash;
  }, []);
  return [route, go];
}

export function useVisible(): boolean {
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
  return visible;
}

/**
 * Loads data and keeps it fresh: refetches when `deps` change, every
 * `intervalMs` while the page is visible, and when the page becomes visible.
 */
export function usePolled<T>(
  load: () => Promise<T>,
  intervalMs: number,
  deps: unknown[],
): { data: T | undefined; error: unknown; reload: () => Promise<void>; setData: (d: T) => void } {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<unknown>();
  const visible = useVisible();
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    try {
      setData(await loadRef.current());
      setError(undefined);
    } catch (err) {
      setError(err);
    }
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void reload(), [reload, ...deps]);

  useEffect(() => {
    if (!visible || !intervalMs) return;
    void reload();
    const id = setInterval(() => void reload(), intervalMs);
    return () => clearInterval(id);
  }, [visible, intervalMs, reload]);

  return { data, error, reload, setData };
}

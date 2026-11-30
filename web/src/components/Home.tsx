import { api, type ThreadStatus, type ThreadSummary, type TreeResponse } from '../api';
import { useApp } from '../context';

const STATUS_LABEL: Record<ThreadStatus, string> = {
  seed: 'Seed',
  active: 'Active',
  quiet: 'Quiet',
  proposed: 'Proposed',
  paused: 'Paused',
  dropped: 'Dropped',
  dismissed: 'Not now',
};

export function StatusPill({ thread }: { thread: ThreadSummary }) {
  const status = thread.building && thread.status !== 'seed' ? 'building' : thread.status;
  const label = status === 'building' ? 'Building' : STATUS_LABEL[thread.status];
  return <span className={`pill pill-${status}`}>{label}</span>;
}

export function metaLine(t: ThreadSummary): string {
  if (t.status === 'proposed') return 'Proposed from your likes';
  if (t.status === 'dismissed') return 'You said not now';
  if (t.building && !t.total) return 'Building round 1';
  if (!t.total) return 'No rounds yet';
  return `${t.liked} of ${t.total} liked`;
}

function path(t: ThreadSummary, byId: Map<number, ThreadSummary>): string {
  const names: string[] = [];
  let p = t.parentId;
  while (p !== null) {
    const parent = byId.get(p);
    if (!parent) break;
    names.unshift(parent.name);
    p = parent.parentId;
  }
  return names.join(' › ');
}

function Strip({ thread }: { thread: ThreadSummary }) {
  // The strip shows counts, not order: liked, passed, then still to rate.
  const squares = [
    ...Array.from({ length: thread.liked }, () => 'up'),
    ...Array.from({ length: thread.passed }, () => 'down'),
    ...Array.from({ length: thread.unrated }, () => 'todo'),
  ].slice(0, 40);
  return (
    <span className="strip" aria-label={`${thread.liked} liked, ${thread.passed} passed, ${thread.unrated} to rate`}>
      {squares.map((s, i) => (
        <span
          key={i}
          className={`sq${s === 'down' ? ' sq-down' : ''}`}
          style={s === 'up' ? { background: thread.color, borderColor: thread.color } : undefined}
        />
      ))}
    </span>
  );
}

function ThreadCard({ thread, crumb, nowPlaying }: { thread: ThreadSummary; crumb: string; nowPlaying: boolean }) {
  const { go } = useApp();
  const failed = thread.latestRound?.status === 'failed';
  return (
    <button className="card" onClick={() => go(`#/thread/${thread.id}`)} aria-label={`Open ${thread.name}`}>
      {crumb && <span className="crumb">{crumb}</span>}
      <span className="card-head">
        <span className="display" style={{ fontSize: 28 }}>
          {thread.name}
        </span>
        <span className="kind-pill">
          <span className="dot" style={{ background: thread.color }} />
          {thread.kind}
        </span>
      </span>
      {thread.description && <span style={{ fontSize: 14, color: 'var(--muted)' }}>{thread.description}</span>}
      {thread.building ? (
        <>
          <span className="small">Building round {(thread.latestRound?.number ?? 0) + (thread.latestRound?.status === 'building' ? 0 : 1)}…</span>
          <span className="sweep-track">
            <span className="sweep" style={{ background: thread.color }} />
          </span>
        </>
      ) : (
        <Strip thread={thread} />
      )}
      <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)' }}>
        Level {thread.level}
        {thread.latestRound ? ` · Round ${thread.latestRound.number}` : ''}
        {thread.total ? ` · ${thread.liked} liked · ${thread.unrated} to rate` : ''}
      </span>
      {failed && <span className="error-text small">Last round failed. Open to retry.</span>}
      {nowPlaying && <span style={{ fontSize: 13, fontWeight: 700 }}>Playing from this thread now</span>}
    </button>
  );
}

function Proposed({ thread, crumb }: { thread: ThreadSummary; crumb: string }) {
  const { bump, fail, toast } = useApp();
  const act = (action: 'follow' | 'dismiss') =>
    api
      .threadAction(thread.id, action)
      .then(() => {
        if (action === 'follow') toast(`Following ${thread.name}. Its first round is being built.`);
        bump();
      })
      .catch(fail);
  return (
    <div className="card card-proposed">
      <span className="crumb" style={{ color: 'var(--magenta-ink)' }}>
        {crumb} ›
      </span>
      <span className="display" style={{ fontSize: 26 }}>
        {thread.name}
      </span>
      <span style={{ fontSize: 14, color: '#333' }}>{thread.rationale || thread.description}</span>
      <div className="btn-row" style={{ marginTop: 4 }}>
        <button className="btn btn-primary" onClick={() => act('follow')}>
          Follow
        </button>
        <button className="btn" onClick={() => act('dismiss')}>
          Not now
        </button>
      </div>
    </div>
  );
}

function MapView({ threads }: { threads: ThreadSummary[] }) {
  const { go } = useApp();
  const kids = new Map<number | null, ThreadSummary[]>();
  for (const t of threads) kids.set(t.parentId, [...(kids.get(t.parentId) ?? []), t]);
  const rows: Array<{ t: ThreadSummary; depth: number }> = [];
  const walk = (t: ThreadSummary, depth: number) => {
    rows.push({ t, depth });
    for (const k of kids.get(t.id) ?? []) walk(k, depth + 1);
  };
  for (const root of kids.get(null) ?? []) walk(root, 0);

  return (
    <section style={{ display: 'flex', flexDirection: 'column' }}>
      <span className="small" style={{ paddingBottom: 6 }}>
        {threads.length} threads from {(kids.get(null) ?? []).length} seeds. Tap any to open it.
      </span>
      {rows.map(({ t, depth }) => {
        const dim = t.status === 'paused' || t.status === 'dropped' || t.status === 'dismissed';
        return (
          <button
            key={t.id}
            className={`map-row${depth === 0 ? ' root' : ''}`}
            style={{ paddingLeft: 4 + Math.max(0, depth - 1) * 22 }}
            onClick={() => go(`#/thread/${t.id}`)}
          >
            {depth > 0 && <span className="elbow" aria-hidden="true" />}
            <span className="dot" style={{ background: t.color }} />
            <span style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontSize: 15, fontWeight: t.status === 'active' ? 700 : 500, color: dim ? 'var(--faint)' : 'var(--ink)' }}>
                {t.name}
              </span>
              <span className="tiny">
                {t.kind} · {metaLine(t)}
              </span>
            </span>
            <StatusPill thread={t} />
          </button>
        );
      })}
    </section>
  );
}

export function Home({ tree, tab, onNewSeed }: { tree: TreeResponse; tab: 'active' | 'map'; onNewSeed: () => void }) {
  const { go, player } = useApp();
  const threads = tree.threads;
  const byId = new Map(threads.map((t) => [t.id, t]));
  const seeds = threads.filter((t) => t.parentId === null).sort((a, b) => b.createdAt - a.createdAt);
  const live = threads.filter((t) => t.status === 'active' || (t.status !== 'seed' && t.building));
  const proposed = threads.filter((t) => t.status === 'proposed');
  const rootOf = (t: ThreadSummary) => t.rootId;
  const maxLevel = threads.reduce((m, t) => Math.max(m, t.level), 0);

  return (
    <div className="screen">
      <div className="home-head">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span className="eyebrow">Exploring</span>
          <h1 className="poster-title">CLOTHO</h1>
          <span style={{ fontSize: 14, color: 'var(--muted)' }}>
            {seeds.length} {seeds.length === 1 ? 'seed' : 'seeds'} · {live.length} active · {proposed.length} proposed
            {maxLevel > 1 ? ` · up to ${maxLevel} levels deep` : ''}
          </span>
        </div>
        <button className="btn" onClick={onNewSeed} style={{ flex: 'none', fontSize: 14 }}>
          New seed
        </button>
      </div>

      {tree.user.needsReconnect && (
        <div className="card" style={{ background: 'var(--yellow)', borderColor: 'var(--ink)' }} role="status">
          <span style={{ fontWeight: 700 }}>Reconnect Spotify to save your likes</span>
          <span style={{ fontSize: 14 }}>Clotho can now add every 👍 to your Liked Songs. Spotify needs you to approve that once.</span>
          <a className="btn btn-primary" href="/auth/login" style={{ alignSelf: 'flex-start' }}>
            Reconnect Spotify
          </a>
        </div>
      )}

      <div className="tabs">
        <button aria-pressed={tab === 'active'} onClick={() => go('#/')}>
          Active
        </button>
        <button aria-pressed={tab === 'map'} onClick={() => go('#/map')}>
          Map
        </button>
      </div>

      {!seeds.length && (
        <div className="empty">
          <span className="display" style={{ fontSize: 28 }}>
            Plant a seed
          </span>
          <span>Tell Clotho what you want to hear, like "make me a cumbia playlist". Rate what it plays, and it grows threads from what you like.</span>
          <button className="btn btn-primary btn-big" onClick={onNewSeed}>
            Start a seed
          </button>
        </div>
      )}

      {tab === 'map' ? (
        <MapView threads={threads} />
      ) : (
        <>
          {seeds.length > 0 && (
            <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                <h2 className="section-title">Where you're listening</h2>
                <span className="legend">
                  <span>
                    <span className="sq" style={{ width: 12, height: 12, borderRadius: 3, background: 'var(--ink)' }} />
                    Liked
                  </span>
                  <span>
                    <span className="sq sq-down" style={{ width: 12, height: 12, borderRadius: 3 }} />
                    Passed
                  </span>
                  <span>
                    <span className="sq" style={{ width: 12, height: 12, borderRadius: 3 }} />
                    To rate
                  </span>
                </span>
              </div>
              {seeds.map((seed) => {
                const cards = live.filter((t) => rootOf(t) === seed.id).sort((a, b) => b.level - a.level);
                return (
                  <div key={seed.id} style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 6 }}>
                    <button className="seed-band" onClick={() => go(`#/thread/${seed.id}`)} aria-label={`Open the ${seed.name} seed`}>
                      <span className="display">{seed.name.toUpperCase()}</span>
                      <span className="meta">
                        {seed.building ? 'working…' : cards.length ? `${cards.length} active ›` : 'rate & grow ›'}
                      </span>
                    </button>
                    {cards.map((t) => (
                      <ThreadCard key={t.id} thread={t} crumb={path(t, byId)} nowPlaying={player?.match?.threadId === t.id} />
                    ))}
                  </div>
                );
              })}
            </section>
          )}

          {proposed.length > 0 && (
            <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <h2 className="section-title">Proposed branches</h2>
                <span className="small">Spotted where your likes cluster</span>
              </div>
              {proposed.map((t) => (
                <Proposed key={t.id} thread={t} crumb={path(t, byId)} />
              ))}
            </section>
          )}

          {seeds.length > 0 && (
            <div className="menu-row">
              <button className="link-btn" onClick={() => go('#/map')}>
                Paused and quiet threads are on the map
              </button>
              <button className="link-btn" onClick={() => go('#/experiment')}>
                Leads test results
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

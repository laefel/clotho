import { useEffect, useState, type ReactNode } from 'react';
import { api, type RatingValue, type RoundDetail, type ThreadAction, type ThreadDetail, type ThreadSummary } from '../api';
import { useApp } from '../context';
import { usePolled } from '../hooks';
import { metaLine, StatusPill } from './Home';
import { Back, Close, Play, ThumbDown, ThumbUp } from './Icons';

const MODE_LABEL: Record<RoundDetail['mode'], string> = { seed: 'first round', first: 'first round', deeper: 'deeper', widen: 'wider' };

function TrackList({ round, color, onRate }: { round: RoundDetail; color: string; onRate: (trackId: string, value: RatingValue | null) => void }) {
  const { player, refreshPlayer, fail } = useApp();
  const playAt = (position: number) => api.play(round.id, position).then(refreshPlayer).catch(fail);
  return (
    <ol className="tracks">
      {round.tracks.map((t, i) => {
        const now = player?.track?.id === t.id && player.match?.roundId === round.id;
        const up = t.rating === 'up';
        const down = t.rating === 'down';
        return (
          <li key={t.id} className={`track${now ? ' now' : ''}`}>
            <button className="track-main" onClick={() => playAt(i)} aria-label={`Play ${t.name} by ${t.artists.join(', ')}`}>
              <span className="track-num">{i + 1}</span>
              <span className="track-text">
                <span className="track-title">{t.name}</span>
                <span style={{ fontSize: 14, color: 'var(--muted)' }}>{t.artists.join(', ')}</span>
                {t.why && <span style={{ fontSize: 13, color: 'var(--faint)', marginTop: 2 }}>{t.why}</span>}
                {now && <span style={{ fontSize: 12, fontWeight: 700, marginTop: 4 }}>Playing now</span>}
                {down && t.ratingSource === 'skip' && <span className="tiny">Skipped early, counted as a pass</span>}
                {t.inLibrary && <span className="tiny" style={{ fontWeight: 700 }}>Already in your Liked Songs</span>}
              </span>
            </button>
            <div className="thumbs">
              <button className="thumb down" aria-label="Not for me" aria-pressed={down} onClick={() => onRate(t.id, down ? null : 'down')}>
                <ThumbDown />
              </button>
              <button
                className="thumb"
                aria-label="More like this"
                aria-pressed={up}
                style={up ? { background: color, borderColor: color, color: '#fff' } : undefined}
                onClick={() => onRate(t.id, up ? null : 'up')}
              >
                <ThumbUp />
              </button>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function ActionPanel({ detail, onAction }: { detail: ThreadDetail; onAction: (a: ThreadAction) => void }) {
  const { refreshPlayer, fail, openNote } = useApp();
  const t = detail.thread;
  const latest = detail.rounds[0];
  const ready = detail.rounds.find((r) => r.status === 'ready');
  const parent = detail.path.at(-1);
  const near = [parent?.name, ...detail.siblings.filter((s) => s.status === 'active' || s.status === 'quiet').map((s) => s.name)]
    .filter(Boolean)
    .slice(0, 3)
    .join(', ');
  const canNote = t.status === 'seed' || t.status === 'active' || t.status === 'quiet';

  let body: ReactNode;
  if (t.building) {
    body = (
      <>
        <span style={{ fontWeight: 700, fontSize: 16 }}>
          {latest?.status === 'building'
            ? `Building ${latest.number === 1 ? 'the first round' : `round ${latest.number}`}…`
            : 'Growing threads from your likes…'}
        </span>
        <span className="sweep-track">
          <span className="sweep" style={{ background: t.color }} />
        </span>
        <span className="small">Picking tracks, then checking each one exists on Spotify. This takes a minute or so.</span>
      </>
    );
  } else if (latest?.status === 'failed') {
    body = (
      <>
        <span className="error-text">Round {latest.number} failed</span>
        <span className="small">{latest.error}</span>
        <button className="btn btn-primary" onClick={() => onAction('retry')}>
          Try again
        </button>
      </>
    );
  } else if (t.status === 'seed') {
    body = (
      <>
        <div className="btn-grid">
          <button className="btn btn-primary btn-big" disabled={!ready} onClick={() => ready && api.play(ready.id).then(refreshPlayer).catch(fail)}>
            <Play size={18} /> Play
          </button>
          <button className="btn btn-big" onClick={() => onAction('deeper')}>
            Grow threads
          </button>
        </div>
        <span className="small">Rate what you hear, then grow: Clotho starts a thread wherever several likes cluster and proposes the rest.</span>
      </>
    );
  } else if (t.status === 'active') {
    body = (
      <>
        <button className="btn btn-primary btn-big" disabled={!ready} onClick={() => ready && api.play(ready.id).then(refreshPlayer).catch(fail)}>
          <Play size={18} /> Play round {ready?.number ?? ''}
        </button>
        <div className="btn-grid">
          <button className="btn btn-big" onClick={() => onAction('deeper')}>
            Go deeper
          </button>
          <button className="btn btn-big" onClick={() => onAction('widen')}>
            Widen
          </button>
        </div>
        <span className="small">
          Go deeper: more obscure, same direction, from {t.liked} {t.liked === 1 ? 'like' : 'likes'}, {t.passed}{' '}
          {t.passed === 1 ? 'pass' : 'passes'} and {detail.notes.length} {detail.notes.length === 1 ? 'note' : 'notes'}.
          {near ? ` Widen: more from ${near}.` : ''}
        </span>
      </>
    );
  } else if (t.status === 'quiet') {
    body = (
      <>
        <span style={{ fontWeight: 700, fontSize: 16 }}>Quiet: its branches took over</span>
        <span className="small">New rounds come from the branches below. Notes here still steer all of them.</span>
        <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => onAction('revive')}>
          Resume this thread
        </button>
      </>
    );
  } else if (t.status === 'proposed' || t.status === 'dismissed') {
    body = (
      <>
        <span style={{ fontWeight: 700, fontSize: 16 }}>{t.status === 'dismissed' ? 'You said not now. You can still follow it.' : 'Proposed by Clotho'}</span>
        <div className="btn-row">
          <button className="btn btn-primary" onClick={() => onAction('follow')}>
            Follow
          </button>
          {t.status === 'proposed' && (
            <button className="btn" onClick={() => onAction('dismiss')}>
              Not now
            </button>
          )}
        </div>
      </>
    );
  } else {
    body = (
      <>
        <span style={{ fontWeight: 700, fontSize: 16 }}>
          {t.status === 'paused' ? 'Paused' : 'Dropped'} · {metaLine(t)}
        </span>
        <button className="btn" style={{ alignSelf: 'flex-start' }} onClick={() => onAction('revive')}>
          Revive
        </button>
      </>
    );
  }

  return (
    <div className={`panel${latest?.status === 'failed' && !t.building ? ' panel-error' : ''}`}>
      {body}
      {t.notice && !t.building && <span className="error-text small">{t.notice}</span>}
      {detail.notes.length > 0 && <Notes detail={detail} />}
      {canNote && (
        <button className="link-btn" onClick={() => openNote(t.id, t.name)}>
          Add a note for this thread
        </button>
      )}
    </div>
  );
}

function Notes({ detail }: { detail: ThreadDetail }) {
  const { bump, fail } = useApp();
  return (
    <div className="notes">
      <span style={{ fontSize: 13, fontWeight: 700 }}>Notes steering this thread</span>
      {detail.notes.map((n) => (
        <div key={n.id} className="note">
          <span style={{ display: 'flex', flexDirection: 'column' }}>
            <span style={{ fontSize: 14, color: '#333' }}>“{n.text}”</span>
            <span className="tiny" style={{ fontWeight: 700 }}>
              {n.inherited ? `Inherited from ${n.threadName}` : 'On this thread'}
            </span>
          </span>
          {!n.inherited && (
            <button className="icon-btn" aria-label="Delete note" onClick={() => api.deleteNote(n.id).then(bump).catch(fail)}>
              <Close />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function BranchList({ title, items, empty }: { title: string; items: ThreadSummary[]; empty?: string }) {
  const { go } = useApp();
  if (!items.length && !empty) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <h2 className="section-title">{items.length ? `${title} (${items.length})` : title}</h2>
      {items.length ? (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {items.map((b) => (
            <button key={b.id} className="branch-row" onClick={() => go(`#/thread/${b.id}`)}>
              <span className="dot" style={{ background: b.color }} />
              <span style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontWeight: 700, fontSize: 15 }}>{b.name}</span>
                <span className="tiny">
                  {b.kind} · {metaLine(b)}
                </span>
              </span>
              <StatusPill thread={b} />
            </button>
          ))}
        </div>
      ) : (
        <span style={{ fontSize: 14, color: 'var(--muted)' }}>{empty}</span>
      )}
    </div>
  );
}

export function ThreadView({ id, threads }: { id: number; threads: ThreadSummary[] }) {
  const { version, bump, fail, toast, go } = useApp();
  const [fast, setFast] = useState(false);
  const { data, error, setData } = usePolled(() => api.thread(id), fast ? 2500 : 0, [id, version]);
  const [selected, setSelected] = useState<number | null>(null);
  useEffect(() => setFast(!!data?.thread.building), [data?.thread.building]);

  if (!data) {
    return (
      <div className="screen">
        <button className="icon-btn" onClick={() => go('#/')} aria-label="Back to threads">
          <Back />
        </button>
        <span className="small">{error ? (error as Error).message : 'Loading…'}</span>
      </div>
    );
  }

  const t = data.thread;
  const readyRounds = data.rounds.filter((r) => r.status === 'ready' || r.tracks.length);
  const round = readyRounds.find((r) => r.id === selected) ?? readyRounds[0];
  const summaryFromTree = threads.find((x) => x.id === id);
  const color = summaryFromTree?.color ?? t.color;

  const act = (action: ThreadAction) =>
    api
      .threadAction(id, action)
      .then(() => {
        if (action === 'follow') toast(`Following ${t.name}. Its first round is being built.`);
        if (action === 'widen') toast('Next round leans wider.');
        if (action === 'drop') go('#/');
        setSelected(null);
        bump();
      })
      .catch(fail);

  const rate = (trackId: string, value: RatingValue | null) => {
    if (!round) return;
    // Optimistic update; the server confirms on the next refetch.
    setData({
      ...data,
      rounds: data.rounds.map((r) =>
        r.id !== round.id ? r : { ...r, tracks: r.tracks.map((x) => (x.id === trackId ? { ...x, rating: value, ratingSource: value ? 'tap' : null } : x)) },
      ),
    });
    api.rate(round.id, trackId, value).then(bump).catch(fail);
  };

  return (
    <div className="screen">
      <div className="crumbs">
        <button className="icon-btn" onClick={() => go('#/')} aria-label="Back to threads" style={{ textDecoration: 'none' }}>
          <Back />
        </button>
        {data.path.map((p) => (
          <span key={p.id} style={{ display: 'inline-flex', alignItems: 'center' }}>
            <button onClick={() => go(`#/thread/${p.id}`)}>{p.name}</button>
            <span aria-hidden="true" style={{ color: 'var(--faint)', fontWeight: 700, padding: '0 2px' }}>
              ›
            </span>
          </span>
        ))}
      </div>

      <div className="thread-head" style={{ background: color }}>
        <span style={{ fontSize: 13, fontWeight: 700 }}>
          Level {t.level} · {t.kind}
        </span>
        <h1 style={{ fontSize: t.name.length > 12 ? 42 : 54 }}>{t.name.toUpperCase()}</h1>
        {readyRounds.length > 0 && (
          <div className="round-chips">
            {[...readyRounds].reverse().map((r) => (
              <button key={r.id} aria-pressed={r.id === round?.id} onClick={() => setSelected(r.id)}>
                Round {r.number}
              </button>
            ))}
          </div>
        )}
      </div>

      {(t.prompt || t.description || t.rationale) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {t.prompt && <p style={{ fontSize: 15, color: '#333' }}>You asked: “{t.prompt}”</p>}
          {t.description && <p style={{ fontSize: 15, color: '#333' }}>{t.description}</p>}
          {t.rationale && t.status !== 'seed' && <p className="small">Why this thread: {t.rationale}</p>}
        </div>
      )}

      <ActionPanel detail={data} onAction={act} />

      <BranchList
        title="Branches"
        items={data.children}
        empty={
          t.status === 'seed'
            ? 'None yet. Rate the first round, then tap Grow threads.'
            : 'None yet. A branch gets proposed when several likes cluster around something specific: a city, a label, an artist.'
        }
      />

      {round && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
            <h2 className="section-title">
              Round {round.number} · {round.tracks.length} tracks
            </h2>
            {round.playlistUrl && (
              <a className="tiny" href={round.playlistUrl} target="_blank" rel="noreferrer" style={{ fontWeight: 700 }}>
                Open in Spotify
              </a>
            )}
          </div>
          <span className="small">
            {MODE_LABEL[round.mode]}
            {round.summary ? ` · ${round.summary}` : ''}
          </span>
          {round.error && round.status === 'ready' && <span className="tiny">{round.error}</span>}
          <TrackList round={round} color={color} onRate={rate} />
        </div>
      )}

      {data.knownLikes.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <h2 className="section-title">Already in your Liked Songs ({data.knownLikes.length})</h2>
          <span className="small">
            Clotho picked these for this path, found you already love them, and left them out of the rounds. They count as likes and
            steer what comes next.
          </span>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {data.knownLikes.map((k, i) => (
              <li key={i} style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontWeight: 700, fontSize: 15 }}>{k.name}</span>
                <span className="tiny">
                  {k.artists.join(', ')}
                  {k.inherited ? ` · found in ${k.threadName}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(t.status === 'active' || t.status === 'quiet') && (
        <div className="menu-row">
          <button className="link-btn" onClick={() => act('pause')}>
            Pause thread
          </button>
          <button className="link-btn" onClick={() => act('drop')}>
            Drop thread
          </button>
        </div>
      )}
    </div>
  );
}

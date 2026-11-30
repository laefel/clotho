import { useEffect, useState } from 'react';
import { api, type PlayerDTO, type RatingValue } from '../api';
import { useApp } from '../context';
import { usePolled } from '../hooks';
import { Next, Note, Pause, Play, ThumbDown, ThumbUp } from './Icons';

/**
 * The remote: shows what's playing on the listener's Spotify device and puts
 * the thumbs one tap away. Polls playback every few seconds while visible.
 */
export function PlayerBar({ onPlayer, registerReload }: { onPlayer: (p: PlayerDTO | undefined) => void; registerReload: (fn: () => void) => void }) {
  const { fail, bump, openNote, go } = useApp();
  const { data, reload, setData } = usePolled(() => api.player(), 4000, []);
  const [busy, setBusy] = useState(false);

  useEffect(() => onPlayer(data), [data, onPlayer]);
  useEffect(() => registerReload(() => void reload()), [registerReload, reload]);

  const command = async (cmd: 'pause' | 'resume' | 'next') => {
    if (busy) return;
    setBusy(true);
    if (data && cmd !== 'next') setData({ ...data, isPlaying: cmd === 'resume' });
    try {
      await api.playerCommand(cmd);
      setTimeout(() => void reload(), 600);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const rate = (value: RatingValue) => {
    if (!data?.match || !data.track) return;
    const next = data.match.rating === value ? null : value;
    setData({ ...data, match: { ...data.match, rating: next } });
    api.rate(data.match.roundId, data.track.id, next).then(bump).catch(fail);
  };

  if (!data?.active || !data.track) {
    return (
      <div className="player" style={{ minHeight: 'var(--bar-height)', justifyContent: 'center' }}>
        <span style={{ fontWeight: 700 }}>Nothing playing</span>
        <span className="small" style={{ color: '#d6d6d6' }}>
          Open a thread and tap Play. Clotho plays on your phone's Spotify app (keep it open in the background).
        </span>
      </div>
    );
  }

  const m = data.match;
  const up = m?.rating === 'up';
  const down = m?.rating === 'down';

  return (
    <div className="player" aria-label="Now playing">
      <div className="player-top">
        {data.track.imageUrl && <img className="player-art" src={data.track.imageUrl} alt="" />}
        <button
          className="player-info"
          style={{ border: 0, background: 'none', padding: 0, textAlign: 'left', color: '#fff' }}
          onClick={() => m && go(`#/thread/${m.threadId}`)}
          disabled={!m}
        >
          <span className="player-thread">
            {m ? (
              <>
                <span className="dot" style={{ background: m.color }} />
                <span className="ellipsis">{m.threadName}</span>
              </>
            ) : (
              <span className="ellipsis">Not from a thread</span>
            )}
            {data.device && <span className="ellipsis">· {data.device.name}</span>}
          </span>
          <span className="ellipsis" style={{ fontWeight: 700, fontSize: 16 }}>
            {data.track.name}
          </span>
          <span className="ellipsis" style={{ fontSize: 14, color: '#d6d6d6' }}>
            {data.track.artists.join(', ')}
          </span>
        </button>
        <button className="play-btn" aria-label={data.isPlaying ? 'Pause' : 'Play'} onClick={() => command(data.isPlaying ? 'pause' : 'resume')}>
          {data.isPlaying ? <Pause /> : <Play />}
        </button>
        <button className="icon-btn" style={{ color: '#fff' }} aria-label="Next track" onClick={() => command('next')}>
          <Next />
        </button>
      </div>
      <div className="player-actions">
        <button className="down" aria-pressed={down} disabled={!m} onClick={() => rate('down')}>
          <ThumbDown />
          Not for me
        </button>
        <button aria-pressed={up} disabled={!m} style={up && m ? { background: m.color } : undefined} onClick={() => rate('up')}>
          <ThumbUp />
          More like this
        </button>
        <button disabled={!m} onClick={() => m && openNote(m.threadId, m.threadName, data.track?.id, data.track?.name)}>
          <Note />
          Note
        </button>
      </div>
    </div>
  );
}

import { api, type ArmStats } from '../api';
import { useApp } from '../context';
import { usePolled } from '../hooks';
import { Back } from './Icons';

const pct = (v: number | null, digits = 0) => (v === null ? '—' : `${(v * 100).toFixed(digits)}%`);

function RangeBar({ arm, color }: { arm: ArmStats; color: string }) {
  const [lo, hi] = arm.likeRateCi;
  return (
    <div className="range" aria-hidden="true">
      {arm.rated > 0 && (
        <>
          <span className="range-band" style={{ left: `${lo * 100}%`, width: `${(hi - lo) * 100}%`, background: color }} />
          <span className="range-mark" style={{ left: `${(arm.likeRate ?? 0) * 100}%` }} />
        </>
      )}
    </div>
  );
}

function ArmCard({ title, arm, color }: { title: string; arm: ArmStats; color: string }) {
  const rows: Array<[string, string]> = [
    ['Threads', String(arm.threads)],
    ['Rounds', String(arm.rounds)],
    ['Rated tracks', `${arm.rated} of ${arm.tracks}`],
    ['Picks not on Spotify', pct(arm.notFoundRate)],
    ['Picks you already liked', pct(arm.alreadyLikedRate)],
    ['Leads per round', arm.avgLeads === null ? '—' : arm.avgLeads.toFixed(1)],
    ['Round build time', arm.avgBuildSeconds === null ? '—' : `${Math.round(arm.avgBuildSeconds)} s`],
  ];
  return (
    <div className="card" style={{ gap: 10 }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
        <span className="dot" style={{ background: color }} />
        {title}
      </span>
      <span className="display" style={{ fontSize: 44, lineHeight: 1 }}>
        {pct(arm.likeRate)}
      </span>
      <span className="tiny">
        liked
        {arm.rated ? ` · likely between ${pct(arm.likeRateCi[0])} and ${pct(arm.likeRateCi[1])}` : ''}
      </span>
      <RangeBar arm={arm} color={color} />
      <dl className="stat-list">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function ExperimentView() {
  const { go, version } = useApp();
  const { data, error } = usePolled(() => api.experiment(), 0, [version]);
  const CONTROL = '#5C5C5C';
  const LEADS = '#E4007C';

  return (
    <div className="screen">
      <button className="icon-btn" onClick={() => go('#/')} aria-label="Back to threads" style={{ marginLeft: -12 }}>
        <Back />
      </button>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span className="eyebrow">Do database leads help?</span>
        <h1 className="poster-title" style={{ fontSize: 52 }}>
          LEADS TEST
        </h1>
      </div>

      {!data ? (
        <span className="small">{error ? (error as Error).message : 'Loading…'}</span>
      ) : (
        <>
          <p style={{ fontSize: 17, fontWeight: 700 }}>{data.verdict}</p>
          {data.mode !== 'ab' && (
            <p className="small">
              The test is {data.mode === 'off' ? 'switched off' : 'set to always use leads'} (LEADS_EXPERIMENT={data.mode}), so new threads
              aren't being split.
            </p>
          )}
          <p className="small">
            Each new thread is put in one group at random: its rounds either get real connections from MusicBrainz and Last.fm (labels,
            label-mates, collaborators, similar artists) or the model works from what it knows. Liked share counts every rated track; early
            skips count as passes.
          </p>

          <div className="arm-grid">
            <ArmCard title="Without leads" arm={data.control} color={CONTROL} />
            <ArmCard title="With leads" arm={data.leads} color={LEADS} />
          </div>

          <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h2 className="section-title">Liked share by round</h2>
            <span className="small">Does a thread get better over a few rounds? Round 5+ groups everything after round 4.</span>
            {[1, 2, 3, 4, 5].map((n) => {
              const c = data.control.byRound.find((r) => r.number === n);
              const l = data.leads.byRound.find((r) => r.number === n);
              if (!c && !l) return null;
              return (
                <div key={n} className="round-compare">
                  <span style={{ fontWeight: 700, width: 64, flex: 'none' }}>{n === 5 ? 'Round 5+' : `Round ${n}`}</span>
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {[
                      { r: c, color: CONTROL, label: 'Without' },
                      { r: l, color: LEADS, label: 'With' },
                    ].map(({ r, color, label }) => (
                      <div key={label} className="hbar-row">
                        <span className="hbar-track">
                          <span className="hbar" style={{ width: `${(r?.likeRate ?? 0) * 100}%`, background: color }} />
                        </span>
                        <span className="tiny" style={{ width: 92, flex: 'none', textAlign: 'right' }}>
                          {label} {r?.rated ? `${pct(r.likeRate)} (${r.rated})` : '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
            {!data.control.byRound.length && !data.leads.byRound.length && (
              <span className="small">No rated rounds in either group yet. Seeds aren't part of the test; threads grown from them are.</span>
            )}
          </section>

          <p className="tiny">
            Thread screens don't show which group a thread is in, so your ratings stay unbiased (though a "why" line in the leads group may
            mention a connection). Ratings within one round aren't fully independent, so treat the verdict as a rough signal.
          </p>
        </>
      )}
    </div>
  );
}

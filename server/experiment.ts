import type { ArmStats, ExperimentDTO, ExperimentMode } from './api-types.js';
import type { Repo, Variant } from './db/repo.js';

/**
 * Picks the leads A/B group for a new (non-seed) thread. In "ab" mode it keeps
 * the groups the same size, choosing at random on a tie, so neither group
 * piles up threads from one period of listening.
 */
export function assignVariant(repo: Repo, userId: number, mode: ExperimentMode, random = Math.random): Variant {
  if (mode === 'off') return 'control';
  if (mode === 'always') return 'leads';
  const counts = repo.variantCounts(userId);
  if (counts.control !== counts.leads) return counts.control < counts.leads ? 'control' : 'leads';
  return random() < 0.5 ? 'control' : 'leads';
}

/** 95% Wilson score interval for a proportion. */
export function wilson(successes: number, n: number, z = 1.96): [number, number] {
  if (!n) return [0, 1];
  const p = successes / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/** Two-sided p-value of a two-proportion z-test. */
export function twoProportionP(x1: number, n1: number, x2: number, n2: number): number {
  if (!n1 || !n2) return 1;
  const p = (x1 + x2) / (n1 + n2);
  const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  if (!se) return 1;
  const z = Math.abs(x1 / n1 - x2 / n2) / se;
  return 2 * (1 - normalCdf(z));
}

function normalCdf(z: number): number {
  // Abramowitz–Stegun 7.1.26 approximation of erf.
  const t = 1 / (1 + 0.3275911 * (z / Math.SQRT2));
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const erf = 1 - poly * Math.exp(-(z * z) / 2);
  return 0.5 * (1 + erf);
}

const MIN_RATED_PER_ARM = 40;

/** Compares liked-song rates between the two groups, overall and by round number. */
export function experimentStats(repo: Repo, userId: number, mode: ExperimentMode): ExperimentDTO {
  const rows = repo.db
    .prepare(
      `SELECT t.variant AS variant, r.id AS round_id, r.number AS number,
              r.leads_count AS leads_count, r.candidates AS candidates, r.not_found AS not_found, r.build_ms AS build_ms,
              r.already_liked AS already_liked,
              SUM(CASE WHEN ra.value = 'up' THEN 1 ELSE 0 END) AS liked,
              SUM(CASE WHEN ra.value = 'down' AND ra.source = 'tap' THEN 1 ELSE 0 END) AS passed,
              SUM(CASE WHEN ra.value = 'down' AND ra.source = 'skip' THEN 1 ELSE 0 END) AS skipped,
              COUNT(rt.track_id) AS tracks
       FROM threads t
       JOIN rounds r ON r.thread_id = t.id AND r.status = 'ready'
       JOIN round_tracks rt ON rt.round_id = r.id
       LEFT JOIN ratings ra ON ra.round_id = r.id AND ra.track_id = rt.track_id AND ra.user_id = t.user_id
       WHERE t.user_id = ? AND t.variant IS NOT NULL
       GROUP BY r.id`,
    )
    .all(userId) as Array<{
    variant: Variant;
    round_id: number;
    number: number;
    leads_count: number | null;
    candidates: number | null;
    not_found: number | null;
    already_liked: number | null;
    build_ms: number | null;
    liked: number;
    passed: number;
    skipped: number;
    tracks: number;
  }>;
  const threadCounts = repo.variantCounts(userId);

  const arm = (variant: Variant): ArmStats => {
    const mine = rows.filter((r) => r.variant === variant);
    const liked = mine.reduce((s, r) => s + r.liked, 0);
    const passed = mine.reduce((s, r) => s + r.passed, 0);
    const skipped = mine.reduce((s, r) => s + r.skipped, 0);
    const rated = liked + passed + skipped;
    const candidates = mine.reduce((s, r) => s + (r.candidates ?? 0), 0);
    const notFound = mine.reduce((s, r) => s + (r.not_found ?? 0), 0);
    const alreadyLiked = mine.reduce((s, r) => s + (r.already_liked ?? 0), 0);
    const withLeads = mine.filter((r) => r.leads_count !== null);
    const timed = mine.filter((r) => r.build_ms !== null);
    const byNumber = new Map<number, { liked: number; rated: number }>();
    for (const r of mine) {
      const n = Math.min(r.number, 5);
      const cur = byNumber.get(n) ?? { liked: 0, rated: 0 };
      cur.liked += r.liked;
      cur.rated += r.liked + r.passed + r.skipped;
      byNumber.set(n, cur);
    }
    return {
      variant,
      threads: threadCounts[variant],
      rounds: mine.length,
      tracks: mine.reduce((s, r) => s + r.tracks, 0),
      rated,
      liked,
      passed,
      skipped,
      likeRate: rated ? liked / rated : null,
      likeRateCi: wilson(liked, rated),
      notFoundRate: candidates ? notFound / candidates : null,
      alreadyLikedRate: candidates ? alreadyLiked / candidates : null,
      avgLeads: withLeads.length ? withLeads.reduce((s, r) => s + (r.leads_count ?? 0), 0) / withLeads.length : null,
      avgBuildSeconds: timed.length ? timed.reduce((s, r) => s + (r.build_ms ?? 0), 0) / timed.length / 1000 : null,
      byRound: [...byNumber.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([number, v]) => ({ number, rated: v.rated, liked: v.liked, likeRate: v.rated ? v.liked / v.rated : null })),
    };
  };

  const control = arm('control');
  const leads = arm('leads');
  let verdict: string;
  let pValue: number | null = null;
  if (control.rated < MIN_RATED_PER_ARM || leads.rated < MIN_RATED_PER_ARM) {
    const need = Math.max(0, MIN_RATED_PER_ARM - control.rated) + Math.max(0, MIN_RATED_PER_ARM - leads.rated);
    verdict = `Too early to tell. About ${need} more rated tracks are needed before the comparison means much.`;
  } else {
    pValue = twoProportionP(leads.liked, leads.rated, control.liked, control.rated);
    const diff = Math.round(((leads.likeRate ?? 0) - (control.likeRate ?? 0)) * 100);
    if (pValue < 0.05) {
      verdict = diff > 0 ? `Leads are winning: ${diff} points more liked songs.` : `Leads are losing: ${-diff} points fewer liked songs.`;
    } else {
      verdict = `No clear difference yet (${diff >= 0 ? '+' : ''}${diff} points with leads; could still be chance).`;
    }
  }
  return { mode, control, leads, verdict, pValue };
}

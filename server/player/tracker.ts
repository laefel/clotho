import type { Repo } from '../db/repo.js';
import type { PlaybackState } from '../spotify/types.js';

interface Seen {
  trackId: string;
  roundId: number | null;
  progressMs: number;
  seenAt: number;
}

/**
 * Turns early skips into soft "not for me" ratings. While the app is open it
 * polls playback; if a round's track changes before the threshold (30 s by
 * default) and the listener hadn't rated it, that counts as a skip.
 */
export class SkipTracker {
  private readonly last = new Map<number, Seen>();

  constructor(
    private readonly repo: Repo,
    private readonly options: { enabled: boolean; thresholdMs: number; maxGapMs?: number },
  ) {}

  /** Returns the round the playing track belongs to, recording a skip if one just happened. */
  observe(userId: number, state: PlaybackState | null, roundId: number | null, at = Date.now()): { skipped?: { roundId: number; trackId: string } } {
    const prev = this.last.get(userId);
    const track = state?.track;
    let skipped: { roundId: number; trackId: string } | undefined;

    if (
      this.options.enabled &&
      prev &&
      prev.roundId !== null &&
      track &&
      track.id !== prev.trackId &&
      at - prev.seenAt <= (this.options.maxGapMs ?? 20_000) &&
      prev.progressMs < this.options.thresholdMs
    ) {
      this.repo.setRating(userId, prev.roundId, prev.trackId, 'down', 'skip');
      skipped = { roundId: prev.roundId, trackId: prev.trackId };
    }

    if (track) this.last.set(userId, { trackId: track.id, roundId, progressMs: state?.progressMs ?? 0, seenAt: at });
    else this.last.delete(userId);
    return { skipped };
  }

  /** Called when the listener starts something new, so leaving a track isn't read as a skip. */
  forget(userId: number): void {
    this.last.delete(userId);
  }
}

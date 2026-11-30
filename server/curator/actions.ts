import type { Repo, Thread } from '../db/repo.js';

/** A rejected user action, mapped to an HTTP status by the routes. */
export class ActionError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 = 400,
    readonly code = 'bad_request',
  ) {
    super(message);
    this.name = 'ActionError';
  }
}

/**
 * The listener's moves on the tree. These are quick, synchronous DB changes;
 * anything slow (asking the model, searching Spotify) is queued as a job.
 */
export class Actions {
  constructor(private readonly repo: Repo) {}

  private thread(userId: number, threadId: number): Thread {
    const t = this.repo.getUserThread(userId, threadId);
    if (!t) throw new ActionError('Thread not found', 404, 'not_found');
    return t;
  }

  private assertIdle(thread: Thread) {
    const latest = this.repo.latestRound(thread.id);
    if (latest?.status === 'building' || this.repo.hasPendingJob(thread.id)) {
      throw new ActionError('This thread is already working on something', 409, 'busy');
    }
  }

  private queueRound(thread: Thread, mode: 'seed' | 'first' | 'deeper' | 'widen') {
    const round = this.repo.createRound(thread.id, mode);
    this.repo.enqueueJob(thread.userId, 'build_round', { roundId: round.id }, thread.id);
    return round;
  }

  startSeed(userId: number, prompt: string): Thread {
    const text = prompt.trim();
    if (text.length < 2) throw new ActionError('Tell Clotho what to explore');
    if (text.length > 500) throw new ActionError('Keep the request under 500 characters');
    const name = text.length > 40 ? `${text.slice(0, 37)}…` : text;
    const seed = this.repo.createThread({ userId, parentId: null, name, kind: 'Seed', status: 'seed', prompt: text });
    this.queueRound(seed, 'seed');
    return seed;
  }

  /** Seeds grow threads; other threads get a deeper round (and may propose branches). */
  deeper(userId: number, threadId: number): void {
    const t = this.thread(userId, threadId);
    if (t.status !== 'seed' && t.status !== 'active') throw new ActionError('Only active threads can go deeper');
    this.assertIdle(t);
    if (t.status === 'seed') {
      if (!this.repo.listRounds(t.id).some((r) => r.status === 'ready')) {
        throw new ActionError('The first round is not ready yet', 409, 'busy');
      }
      this.repo.enqueueJob(userId, 'grow', { threadId: t.id }, t.id);
      return;
    }
    this.queueRound(t, 'deeper');
  }

  widen(userId: number, threadId: number): void {
    const t = this.thread(userId, threadId);
    if (t.status !== 'active') throw new ActionError('Only active threads can widen');
    this.assertIdle(t);
    this.queueRound(t, 'widen');
  }

  follow(userId: number, threadId: number): void {
    const t = this.thread(userId, threadId);
    if (t.status !== 'proposed' && t.status !== 'dismissed') throw new ActionError('Only proposed threads can be followed');
    this.assertIdle(t);
    this.activate(t);
  }

  /** Brings back a paused, dropped or dismissed thread. */
  revive(userId: number, threadId: number): void {
    const t = this.thread(userId, threadId);
    if (!['paused', 'dropped', 'dismissed', 'quiet'].includes(t.status)) throw new ActionError('This thread is already live');
    this.assertIdle(t);
    this.activate(t);
  }

  private activate(t: Thread) {
    this.repo.updateThread(t.id, { status: 'active' });
    // Once a branch takes over, its parent goes quiet (seeds stay seeds).
    if (t.parentId !== null) {
      const parent = this.repo.getThread(t.parentId);
      if (parent && parent.status === 'active') this.repo.updateThread(parent.id, { status: 'quiet' });
    }
    const hasReadyRound = this.repo.listRounds(t.id).some((r) => r.status === 'ready');
    if (!hasReadyRound) this.queueRound({ ...t, status: 'active' }, 'first');
  }

  dismiss(userId: number, threadId: number): void {
    const t = this.thread(userId, threadId);
    if (t.status !== 'proposed') throw new ActionError('Only proposed threads can be dismissed');
    this.repo.updateThread(t.id, { status: 'dismissed' });
  }

  pause(userId: number, threadId: number): void {
    const t = this.thread(userId, threadId);
    if (t.status !== 'active' && t.status !== 'quiet') throw new ActionError('Only active threads can be paused');
    this.repo.updateThread(t.id, { status: 'paused' });
  }

  drop(userId: number, threadId: number): void {
    const t = this.thread(userId, threadId);
    if (t.status === 'seed') throw new ActionError("Seeds can't be dropped");
    this.repo.updateThread(t.id, { status: 'dropped' });
  }

  /** Re-runs the latest round if it failed. */
  retry(userId: number, threadId: number): void {
    const t = this.thread(userId, threadId);
    this.assertIdle(t);
    const latest = this.repo.latestRound(t.id);
    if (!latest || latest.status !== 'failed') throw new ActionError('Nothing to retry');
    this.repo.updateRound(latest.id, { status: 'building', error: null });
    this.repo.enqueueJob(userId, 'build_round', { roundId: latest.id }, t.id);
  }

  addNote(userId: number, threadId: number, text: string, trackId?: string | null): number {
    const t = this.thread(userId, threadId);
    const clean = text.trim();
    if (!clean) throw new ActionError('The note is empty');
    if (clean.length > 1000) throw new ActionError('Keep notes under 1000 characters');
    return this.repo.addNote(userId, t.id, clean, trackId ?? null);
  }
}

import type { Job, Repo } from '../db/repo.js';

export type JobHandler = (job: Job) => Promise<void>;

/**
 * A small job queue persisted in SQLite. Jobs survive restarts: anything that
 * was running when the process died is queued again at startup.
 */
export class JobQueue {
  private running = 0;
  private timer: NodeJS.Timeout | undefined;
  private stopped = false;
  private readonly idle = new Set<() => void>();

  constructor(
    private readonly repo: Repo,
    private readonly handlers: Record<string, JobHandler>,
    private readonly options: {
      concurrency: number;
      pollMs?: number;
      describeError?: (err: unknown) => string;
      log?: (message: string) => void;
    },
  ) {}

  start(): void {
    const requeued = this.repo.requeueRunningJobs();
    if (requeued) this.log(`requeued ${requeued} interrupted job(s)`);
    this.stopped = false;
    this.timer = setInterval(() => this.tick(), this.options.pollMs ?? 500);
    this.tick();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.drain();
  }

  /** Resolves once nothing is running and nothing is queued (used by tests). */
  drain(): Promise<void> {
    return new Promise((resolve) => {
      const check = () => {
        this.tick();
        if (this.running === 0 && !this.hasQueued()) {
          this.idle.delete(check);
          resolve();
        }
      };
      this.idle.add(check);
      check();
    });
  }

  private hasQueued(): boolean {
    return !!this.repo.db.prepare(`SELECT 1 FROM jobs WHERE status = 'queued' LIMIT 1`).get();
  }

  private log(message: string) {
    (this.options.log ?? console.log)(`[jobs] ${message}`);
  }

  tick(): void {
    if (this.stopped) return;
    while (this.running < this.options.concurrency) {
      const job = this.repo.claimNextJob();
      if (!job) break;
      this.running++;
      void this.run(job).finally(() => {
        this.running--;
        for (const cb of [...this.idle]) cb();
        if (!this.stopped) setImmediate(() => this.tick());
      });
    }
  }

  private async run(job: Job): Promise<void> {
    const handler = this.handlers[job.type];
    if (!handler) {
      this.repo.finishJob(job.id, `No handler for job type ${job.type}`);
      return;
    }
    const started = Date.now();
    try {
      await handler(job);
      this.repo.finishJob(job.id);
      this.log(`${job.type} #${job.id} done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    } catch (err) {
      const message = this.options.describeError?.(err) ?? (err instanceof Error ? err.message : String(err));
      this.repo.finishJob(job.id, message);
      this.log(`${job.type} #${job.id} failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    }
  }
}

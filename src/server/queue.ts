import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import { runAudit } from '../core/audit.js';
import type { AuditConfig } from '../core/config.js';
import { errorMessage, LimitExceededError } from '../core/errors.js';
import { normalizeUrlInput, resolveHost, validateUrl } from '../core/net/ssrf.js';
import type { NetworkPolicy } from '../core/net/ssrf.js';
import type { AuditStatus } from '../core/types.js';
import type { HistoryStore } from '../history/store.js';

export interface AuditJob {
  id: string;
  url: string;
  status: AuditStatus;
  phase: string | null;
  createdAt: string;
  finishedAt: string | null;
  error: string | null;
}

export interface QueueOptions {
  concurrency: number;
  maxQueued: number;
  policy: NetworkPolicy;
  lighthouseEnabled: boolean;
  history: HistoryStore;
  logger: Logger;
  /** Injected in tests. */
  run?: typeof runAudit;
}

/**
 * Bounded in-process job queue. Limits concurrent audits and queued jobs so the server
 * cannot be overwhelmed; finished jobs are persisted to history and evicted from memory.
 */
export class AuditQueue {
  private readonly jobs = new Map<string, AuditJob>();
  private readonly pending: { job: AuditJob; config: AuditConfig }[] = [];
  private active = 0;

  constructor(private readonly options: QueueOptions) {}

  get stats() {
    return { active: this.active, queued: this.pending.length };
  }

  get(id: string): AuditJob | undefined {
    return this.jobs.get(id);
  }

  /** Drops a finished job's in-memory record (e.g. after its stored result was deleted). */
  forget(id: string): void {
    const job = this.jobs.get(id);
    if (job && job.status !== 'queued' && job.status !== 'running') this.jobs.delete(id);
  }

  list(): AuditJob[] {
    return [...this.jobs.values()].filter((j) => j.status === 'queued' || j.status === 'running');
  }

  /** Validates the target (including DNS) and enqueues an audit. Throws on invalid input or a full queue. */
  async enqueue(rawUrl: string, config: AuditConfig): Promise<AuditJob> {
    const url = validateUrl(normalizeUrlInput(rawUrl), this.options.policy);
    // Resolve now so obviously blocked or non-existent hosts are rejected before queuing.
    await resolveHost(url.hostname, this.options.policy);
    if (this.pending.length >= this.options.maxQueued) throw new LimitExceededError('The audit queue is full. Try again in a minute.');
    const job: AuditJob = { id: randomUUID(), url: url.href, status: 'queued', phase: null, createdAt: new Date().toISOString(), finishedAt: null, error: null };
    this.jobs.set(job.id, job);
    this.pending.push({ job, config: { ...config, lighthouse: this.options.lighthouseEnabled ? (config.lighthouse ?? 'auto') : 'off' } });
    this.pump();
    return job;
  }

  private pump(): void {
    while (this.active < this.options.concurrency && this.pending.length) {
      const next = this.pending.shift()!;
      this.active++;
      void this.execute(next.job, next.config).finally(() => {
        this.active--;
        this.pump();
      });
    }
  }

  private async execute(job: AuditJob, config: AuditConfig): Promise<void> {
    job.status = 'running';
    const run = this.options.run ?? runAudit;
    try {
      const result = await run({
        id: job.id,
        url: job.url,
        config,
        policy: this.options.policy,
        logger: this.options.logger.child({ auditId: job.id }),
        onProgress: (e) => {
          job.phase = e.phase;
        },
      });
      await this.options.history.save(result);
      job.status = result.fatalError ? 'failed' : 'completed';
      job.error = result.fatalError;
    } catch (error) {
      job.status = 'failed';
      job.error = errorMessage(error);
      this.options.logger.error({ auditId: job.id, err: job.error }, 'audit crashed');
    } finally {
      job.finishedAt = new Date().toISOString();
      // Keep a short-lived record so clients polling the job see its final state.
      setTimeout(() => this.jobs.delete(job.id), 10 * 60_000).unref();
    }
  }
}

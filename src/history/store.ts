import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AuditResult, AuditStatus, AuditSummary } from '../core/types.js';

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isAuditId(value: string): boolean {
  return ID_PATTERN.test(value);
}

export function defaultDataDir(): string {
  return process.env.OSA_DATA_DIR ?? join(homedir(), '.opensite-audit');
}

export function summarize(result: AuditResult, status: AuditStatus = result.fatalError ? 'failed' : 'completed'): AuditSummary {
  return {
    id: result.id,
    url: result.url,
    status,
    startedAt: result.startedAt,
    finishedAt: result.finishedAt,
    overallScore: result.overallScore,
    scores: result.scores.map(({ category, score }) => ({ category, score })),
    failCount: result.findings.filter((f) => f.status === 'fail').length,
    error: result.fatalError,
  };
}

/**
 * Stores audit results as JSON files plus a summary index. Writes are atomic
 * (temp file + rename) and serialised within the process.
 */
export class HistoryStore {
  private readonly dir: string;
  private readonly maxEntries: number;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dataDir = defaultDataDir(), maxEntries = 500) {
    this.dir = join(dataDir, 'audits');
    this.maxEntries = maxEntries;
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async atomicWrite(path: string, data: string): Promise<void> {
    const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, data, { encoding: 'utf8', mode: 0o600 });
    await rename(tmp, path);
  }

  private async readIndex(): Promise<AuditSummary[]> {
    try {
      const data = JSON.parse(await readFile(join(this.dir, 'index.json'), 'utf8')) as unknown;
      return Array.isArray(data) ? (data as AuditSummary[]) : [];
    } catch {
      return [];
    }
  }

  save(result: AuditResult): Promise<void> {
    if (!isAuditId(result.id)) return Promise.reject(new Error('Invalid audit id'));
    return this.serial(async () => {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      await this.atomicWrite(join(this.dir, `${result.id}.json`), JSON.stringify(result));
      const index = (await this.readIndex()).filter((s) => s.id !== result.id);
      index.unshift(summarize(result));
      const removed = index.splice(this.maxEntries);
      await this.atomicWrite(join(this.dir, 'index.json'), JSON.stringify(index));
      await Promise.all(removed.map((s) => rm(join(this.dir, `${s.id}.json`), { force: true })));
    });
  }

  async list(options: { limit?: number; offset?: number; url?: string } = {}): Promise<{ total: number; items: AuditSummary[] }> {
    let index = await this.readIndex();
    if (options.url) {
      const needle = options.url.toLowerCase();
      index = index.filter((s) => s.url.toLowerCase().includes(needle));
    }
    const offset = options.offset ?? 0;
    const limit = options.limit ?? 50;
    return { total: index.length, items: index.slice(offset, offset + limit) };
  }

  async get(id: string): Promise<AuditResult | null> {
    if (!isAuditId(id)) return null;
    try {
      return JSON.parse(await readFile(join(this.dir, `${id}.json`), 'utf8')) as AuditResult;
    } catch {
      return null;
    }
  }

  delete(id: string): Promise<boolean> {
    if (!isAuditId(id)) return Promise.resolve(false);
    return this.serial(async () => {
      const index = await this.readIndex();
      const next = index.filter((s) => s.id !== id);
      if (next.length === index.length) return false;
      await this.atomicWrite(join(this.dir, 'index.json'), JSON.stringify(next));
      await rm(join(this.dir, `${id}.json`), { force: true });
      return true;
    });
  }
}

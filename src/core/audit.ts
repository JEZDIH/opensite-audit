import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import { resolveOptions } from './config.js';
import type { AuditConfig, AuditOptions } from './config.js';
import { BUILTIN_RULES } from './checks/index.js';
import { errorMessage } from './errors.js';
import { lhCategoryScore, lighthouseAvailability, runLighthouse } from './lighthouse.js';
import type { LighthouseRun } from './lighthouse.js';
import { silentLogger } from './logger.js';
import { HttpClient } from './net/http.js';
import { normalizeUrlInput, validateUrl } from './net/ssrf.js';
import type { NetworkPolicy } from './net/ssrf.js';
import { parsePage } from './page.js';
import type { Outcome, Rule, RuleContext } from './rule.js';
import { overallScore, scoreCategory } from './scoring.js';
import type { AuditResult, Category, Finding, WebVitals } from './types.js';
import { VERSION } from './version.js';
import { mapLimit } from './checks/shared.js';

export interface RunAuditInput {
  url: string;
  config?: AuditConfig;
  options?: Partial<AuditOptions>;
  policy: NetworkPolicy;
  logger?: Logger;
  rules?: Rule[];
  /** Called as each phase progresses; used by the API to stream status. */
  onProgress?: (event: { phase: 'fetch' | 'lighthouse' | 'checks' | 'done'; detail?: string }) => void;
  id?: string;
}

function toFindings(rule: Rule, outcomes: Outcome[], severityOverride: AuditOptions['rules'][string] | undefined): Finding[] {
  return outcomes.map((o, i) => {
    const severity = severityOverride && severityOverride !== 'off' ? severityOverride : (o.severity ?? rule.severity);
    const verdictless = o.status === 'pass' || o.status === 'skipped' || o.status === 'info' || o.status === 'error';
    return {
      id: outcomes.length > 1 ? `${rule.id}#${o.key ?? i + 1}` : rule.id,
      ruleId: rule.id,
      category: rule.category,
      title: o.title ?? rule.title,
      status: o.status,
      severity,
      message: o.message,
      description: o.description ?? rule.description,
      recommendation: verdictless ? '' : (o.recommendation ?? rule.recommendation),
      evidence: o.evidence ?? [],
      references: o.references ?? rule.references,
      source: o.source ?? rule.source ?? 'static',
      ...(o.wcag ?? rule.wcag ? { wcag: o.wcag ?? rule.wcag } : {}),
    };
  });
}

function vitalsFrom(run: LighthouseRun | null): WebVitals | null {
  if (!run) return null;
  const value = (id: string) => {
    const v = run.audits[id]?.numericValue;
    return typeof v === 'number' ? Math.round(v * (id === 'cumulative-layout-shift' ? 1000 : 1)) / (id === 'cumulative-layout-shift' ? 1000 : 1) : null;
  };
  return {
    source: 'lighthouse-lab',
    lcpMs: value('largest-contentful-paint'),
    cls: value('cumulative-layout-shift'),
    tbtMs: value('total-blocking-time'),
    fcpMs: value('first-contentful-paint'),
    speedIndexMs: value('speed-index'),
    ttiMs: value('interactive'),
  };
}

/**
 * Runs a full audit. Never throws for target-side problems: an unreachable site yields a
 * result with `fatalError` set. Throws only for invalid input (ValidationError /
 * BlockedDestinationError) so callers can reject the request up-front.
 */
export async function runAudit(input: RunAuditInput): Promise<AuditResult> {
  const logger = input.logger ?? silentLogger();
  const options: AuditOptions = { ...resolveOptions(input.config), ...stripUndefined(input.options ?? {}) };
  const rules = input.rules ?? BUILTIN_RULES;
  const url = validateUrl(normalizeUrlInput(input.url), input.policy);
  const startedAt = new Date();
  const id = input.id ?? randomUUID();
  const notes: string[] = [];
  const http = new HttpClient({
    policy: input.policy,
    timeoutMs: options.timeoutMs,
    maxRequests: options.maxRequests,
    maxBodyBytes: options.maxBodyBytes,
    maxRedirects: options.maxRedirects,
  });

  const finish = (partial: Pick<AuditResult, 'page' | 'findings' | 'scores' | 'overallScore' | 'vitals' | 'fatalError'>): AuditResult => {
    const finishedAt = new Date();
    input.onProgress?.({ phase: 'done' });
    return {
      id,
      schemaVersion: 1,
      toolVersion: VERSION,
      url: url.href,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      categories: options.categories,
      notes,
      ...partial,
    };
  };

  try {
    input.onProgress?.({ phase: 'fetch', detail: url.href });
    let page;
    try {
      const response = await http.getCached(url.href);
      page = parsePage(response);
    } catch (error) {
      logger.warn({ url: url.href, err: errorMessage(error) }, 'target fetch failed');
      return finish({ page: null, findings: [], scores: [], overallScore: null, vitals: null, fatalError: `Could not load ${url.href}: ${errorMessage(error)}` });
    }
    if (!page.isHtml) notes.push(`The response is not HTML (Content-Type: ${String(page.response.headers['content-type'] ?? 'unknown')}); document checks have little to analyse.`);
    if (page.response.truncated) notes.push(`The document exceeded ${options.maxBodyBytes} bytes and was truncated for analysis.`);

    // Lighthouse runs before network-heavy static checks so they do not skew its timings.
    let lighthouse: LighthouseRun | null = null;
    let lighthouseUnavailableReason: string | null = null;
    const wantsLighthouse = options.lighthouse !== 'off' && options.categories.some((c) => c === 'performance' || c === 'accessibility');
    if (!wantsLighthouse) {
      lighthouseUnavailableReason = options.lighthouse === 'off' ? 'disabled by configuration' : 'not needed for the selected categories';
    } else {
      const missing = await lighthouseAvailability();
      if (missing) {
        lighthouseUnavailableReason = missing;
        if (options.lighthouse === 'on') notes.push(missing);
      } else {
        input.onProgress?.({ phase: 'lighthouse' });
        try {
          lighthouse = await runLighthouse({
            url: page.finalUrl.href,
            categories: options.categories,
            formFactor: options.formFactor,
            policy: input.policy,
            timeoutMs: options.timeoutMs,
            logger,
          });
          if (lighthouse.blockedByPolicy.length) notes.push(`Network policy blocked ${lighthouse.blockedByPolicy.length} browser request(s) to non-public destinations.`);
        } catch (error) {
          lighthouseUnavailableReason = errorMessage(error);
          notes.push(lighthouseUnavailableReason);
          logger.warn({ err: lighthouseUnavailableReason }, 'lighthouse failed');
        }
      }
    }

    input.onProgress?.({ phase: 'checks' });
    const memo = new Map<string, Promise<unknown>>();
    const ctx: RuleContext = {
      url,
      page,
      http,
      options,
      policy: input.policy,
      lighthouse,
      lighthouseUnavailableReason,
      logger,
      memo<T>(key: string, compute: () => Promise<T>): Promise<T> {
        let pending = memo.get(key) as Promise<T> | undefined;
        if (!pending) {
          pending = compute();
          memo.set(key, pending);
        }
        return pending;
      },
    };

    const selected = rules.filter((r) => options.categories.includes(r.category));
    const findingGroups = await mapLimit(selected, 6, async (rule): Promise<Finding[]> => {
      const setting = options.rules[rule.id];
      if (setting === 'off') {
        return toFindings(rule, [{ status: 'skipped', message: 'Disabled by configuration.' }], undefined);
      }
      try {
        const result = await rule.run(ctx);
        const outcomes = Array.isArray(result) ? result : [result];
        return toFindings(rule, outcomes, setting);
      } catch (error) {
        logger.debug({ rule: rule.id, err: errorMessage(error) }, 'rule errored');
        return toFindings(rule, [{ status: 'error', message: `Check could not complete: ${errorMessage(error)}` }], setting);
      }
    });
    const findings = findingGroups.flat();
    const scores = options.categories.map((category: Category) => scoreCategory(category, findings, lhCategoryScore(lighthouse, category)));
    logger.info({ url: url.href, requests: http.requestsMade, findings: findings.length }, 'audit complete');
    return finish({
      page: {
        requestedUrl: url.href,
        finalUrl: page.finalUrl.href,
        statusCode: page.response.status,
        redirectChain: page.response.redirectChain,
        contentType: (page.response.headers['content-type'] as string | undefined) ?? null,
        responseTimeMs: page.response.timeMs,
        htmlBytes: page.response.body?.length ?? 0,
        title: page.$('title').first().text().trim() || null,
      },
      findings,
      scores,
      overallScore: overallScore(scores),
      vitals: vitalsFrom(lighthouse),
      fatalError: null,
    });
  } finally {
    await http.close();
  }
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}

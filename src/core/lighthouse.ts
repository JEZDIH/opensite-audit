import type { Logger } from 'pino';
import type { NetworkPolicy } from './net/ssrf.js';
import { startGuardedProxy } from './net/proxy.js';
import { errorMessage } from './errors.js';

/** The subset of a Lighthouse result (LHR) that OpenSite Audit consumes. */
export interface LhAudit {
  id: string;
  title: string;
  description: string;
  score: number | null;
  scoreDisplayMode: string;
  displayValue?: string;
  numericValue?: number;
  details?: { type?: string; items?: Record<string, unknown>[]; overallSavingsMs?: number; overallSavingsBytes?: number };
}

export interface LhCategory {
  id: string;
  title: string;
  score: number | null;
  auditRefs: { id: string; weight: number; group?: string }[];
}

export interface LighthouseRun {
  lighthouseVersion: string;
  formFactor: 'mobile' | 'desktop';
  finalUrl: string;
  categories: Record<string, LhCategory>;
  audits: Record<string, LhAudit>;
  runWarnings: string[];
  blockedByPolicy: string[];
}

export interface LighthouseOptions {
  url: string;
  categories: string[];
  formFactor: 'mobile' | 'desktop';
  policy: NetworkPolicy;
  timeoutMs: number;
  logger: Logger;
  chromePath?: string;
}

interface ChromeLauncherModule {
  launch(options: { chromeFlags: string[]; chromePath?: string; logLevel?: string }): Promise<{ port: number; kill(): void | Promise<void> }>;
}

type LighthouseFn = (url: string, flags: Record<string, unknown>, config?: unknown) => Promise<{ lhr: Record<string, unknown> } | undefined>;

/** Returns null when Lighthouse is available, otherwise a human-readable reason. */
export async function lighthouseAvailability(): Promise<string | null> {
  try {
    await import('lighthouse');
    await import('chrome-launcher');
    return null;
  } catch {
    return 'Lighthouse is not installed (it is an optional dependency: npm install lighthouse chrome-launcher)';
  }
}

const LH_CATEGORY: Record<string, string> = {
  performance: 'performance',
  accessibility: 'accessibility',
  seo: 'seo',
  security: 'best-practices',
};

/**
 * Runs Lighthouse in headless Chrome. When the policy disallows private destinations,
 * Chrome is forced through a guarded local proxy so the page cannot reach internal hosts.
 */
export async function runLighthouse(options: LighthouseOptions): Promise<LighthouseRun> {
  const lighthouseModule = (await import('lighthouse')) as unknown as { default: LighthouseFn; desktopConfig: unknown };
  const launcher = (await import('chrome-launcher')) as unknown as ChromeLauncherModule;
  const proxy = options.policy.allowPrivate ? null : await startGuardedProxy(options.policy);
  const chromeFlags = ['--headless=new', '--disable-gpu', '--no-first-run', '--disable-extensions', '--disable-dev-shm-usage', '--mute-audio'];
  if (proxy) {
    // `<-loopback>` removes Chrome's implicit proxy bypass for localhost.
    chromeFlags.push(`--proxy-server=${proxy.url}`, '--proxy-bypass-list=<-loopback>', '--disable-quic');
  }
  const chrome = await launcher.launch({ chromeFlags, chromePath: options.chromePath ?? process.env.CHROME_PATH, logLevel: 'silent' });
  const timer = setTimeout(() => {
    options.logger.warn('Lighthouse run exceeded its time limit; terminating Chrome');
    void chrome.kill();
  }, Math.max(options.timeoutMs * 6, 90_000));
  try {
    const onlyCategories = [...new Set(options.categories.map((c) => LH_CATEGORY[c]).filter((c): c is string => Boolean(c)))];
    const flags = {
      port: chrome.port,
      output: 'json',
      logLevel: 'error',
      onlyCategories,
      maxWaitForLoad: Math.max(options.timeoutMs * 3, 45_000),
      formFactor: options.formFactor,
      screenEmulation: options.formFactor === 'desktop' ? { mobile: false, width: 1350, height: 940, deviceScaleFactor: 1, disabled: false } : undefined,
    };
    const config = options.formFactor === 'desktop' ? lighthouseModule.desktopConfig : undefined;
    const result = await lighthouseModule.default(options.url, flags, config);
    if (!result) throw new Error('Lighthouse returned no result');
    const lhr = result.lhr as unknown as {
      lighthouseVersion: string;
      finalDisplayedUrl?: string;
      finalUrl?: string;
      categories: Record<string, LhCategory>;
      audits: Record<string, LhAudit>;
      runWarnings?: string[];
      runtimeError?: { code: string; message: string };
    };
    if (lhr.runtimeError) throw new Error(`Lighthouse runtime error ${lhr.runtimeError.code}: ${lhr.runtimeError.message}`);
    return {
      lighthouseVersion: lhr.lighthouseVersion,
      formFactor: options.formFactor,
      finalUrl: lhr.finalDisplayedUrl ?? lhr.finalUrl ?? options.url,
      categories: lhr.categories,
      audits: lhr.audits,
      runWarnings: lhr.runWarnings ?? [],
      blockedByPolicy: proxy ? [...proxy.blocked] : [],
    };
  } catch (error) {
    throw new Error(`Lighthouse failed: ${errorMessage(error)}`, { cause: error });
  } finally {
    clearTimeout(timer);
    try {
      await chrome.kill();
    } catch {
      /* already gone */
    }
    await proxy?.close();
  }
}

/** Lighthouse category score (0-1) to 0-100, or null. */
export function lhCategoryScore(run: LighthouseRun | null, category: string): number | null {
  const id = LH_CATEGORY[category];
  const score = id ? run?.categories[id]?.score : null;
  return typeof score === 'number' ? Math.round(score * 100) : null;
}

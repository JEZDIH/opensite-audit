import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';
import { CATEGORIES, SEVERITIES } from './types.js';
import type { Category, Severity } from './types.js';
import { ValidationError } from './errors.js';

const ruleSetting = z.union([z.literal('off'), z.enum(SEVERITIES)]);

/** Schema for `opensite-audit.config.json` and for API audit options. */
export const auditConfigSchema = z
  .object({
    categories: z.array(z.enum(CATEGORIES)).min(1).optional(),
    timeoutMs: z.number().int().min(1000).max(120_000).optional(),
    maxRequests: z.number().int().min(10).max(2000).optional(),
    maxBodyBytes: z.number().int().min(64 * 1024).max(50 * 1024 * 1024).optional(),
    maxRedirects: z.number().int().min(0).max(20).optional(),
    maxLinks: z.number().int().min(0).max(1000).optional(),
    maxAssets: z.number().int().min(0).max(200).optional(),
    lighthouse: z.enum(['auto', 'on', 'off']).optional(),
    formFactor: z.enum(['mobile', 'desktop']).optional(),
    rules: z.record(z.string().regex(/^[a-z]+\/[a-z0-9-]+$/), ruleSetting).optional(),
    thresholds: z
      .object({
        failOn: z.enum(SEVERITIES).optional(),
        minScore: z.number().min(0).max(100).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type AuditConfig = z.infer<typeof auditConfigSchema>;

export interface AuditOptions {
  categories: Category[];
  timeoutMs: number;
  maxRequests: number;
  maxBodyBytes: number;
  maxRedirects: number;
  maxLinks: number;
  maxAssets: number;
  lighthouse: 'auto' | 'on' | 'off';
  formFactor: 'mobile' | 'desktop';
  rules: Record<string, 'off' | Severity>;
}

export const DEFAULT_OPTIONS: AuditOptions = {
  categories: [...CATEGORIES],
  timeoutMs: 15_000,
  maxRequests: 250,
  maxBodyBytes: 5 * 1024 * 1024,
  maxRedirects: 5,
  maxLinks: 50,
  maxAssets: 20,
  lighthouse: 'auto',
  formFactor: 'mobile',
  rules: {},
};

export function resolveOptions(...layers: (AuditConfig | undefined)[]): AuditOptions {
  const result: AuditOptions = { ...DEFAULT_OPTIONS, rules: {} };
  for (const layer of layers) {
    if (!layer) continue;
    const { thresholds: _thresholds, rules, ...rest } = layer;
    for (const [key, value] of Object.entries(rest)) {
      if (value !== undefined) (result as unknown as Record<string, unknown>)[key] = value;
    }
    if (rules) Object.assign(result.rules, rules);
  }
  return result;
}

export function parseConfig(data: unknown, source: string): AuditConfig {
  const parsed = auditConfigSchema.safeParse(data);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
    throw new ValidationError(`Invalid configuration in ${source}: ${issues}`);
  }
  return parsed.data;
}

export const CONFIG_FILENAMES = ['opensite-audit.config.json', '.opensite-auditrc.json'];

/** Loads a JSON config file. Only JSON is supported: config files never execute code. */
export async function loadConfigFile(path?: string, cwd = process.cwd()): Promise<{ config: AuditConfig; path: string } | null> {
  const candidates = path ? [resolve(cwd, path)] : CONFIG_FILENAMES.map((name) => resolve(cwd, name));
  for (const candidate of candidates) {
    let text: string;
    try {
      text = await readFile(candidate, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !path) continue;
      throw new ValidationError(`Cannot read config file ${candidate}: ${(error as Error).message}`);
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch (error) {
      throw new ValidationError(`Config file ${candidate} is not valid JSON: ${(error as Error).message}`);
    }
    if (json && typeof json === 'object' && '$schema' in json) delete (json as Record<string, unknown>).$schema;
    return { config: parseConfig(json, candidate), path: candidate };
  }
  return null;
}

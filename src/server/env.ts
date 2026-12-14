import { z } from 'zod';
import { ValidationError } from '../core/errors.js';

const bool = z
  .enum(['true', 'false', '1', '0', 'yes', 'no'])
  .transform((v) => v === 'true' || v === '1' || v === 'yes');

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  HOST: z.string().min(1).default('127.0.0.1'),
  OSA_DATA_DIR: z.string().min(1).optional(),
  OSA_API_TOKEN: z.string().min(16, 'OSA_API_TOKEN must be at least 16 characters').optional(),
  OSA_ALLOW_PRIVATE_TARGETS: bool.default(false),
  OSA_ENABLE_LIGHTHOUSE: bool.default(false),
  OSA_MAX_CONCURRENT_AUDITS: z.coerce.number().int().min(1).max(16).default(2),
  OSA_MAX_QUEUE: z.coerce.number().int().min(1).max(500).default(20),
  OSA_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(10_000).default(120),
  OSA_AUDIT_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(1000).default(6),
  OSA_HISTORY_LIMIT: z.coerce.number().int().min(1).max(100_000).default(500),
  OSA_TRUST_PROXY: bool.default(false),
  OSA_LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  OSA_WEB_DIR: z.string().optional(),
});

export type ServerEnv = z.infer<typeof envSchema>;

/** Parses and validates environment variables. Unknown variables are ignored; invalid ones abort startup. */
export function loadEnv(env: NodeJS.ProcessEnv = process.env): ServerEnv {
  const relevant = Object.fromEntries(Object.entries(env).filter(([k, v]) => v !== undefined && v !== '' && (k.startsWith('OSA_') || k === 'PORT' || k === 'HOST')));
  const parsed = envSchema.safeParse(relevant);
  if (!parsed.success) {
    throw new ValidationError(`Invalid environment: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  return parsed.data;
}

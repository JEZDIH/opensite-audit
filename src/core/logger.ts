import { pino } from 'pino';
import type { Logger } from 'pino';

export type { Logger };

/** Structured JSON logger. Level comes from OSA_LOG_LEVEL (default "info"). */
export function createLogger(options: { level?: string; name?: string; destination?: NodeJS.WritableStream } = {}): Logger {
  const level = options.level ?? process.env.OSA_LOG_LEVEL ?? 'info';
  return pino(
    {
      name: options.name ?? 'opensite-audit',
      level,
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie', '*.apiKey', '*.token', 'apiKey', 'token'],
        censor: '[redacted]',
      },
    },
    options.destination ?? process.stderr,
  );
}

/** Logger that discards everything (used by the CLI unless --verbose). */
export function silentLogger(): Logger {
  return pino({ level: 'silent' });
}

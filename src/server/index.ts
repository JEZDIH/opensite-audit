import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { errorMessage } from '../core/errors.js';
import { buildServer } from './app.js';
import { loadEnv } from './env.js';

export async function start(): Promise<void> {
  let env;
  try {
    env = loadEnv();
  } catch (error) {
    process.stderr.write(`${errorMessage(error)}\n`);
    process.exit(2);
  }
  const app = await buildServer({ env });
  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    await app.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  await app.listen({ port: env.PORT, host: env.HOST });
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return pathToFileURL(realpathSync(entry)).href === import.meta.url;
  } catch {
    return false;
  }
}

if (isEntryPoint()) void start();

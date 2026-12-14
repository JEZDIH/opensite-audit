// Removes compiled Node output before a fresh build (keeps dist/web from the web build).
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
try {
  for (const entry of await readdir(dist)) {
    if (entry !== 'web') await rm(join(dist, entry), { recursive: true, force: true });
  }
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

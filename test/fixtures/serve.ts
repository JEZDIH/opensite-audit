// Standalone fixture site for Playwright: `tsx test/fixtures/serve.ts <port>`
import { startFixtureSite } from './site.js';

const port = Number(process.argv[2] ?? 4010);
const site = await startFixtureSite(port);
process.stdout.write(`Fixture site listening on ${site.origin}\n`);

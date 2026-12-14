import { defineConfig, devices } from '@playwright/test';

const SERVER_PORT = 8790;
const FIXTURE_PORT = 4010;

/**
 * End-to-end tests drive the built dashboard (`npm run build` first) against a local
 * fixture site. Private targets are allowed only for this local test server.
 * Set PW_CHANNEL=chrome to use an installed Chrome instead of Playwright's Chromium.
 */
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${SERVER_PORT}`,
    trace: 'retain-on-failure',
    ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}) } },
    { name: 'mobile', use: { ...devices['Pixel 7'], ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}) }, grep: /@responsive/ },
  ],
  webServer: [
    {
      command: `npx tsx test/fixtures/serve.ts ${FIXTURE_PORT}`,
      url: `http://127.0.0.1:${FIXTURE_PORT}/good`,
      reuseExistingServer: false,
    },
    {
      command: 'node dist/server/index.js',
      url: `http://127.0.0.1:${SERVER_PORT}/api/health`,
      reuseExistingServer: false,
      env: {
        PORT: String(SERVER_PORT),
        HOST: '127.0.0.1',
        OSA_ALLOW_PRIVATE_TARGETS: 'true',
        OSA_ENABLE_LIGHTHOUSE: 'false',
        OSA_DATA_DIR: '.tmp-e2e',
        OSA_LOG_LEVEL: 'warn',
        OSA_AI_ENABLED: 'false',
        OSA_AUDIT_RATE_LIMIT_PER_MINUTE: '60',
      },
    },
  ],
});

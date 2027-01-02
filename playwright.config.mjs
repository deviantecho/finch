import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:5262';
const executablePath = process.env.FINCH_CHROMIUM_PATH;

export default defineConfig({
  testDir: './e2e',
  outputDir: './work/playwright',
  forbidOnly: Boolean(process.env.CI),
  reporter: 'line',
  workers: 1,
  use: {
    baseURL,
    browserName: 'chromium',
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
    launchOptions: executablePath ? { executablePath } : {},
  },
  webServer: {
    command: 'node scripts/start-node.mjs',
    url: baseURL + '/api/health',
    reuseExistingServer: false,
    // A refused database connection must not prevent the demo from starting.
    env: { FINCH_LOCAL_ONLY: '1', PORT: '5262', APP_URL: baseURL, DATABASE_URL: 'postgres://127.0.0.1:1/unreachable', OPENROUTER_API_KEY: '' },
  },
});

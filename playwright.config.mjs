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
    command: 'node .next/standalone/server.js',
    url: baseURL + '/api/health',
    reuseExistingServer: false,
    env: { HOSTNAME: '127.0.0.1', PORT: '5262', APP_URL: baseURL, DATABASE_URL: '', OPENROUTER_API_KEY: '' },
  },
});

import { defineConfig } from '@playwright/test';

// Runs the full E2E suite against the LIVE GitHub Pages deployment.
export default defineConfig({
  testDir: './tests',
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'https://hello1212-droid.github.io/dwsfaefaewfae/',
    headless: true,
    viewport: { width: 1280, height: 720 },
  },
});

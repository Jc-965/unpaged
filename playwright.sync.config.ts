import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config.ts';

/**
 * Tests for accounts and sync. They run the Worker locally with a stand-in for Supabase. The tests
 * share one server and build on each other, so each run uses one browser: Chromium, or WebKit when
 * SYNC_BROWSER is set to webkit.
 */
export default defineConfig({
  ...base,
  testDir: './e2e-sync',
  projects: [process.env.SYNC_BROWSER === 'webkit' ? { name: 'webkit', use: { ...devices['Desktop Safari'] } } : { name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  use: { ...base.use, baseURL: 'http://localhost:8788' },
  webServer: {
    command: 'pnpm vite build --logLevel error && node scripts/dev-sync.mjs --fresh',
    url: 'http://localhost:8788/api/config',
    reuseExistingServer: false,
    timeout: 120_000,
  },
});

import { defineConfig } from '@playwright/test';
import base from './playwright.config.ts';

/** Tests for accounts and sync. They run the Worker locally with a stand-in for Supabase. */
export default defineConfig({
  ...base,
  testDir: './e2e-sync',
  use: { ...base.use, baseURL: 'http://localhost:8788' },
  webServer: {
    command: 'pnpm vite build --logLevel error && node scripts/dev-sync.mjs --fresh',
    url: 'http://localhost:8788/api/config',
    reuseExistingServer: false,
    timeout: 120_000,
  },
});

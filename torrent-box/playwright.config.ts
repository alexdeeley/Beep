import { defineConfig, devices } from '@playwright/test';

// End-to-end tests on an iPhone 15 profile, against the production build with a fake qBittorrent:
//   npm run build && npm run test:e2e
// The browser is WebKit (Safari's engine) like a real iPhone. Set PW_BROWSER=chromium to use Chromium instead
// (for machines without the WebKit system libraries); PW_CHROMIUM_PATH points at a specific Chromium binary.
const port = Number(process.env.E2E_PORT ?? 3100);
const useChromium = process.env.PW_BROWSER === 'chromium';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'off',
    ...devices['iPhone 15'],
    ...(useChromium ? { browserName: 'chromium' as const, defaultBrowserType: 'chromium' as const, launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH || undefined }, isMobile: false } : {}),
  },
  projects: [{ name: 'iphone-15' }],
  webServer: {
    command: 'npx tsx scripts/dev-mock.ts',
    url: `http://localhost:${port}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { MODE: 'start', PORT: String(port), MOCK_PORT: String(port + 1), MOCK_META_MS: '1500', MOCK_SPEED_MBPS: '2', MOCK_SIZE_MB: '40', LINK_TTL_MINUTES: '60' },
    stdout: 'ignore',
    stderr: 'pipe',
  },
});

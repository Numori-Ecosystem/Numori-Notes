// End-to-end tests for the editor in a real browser (Playwright).
//
//   npm run test:e2e         build the app, then run the tests
//   npx playwright test      run against an existing build
//
// The tests start the built server (`.output/`) on port 3100. They need no
// database: notes live in the browser's IndexedDB.
import { defineConfig, devices } from '@playwright/test'

const PORT = 3100

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'node .output/server/index.mjs',
    env: { PORT: String(PORT) },
    url: `http://localhost:${PORT}/version.json`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
})

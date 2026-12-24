import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'retain-on-failure',
    serviceWorkers: 'block',
    // The whole browser. The cut-down one used otherwise crashes on a remembered file.
    channel: 'chromium',
  },
  projects: [
    { name: 'computer', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  // The built app is tested, since that is what people get.
  webServer: {
    command: 'npm run build && npm run preview -- --port 4173 --strictPort',
    // Any value will do, since the tests stand in for Dropbox.
    env: { VITE_DROPBOX_APP_KEY: 'test-key' },
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
  },
})

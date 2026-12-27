import { defineConfig, devices } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import path from 'node:path'

// Use process.env.PORT by default and fallback to port 3000
const PORT = process.env.PORT ?? 3000

// Set webServer.url and use.baseURL with the location of the WebServer respecting the correct set port
const baseURL = `http://localhost:${PORT}`
const authEnabled = Boolean(process.env.WEB_USERNAME?.trim() && process.env.WEB_PASSWORD?.trim())
const browserTestIgnore = ['**/auth-enabled.test.tsx', '**/api/**']
const additionalBrowserTestIgnore = [...browserTestIgnore, '**/settings/notifications.test.ts']

// Reference: https://playwright.dev/docs/test-configuration
export default defineConfig({
  // Timeout per test
  timeout: 30 * 1000,
  // Global timeout for the entire test run (5 minutes)
  globalTimeout: 5 * 60 * 1000,
  // Test directory
  testDir: path.join(__dirname, '__tests__/e2e'),
  // If a test fails, retry it additional 3 times
  retries: 3,
  // Artifacts folder where screenshots, videos, and traces are stored.
  outputDir: 'test-results/',
  // Run all tests in parallel.
  fullyParallel: true,

  // Use the GitHub Actions annotations reporter in CI (plus an HTML report for debugging failures),
  // and the default list reporter locally.
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',

  // Run your local dev server before starting the tests:
  // https://playwright.dev/docs/test-advanced#launching-a-development-web-server-during-the-tests
  webServer: {
    command: 'pnpm run dev:next',
    url: baseURL,
    env: {
      AUTH_DISABLED: authEnabled ? 'false' : 'true',
      AUTH_SECRET: randomBytes(32).toString('hex'),
    },
    timeout: 120 * 1000,
    reuseExistingServer: false,
  },

  use: {
    // Use baseURL so to make navigations relative.
    // More information: https://playwright.dev/docs/api/class-testoptions#test-options-base-url
    baseURL,

    // Retry a test if its failing with enabled tracing. This allows you to analyze the DOM, console logs, network traffic etc.
    // More information: https://playwright.dev/docs/trace-viewer
    trace: 'retry-with-trace',

    // All available context options: https://playwright.dev/docs/api/class-browser#browser-new-context
    // contextOptions: {
    //   ignoreHTTPSErrors: true,
    // },
  },

  projects: [
    // Only include Auth Enabled project when auth environment variables are set
    ...(authEnabled
      ? [
          {
            name: 'Auth Enabled',
            testMatch: '**/auth-enabled.test.tsx',
            use: {
              ...devices['Desktop Chrome'],
            },
          },
        ]
      : [
          // API tests hit HTTP routes via the `request` fixture — no browser engine involved,
          // so run them once instead of across every browser project.
          {
            name: 'API',
            testMatch: '**/api/**/*.test.ts',
          },
          {
            name: 'Desktop Chrome',
            use: {
              ...devices['Desktop Chrome'],
            },
            testIgnore: browserTestIgnore,
          },
          {
            name: 'Desktop Firefox',
            use: {
              ...devices['Desktop Firefox'],
            },
            testIgnore: additionalBrowserTestIgnore,
          },
          {
            name: 'Desktop Safari',
            use: {
              ...devices['Desktop Safari'],
            },
            testIgnore: additionalBrowserTestIgnore,
          },
          // Test against mobile viewports.
          {
            name: 'Mobile Chrome',
            use: {
              ...devices['Pixel 5'],
            },
            testIgnore: additionalBrowserTestIgnore,
          },
          {
            name: 'Mobile Safari',
            use: devices['iPhone 12'],
            testIgnore: additionalBrowserTestIgnore,
          },
        ]),
  ],
})

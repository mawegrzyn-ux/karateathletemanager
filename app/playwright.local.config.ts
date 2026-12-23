import { defineConfig, devices } from "@playwright/test";

// Unlike playwright.config.ts's read-only smoke checks, these tests create
// accounts and events, so they never run against a deployment: each spec
// starts its own copy of the app (tests/local/app.ts). `npm run test:local`
// builds it first.
export default defineConfig({
  testDir: "./tests/local",
  workers: 1,
  reporter: "list",
  use: {
    ...devices["Pixel 7"],
    screenshot: "only-on-failure",
    // See playwright.config.ts.
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }
      : {},
  },
});

import { defineConfig } from "@playwright/test";

/**
 * End-to-end tests against a running instance (default http://127.0.0.1:8000, e.g. `docker compose up`).
 *   E2E_BASE_URL=http://127.0.0.1:8000 npx playwright test
 * Browser: Playwright's Chromium (`npx playwright install chromium`) or an installed channel via
 *   PW_CHANNEL=msedge | chrome
 * Set E2E_SCREENSHOTS=1 to (re)write the documentation screenshots in docs/screenshots.
 */
export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://127.0.0.1:8000",
    channel: process.env.PW_CHANNEL || undefined,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: "dark",
    // Full motion by default; PW_REDUCED_MOTION=1 runs the suite against the reduced-motion variant.
    reducedMotion: process.env.PW_REDUCED_MOTION === "1" ? "reduce" : "no-preference",
    timezoneId: "Europe/Budapest",
    locale: "en-GB",
  },
});

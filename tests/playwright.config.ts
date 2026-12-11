import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./specs",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // A retry would hide the flakiness that event-driven flows are prone to.
  retries: 0,
  timeout: 30_000,
  // Also how long a change gets to travel through the queue and the cache.
  expect: { timeout: 10_000 },
  reporter: [
    process.env.CI ? ["github"] : ["null"],
    ["list"],
    ["html", { open: "never" }],
    // Read by record-run.ts, which turns it into the run's record.
    ["json", { outputFile: process.env.REPORT_FILE ?? "test-results/report.json" }],
  ],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: process.env.STOREFRONT_URL ?? "http://127.0.0.1:3000",
    trace: "retain-on-failure",
  },
});

// Browser journeys: a short scripted session in headless Chromium against the pinned local world, in the
// standalone page and in the MCP Apps reference host. One worker, as both play the same world. No traces,
// screenshots or videos: they would keep the player's token.
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "journeys",
  testMatch: "*.journey.ts",
  globalSetup: "./journeys/setup.ts",
  workers: 1,
  fullyParallel: false,
  forbidOnly: process.env.CI !== undefined,
  retries: 0,
  timeout: 150_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  use: { headless: true, trace: "off", screenshot: "off", video: "off" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], headless: true } }],
});

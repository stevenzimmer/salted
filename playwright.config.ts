import { defineConfig } from "@playwright/test";
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000";
if (
  ["saltedfocaccia.com", "www.saltedfocaccia.com"].includes(
    new URL(baseURL).hostname,
  )
)
  throw new Error(
    "Ecommerce browser tests require a local or preview environment.",
  );
export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 120000,
  workers: 1,
  use: {
    baseURL,
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    },
    headless: true,
    trace: "retain-on-failure",
  },
  reporter: "list",
});

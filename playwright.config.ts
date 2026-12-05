import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  use: { baseURL: "http://127.0.0.1:3100" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    {
      name: "mobile",
      use: { ...devices["Pixel 7"], defaultBrowserType: "chromium" },
    },
  ],
  webServer: [
    {
      command: "pnpm --filter @proctara/api start",
      url: "http://127.0.0.1:4100/api/v1/ready",
      env: { PORT: "4100", WEB_ORIGIN: "http://127.0.0.1:3100" },
      timeout: 60000,
    },
    {
      command:
        "pnpm --filter @proctara/web exec next start --hostname 127.0.0.1 --port 3100",
      url: "http://127.0.0.1:3100",
      env: { API_ORIGIN: "http://127.0.0.1:4100" },
      timeout: 120000,
    },
  ],
});

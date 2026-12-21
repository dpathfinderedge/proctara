import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  use: { baseURL: "http://127.0.0.1:3100" },
  projects: [
    {
      name: "desktop",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: {
          args: [
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
          ],
        },
      },
    },
    {
      name: "mobile",
      use: { ...devices["Pixel 7"], defaultBrowserType: "chromium" },
    },
  ],
  webServer: [
    {
      command: "node e2e/storage.mjs",
      url: "http://127.0.0.1:4199/ready",
      env: { APP_ENV: "test" },
    },
    ...["4100", "4101"].map((port) => ({
      command: "pnpm --filter @proctara/api start",
      url: "http://127.0.0.1:" + port + "/api/v1/ready",
      env: {
        R2_ENDPOINT: "http://127.0.0.1:4199",
        R2_BUCKET: "exam-test",
        R2_ACCESS_KEY_ID: "test",
        R2_SECRET_ACCESS_KEY: "test",
        CLAMAV_HOST: "127.0.0.1",
        WEBCAM_INTERVAL_SECONDS: "30",
        PORT: port,
        WEB_ORIGIN: "http://127.0.0.1:3100",
      },
      timeout: 60000,
    })),
    {
      command:
        "pnpm --filter @proctara/web exec next start --hostname 127.0.0.1 --port 3100",
      url: "http://127.0.0.1:3100",
      env: { API_ORIGIN: "http://127.0.0.1:4100" },
      timeout: 120000,
    },
  ],
});

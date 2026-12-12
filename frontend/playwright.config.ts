import { defineConfig, devices } from "@playwright/test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const data = mkdtempSync(join(tmpdir(), "revistide-e2e-"));
export default defineConfig({
  testDir: "./tests",
  timeout: 60000,
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:5174",
    launchOptions: {
      executablePath:
        process.env.CHROMIUM_PATH ||
        (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
      args: ["--no-sandbox"],
    },
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "desktop",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1440, height: 1000 },
      },
    },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: [
    {
      command: "cargo run --manifest-path ../Cargo.toml -p revistide-server",
      url: "http://127.0.0.1:3101/api/health",
      timeout: 120000,
      env: {
        DATABASE_URL: `sqlite://${join(data, "quiz.sqlite")}`,
        REVISTIDE_LISTEN: "127.0.0.1:3101",
        REVISTIDE_API_TOKEN: "e2e-token",
      },
    },
    {
      command: "npm run dev -- --port 5174 --strictPort",
      url: "http://127.0.0.1:5174",
      env: { REVISTIDE_DEV_API: "http://127.0.0.1:3101" },
    },
  ],
});

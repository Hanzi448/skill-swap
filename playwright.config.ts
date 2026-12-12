import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const origin = "http://127.0.0.1:3217";
const edge = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  use: {
    baseURL: origin,
    browserName: "chromium",
    launchOptions: process.platform === "win32" && existsSync(edge) ? { executablePath: edge } : {},
  },
  webServer: {
    command: "node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3217",
    url: origin,
    reuseExistingServer: false,
    timeout: 120_000,
    env: { ...process.env, APP_URL: origin, JWT_SECRET: "synthetic browser test secret at least 32 bytes" },
  },
});

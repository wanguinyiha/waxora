import { defineConfig } from "@playwright/test";
import { APP_URL, STUB_URL } from "./e2e/env.mjs";

export default defineConfig({
  testDir: "./e2e",
  forbidOnly: !!process.env.CI,
  use: { baseURL: APP_URL },
  // Started in order: the build prerenders pages from the stub's data.
  webServer: [
    { command: "node e2e/supabase-stub.mjs", url: `${STUB_URL}/__tables/services` },
    {
      command: "node e2e/start-app.mjs",
      url: `${APP_URL}/api/health`,
      timeout: 240_000,
    },
  ],
});

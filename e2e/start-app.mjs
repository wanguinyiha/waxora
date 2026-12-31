// Builds the app and serves the standalone output, the same way the image does.
import { execSync } from "node:child_process";
import { cpSync } from "node:fs";
import { APP_PORT, appEnv } from "./env.mjs";

Object.assign(process.env, appEnv, {
  PORT: String(APP_PORT),
  HOSTNAME: "127.0.0.1",
});

execSync("npm run build", { stdio: "inherit" });
cpSync(".next/static", ".next/standalone/.next/static", { recursive: true });
cpSync("public", ".next/standalone/public", { recursive: true });
await import("../.next/standalone/server.js");

import { spawn } from "node:child_process";

const baseURL = "http://127.0.0.1:3100";
const testEnv = {
  ...process.env,
  HOST: "127.0.0.1",
  PORT: "3100",
  APP_ADMIN_PASSWORD: "demo-admin-pass",
  APP_VIEWER_PASSWORD: "demo-viewer-pass",
  SESSION_SECRET: "e2e-only-session-secret",
  E2E_ADMIN_PASSWORD: "demo-admin-pass",
  TRUST_PROXY_HTTPS: "false",
};

function waitForExit(child) {
  return new Promise((resolve) => child.once("exit", (code) => resolve(code ?? 1)));
}

async function waitForReady(child) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Test server exited with code ${child.exitCode}`);
    try {
      const response = await fetch(`${baseURL}/health/ready`);
      if (response.ok) return;
    } catch {
      // The server is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Test server did not become ready within 15 seconds");
}

const server = spawn(process.execPath, ["server.js"], { env: testEnv, stdio: "ignore", windowsHide: true });

try {
  await waitForReady(server);
  const runner = spawn(process.execPath, ["node_modules/playwright/cli.js", "test", ...process.argv.slice(2)], {
    env: testEnv,
    stdio: "inherit",
    windowsHide: true,
  });
  process.exitCode = await waitForExit(runner);
} finally {
  if (server.exitCode === null) server.kill();
  await Promise.race([waitForExit(server), new Promise((resolve) => setTimeout(resolve, 2_000))]);
}

import fs from "node:fs";
// Never inherit a production database URL in the test runner.
let testDatabaseUrl = process.env.TOPROUTER_TEST_DATABASE_URL || "";
if (!testDatabaseUrl) {
  try {
    const line = fs.readFileSync(new URL("../.env.test", import.meta.url), "utf8")
      .split(/\r?\n/).find(line => line.startsWith("DATABASE_URL="));
    testDatabaseUrl = line?.slice("DATABASE_URL=".length) || "";
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}
if (testDatabaseUrl) {
  const url = new URL(testDatabaseUrl);
  if (!/^postgres(?:ql)?:$/.test(url.protocol) || !url.pathname.endsWith("_test")) {
    throw new Error("Tests require a dedicated PostgreSQL database ending in _test");
  }
}
process.env.DATABASE_URL = testDatabaseUrl;

import { defineConfig } from "vitest/config";
import { resolve } from "path";
import { fileURLToPath } from "url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["**/*.test.js"],
    // Don't scan into git worktrees nested under .claude/ — they carry their
    // own copies of the test files but lack an installed node_modules (open-sse,
    // etc.), which makes provider imports fail during collection.
    exclude: ["**/node_modules/**", "**/.claude/**", "**/dist/**", "**/referensi/**"],
    // Allow many it.concurrent cases (real provider smoke runs ~50 providers in parallel)
    maxConcurrency: 60,
    // The suite runs on dozens of workers sharing one PostgreSQL test database,
    // so imports and DB setup can pass the 5 s default under load even though
    // the same tests pass on their own.
    testTimeout: 30000,
    hookTimeout: 60000,
    // TopRouter's Antigravity account-protection gate must be open for executor
    // tests; production keeps it behind ALLOW_UNOFFICIAL_ANTIGRAVITY_PROXY.
    env: { ALLOW_UNOFFICIAL_ANTIGRAVITY_PROXY: "true", POSTGRES_ENABLED: "true", DATABASE_URL: testDatabaseUrl },
    // Suppress noisy console output from handlers under test
    silent: false,
  },
  resolve: {
    // Use array form so subpath aliases (e.g. "@/lib/db/index.js") resolve correctly.
    alias: [
      { find: /^open-sse\//, replacement: resolve(__dirname, "../open-sse") + "/" },
      { find: "open-sse", replacement: resolve(__dirname, "../open-sse") },
      { find: /^@\//, replacement: resolve(__dirname, "../src") + "/" },
    ],
  },
});

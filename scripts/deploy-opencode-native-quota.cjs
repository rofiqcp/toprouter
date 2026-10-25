#!/usr/bin/env node
/**
 * P1 timeline controlled cutover. --check is strictly read-only; --deploy changes
 * only TopRouter frontend/backend. Existing PM2 settings remain authoritative.
 * Previous frontend executable and PM2 dump are retained for rollback.
 */
const { execFileSync } = require("node:child_process");
const { existsSync, readFileSync, copyFileSync, chmodSync } = require("node:fs");
const { resolve, join } = require("node:path");
const root = resolve(__dirname, "..");
const home = "/home/sirobo/.pm2";
const release = join(root, ".next-opencode-native-quota-prod");
const newFrontend = join(release, "standalone", "custom-server.js");
const pm2Env = { ...process.env, PM2_HOME: home };
const nativeUrl = "http://127.0.0.1:24191";
const nativeEnv = { OPENCODE_LOCAL_BRIDGE_URL: nativeUrl };
const sleep = ms => new Promise(r => setTimeout(r, ms));
function runPm2(args, env = pm2Env) {
  return execFileSync("pm2", args, {
    cwd: root, env, encoding: "utf8", timeout: 60000, stdio: ["ignore", "pipe", "pipe"],
  });
}
function list() { return JSON.parse(runPm2(["jlist"])); }
function snapshot(name) {
  const app = list().find(item => item.name === name);
  if (!app || app.pm2_env.status !== "online") throw new Error("Missing online app " + name);
  const env = {};
  for (const [key, value] of Object.entries(app.pm2_env)) {
    if (/^[A-Z][A-Z0-9_]*$/.test(key) && (typeof value === "string" || typeof value === "number")) {
      env[key] = String(value);
    }
  }
  return { script: app.pm2_env.pm_exec_path, env, pid: app.pid };
}
async function status(url) {
  try { return (await fetch(url, { signal: AbortSignal.timeout(2600), cache: "no-store" })).status; }
  catch { return 0; }
}
async function healthy(url, expected = 200) {
  for (let i = 0; i < 40; i++) {
    if ((await status(url)) === expected) return;
    await sleep(400);
  }
  throw new Error("Unhealthy: " + url + " (expected " + expected + ")");
}
function startFrontend(script, old, nextDist) {
  const env = { ...pm2Env, ...old.env, PM2_HOME: home, PORT: "20128", HOSTNAME: "0.0.0.0",
    NEXT_DIST_DIR: nextDist, ENABLE_TRACE_INSPECTION: "true", ...nativeEnv };
  if (!nextDist) delete env.NEXT_DIST_DIR;
  runPm2(["start", script, "--name", "toprouter", "--cwd", root,
    "--max-memory-restart", "1G", "--kill-timeout", "15000"], env);
}
async function main() {
  if (!process.argv.includes("--deploy") && !process.argv.includes("--check")) {
    throw new Error("Use --check for read-only preflight, then --deploy for controlled rollout");
  }
  const previous = snapshot("toprouter");
  const backend = snapshot("toprouter-backend");
  if (!existsSync(previous.script) || !existsSync(newFrontend))
    throw new Error("Missing previous or P1 frontend artifact");
  const rewritesRaw = JSON.parse(readFileSync(join(release, "routes-manifest.json"), "utf8")).rewrites;
  const rewrites = Array.isArray(rewritesRaw) ? rewritesRaw
    : Object.values(rewritesRaw || {}).filter(Array.isArray).flat();
  if (!rewrites.some(x => x.source === "/v1/:path*" &&
      String(x.destination).startsWith("http://127.0.0.1:3030/"))) {
    throw new Error("P1 release must keep the production /v1 -> Express 3030 route");
  }
  await healthy("http://127.0.0.1:24191/healthz");
  await healthy("http://127.0.0.1:20128/api/health");
  await healthy("http://127.0.0.1:3030/v1/models");
  console.log("OPENCODE_QUOTA_PRECHECK_OK release_artifact=true rollback_script=true backend_port=3030");
  if (!process.argv.includes("--deploy")) {
    console.log("DRY_RUN_NO_CHANGES");
    return;
  }

  runPm2(["save"]);
  chmodSync(join(home, "dump.pm2"), 0o600);
  const backup = join(home, "backup-before-opencode-native-quota-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json");
  copyFileSync(join(home, "dump.pm2"), backup);
  chmodSync(backup, 0o600);
  let stoppedFrontend = false, restartedBackend = false;
  try {
    runPm2(["restart", "toprouter-backend", "--update-env"],
      { ...pm2Env, ...backend.env, PM2_HOME: home, ENABLE_TRACE_INSPECTION: "true", ...nativeEnv });
    restartedBackend = true;
    await healthy("http://127.0.0.1:3030/v1/models");
    if (snapshot("toprouter-backend").env.OPENCODE_LOCAL_BRIDGE_URL !== nativeUrl)
      throw new Error("Backend OpenCode native bridge setting was not preserved by PM2");
    runPm2(["stop", "toprouter"]);
    runPm2(["delete", "toprouter"]);
    stoppedFrontend = true;
    startFrontend(newFrontend, previous, ".next-opencode-native-quota-prod");
    await healthy("http://127.0.0.1:20128/api/health");
    await healthy("http://127.0.0.1:20128/v1/models");
    await healthy("http://127.0.0.1:20128/api/usage/request-group/group_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", 401);
    await healthy("http://127.0.0.1:20128/api/usage/request-details/fake-id", 401);
    await healthy("http://127.0.0.1:20128/api/usage/performance", 401);
    const current = snapshot("toprouter");
    if (current.script !== newFrontend || current.env.ENABLE_TRACE_INSPECTION !== "true" ||
        current.env.OPENCODE_LOCAL_BRIDGE_URL !== nativeUrl)
      throw new Error("Wrong frontend release or trace flag");
    for (const key of ["JWT_SECRET", "API_KEY_SECRET", "MACHINE_ID_SALT", "DATABASE_URL"]) {
      if (current.env[key] !== previous.env[key]) throw new Error("Live secret changed: " + key);
    }
    runPm2(["save"]);
    chmodSync(join(home, "dump.pm2"), 0o600);
    console.log("OPENCODE_QUOTA_PRODUCTION_ACTIVE health=200 models=200 private_trace=401 production_pm2_online=true");
  } catch (error) {
    console.error("OPENCODE_QUOTA_DEPLOY_FAILED", error.message);
    if (stoppedFrontend) {
      try { runPm2(["delete", "toprouter"]); } catch {}
      try {
        startFrontend(previous.script, previous, previous.env.NEXT_DIST_DIR || "");
        await healthy("http://127.0.0.1:20128/api/health");
        runPm2(["save"]);
        chmodSync(join(home, "dump.pm2"), 0o600);
        console.log("OPENCODE_QUOTA_ROLLBACK_FRONTEND_OK");
      } catch (rollback) { console.error("OPENCODE_QUOTA_ROLLBACK_FAILED", rollback.message); }
    }
    if (restartedBackend) console.error("Backend source changed; verify backend metrics after rollback");
    process.exitCode = 1;
  }
}
main().catch(error => { console.error("OPENCODE_QUOTA_ABORTED", error.message); process.exitCode = 1; });

#!/usr/bin/env node
// Controlled P2.1 production cutover. --check is read-only; --deploy changes PM2.
// Preserves live runtime credentials; old build stays intact for rollback.
const { execFileSync } = require("node:child_process");
const { existsSync, copyFileSync, chmodSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const root = join(__dirname, "..");
const home = "/home/sirobo/.pm2";
const release = join(root, ".next-p21-prod");
const newFrontend = join(release, "standalone", "custom-server.js");
const oldFrontend = join(root, ".next-p2-prod", "standalone", "custom-server.js");
const baseEnv = { ...process.env, PM2_HOME: home };
const delay = ms => new Promise(r => setTimeout(r, ms));
function invoke(args, env = baseEnv) {
  return execFileSync("pm2", args, { cwd: root, env, encoding: "utf8", timeout: 45000 });
}
function list() { return JSON.parse(invoke(["jlist"])); }
function snapshot(app) {
  if (!app) throw new Error("Expected production process not found");
  const config = app.pm2_env, env = {};
  for (const [k, v] of Object.entries(config)) {
    if (/^[A-Z][A-Z0-9_]*$/.test(k) && (typeof v === "string" || typeof v === "number")) env[k] = String(v);
  }
  return { script: config.pm_exec_path, args: config.args || [], env, name: app.name,
    status: config.status, pid: app.pid };
}
async function status(url) {
  try { return (await fetch(url, { signal: AbortSignal.timeout(2700), cache: "no-store" })).status; }
  catch { return 0; }
}
async function healthy(url, expected = 200) {
  for (let i = 0; i < 36; i++) {
    if ((await status(url)) === expected) return;
    await delay(350);
  }
  throw new Error("Health check failed on " + url);
}
function startFrontend(script, prior, p0) {
  const env = { ...baseEnv, ...prior.env, PM2_HOME: home, PORT: "20128", HOSTNAME: "0.0.0.0",
    ...(p0 ? { ENABLE_TRACE_INSPECTION: "true", NEXT_DIST_DIR: ".next-p21-prod" } : {}) };
  if (!p0 && !prior.env.NEXT_DIST_DIR) delete env.NEXT_DIST_DIR;
  invoke(["start", script, "--name", "toprouter", "--cwd", root,
    "--max-memory-restart", "1G", "--kill-timeout", "15000"], env);
}
async function run() {
  const processes = list();
  const previousFrontend = snapshot(processes.find(p => p.name === "toprouter"));
  const previousBackend = snapshot(processes.find(p => p.name === "toprouter-backend"));
  if (previousFrontend.status !== "online" || previousBackend.status !== "online")
    throw new Error("Production PM2 app unexpectedly not online");
  if (previousFrontend.script !== oldFrontend)
    throw new Error("Production frontend changed since P2.0; refusing to overwrite unrecognized runtime");
  if (!existsSync(newFrontend) || !existsSync(oldFrontend))
    throw new Error("Missing release or rollback artifact");
  const routes = JSON.parse(readFileSync(join(release, "routes-manifest.json"), "utf8")).rewrites;
  const rewrites = Array.isArray(routes) ? routes : Object.values(routes || {}).filter(Array.isArray).flat();
  const target = rewrites.find(x => x.source === "/v1/:path*");
  if (!target || !String(target.destination).startsWith("http://127.0.0.1:3030/"))
    throw new Error("P2.1 build does not route /v1 to production Express backend 3030");
  const protectedBackups = require("node:fs").readdirSync(join(root, ".p2-backups"))
    .filter(file => /^toprouter-before-p2-.*\.dump$/.test(file));
  if (!protectedBackups.length) throw new Error("Refusing DB migration without a PostgreSQL backup");
  await healthy("http://127.0.0.1:20128/api/health");
  await healthy("http://127.0.0.1:3030/v1/models");
  console.log("P21_PRECHECK_PASS preserve_existing_secrets=true correct_backend_rewrite=true");
  if (!process.argv.includes("--deploy")) {
    console.log("DRY_RUN_NO_CHANGES");
    return;
  }

  // Include all existing PM2 services in a private backup before modifying two.
  invoke(["save"]);
    chmodSync(join(home, "dump.pm2"), 0o600);
  const backup = join(home, "backup-before-p21-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json");
  copyFileSync(join(home, "dump.pm2"), backup);
  chmodSync(backup, 0o600);
  const sourceFiles = [
    "src/sse/handlers/chat.js",
    "src/sse/services/auth.js",
    "open-sse/services/combo.js",
    "open-sse/handlers/chatCore.js",
    "open-sse/handlers/chatCore/streamingHandler.js",
  ];
  const oldSource = new Map();
  for (const file of sourceFiles) {
    // Snapshot the last committed P1 version even when the worktree already
    // contains P2 changes; HEAD stays on P1 until after successful deployment.
    oldSource.set(file, execFileSync("git", ["show", "HEAD:" + file], { cwd: root, encoding: "utf8" }));
  }
  let backUpdated = false, frontChanged = false;
  try {
    invoke(["restart", "toprouter-backend", "--update-env"],
      { ...baseEnv, ...previousBackend.env, ENABLE_TRACE_INSPECTION: "true",
        TOPROUTER_SMART_ROUTING_MODE: "shadow",
        TOPROUTER_RETRY_BUDGET_ENFORCE: "false",
      });
    backUpdated = true;
    await healthy("http://127.0.0.1:3030/v1/models");
    const backendNow=snapshot(list().find(p => p.name === "toprouter-backend"));
    if (backendNow.env.ENABLE_TRACE_INSPECTION !== "true" ||
        backendNow.env.TOPROUTER_SMART_ROUTING_MODE !== "shadow" ||
        backendNow.env.TOPROUTER_RETRY_BUDGET_ENFORCE !== "false")
      throw new Error("P2.1 shadow mode or trace flag did not persist");
    console.log("P21_BACKEND_ACTIVE");

    invoke(["stop", "toprouter"]);
    invoke(["delete", "toprouter"]);
    frontChanged = true;
    startFrontend(newFrontend, previousFrontend, true);
    await healthy("http://127.0.0.1:20128/api/health");
    const current = snapshot(list().find(p => p.name === "toprouter"));
    if (current.env.ENABLE_TRACE_INSPECTION !== "true" || current.script !== newFrontend)
      throw new Error("Frontend process or trace flag mismatch");
    for (const k of ["JWT_SECRET", "API_KEY_SECRET", "MACHINE_ID_SALT", "DATABASE_URL"]) {
      if (current.env[k] !== previousFrontend.env[k])
        throw new Error("Unexpected production environment change: " + k);
    }
    if ((await status("http://127.0.0.1:20128/api/usage/request-details/missing-record")) !== 401)
      throw new Error("Unauthorized trace endpoint returned wrong result");
    if ((await status("http://127.0.0.1:20128/api/usage/performance?hours=24")) !== 401)
      throw new Error("Unauthenticated performance analytics not denied");
    if ((await status("http://127.0.0.1:20128/api/keys")) !== 401)
      throw new Error("Private API keys endpoint must reject anonymous access");
    invoke(["save"]);
    chmodSync(join(home, "dump.pm2"), 0o600);
    console.log("P21_PRODUCTION_ACTIVE frontend=20128 backend=3030 private_details=401");
  } catch (e) {
    console.error("P21_DEPLOY_FAILED", e.message);
    if (frontChanged) {
      try { invoke(["delete", "toprouter"]); } catch {}
      try {
        startFrontend(oldFrontend, previousFrontend, false);
        await healthy("http://127.0.0.1:20128/api/health");
        invoke(["save"]);
    chmodSync(join(home, "dump.pm2"), 0o600);
        console.log("P21_FRONTEND_ROLLBACK_OK");
      } catch (rollback) { console.error("P21_ROLLBACK_FAILED", rollback.message); }
    }
    if (backUpdated) {
      try {
        const fs = require("node:fs");
        for (const [file, contents] of oldSource) fs.writeFileSync(join(root, file), contents);
        invoke(["restart", "toprouter-backend", "--update-env"],
          { ...baseEnv, ...previousBackend.env });
        await healthy("http://127.0.0.1:3030/v1/models");
        console.log("P21_BACKEND_ROLLBACK_OK");
      } catch (failure) {
        console.error("P21_BACKEND_ROLLBACK_FAILED", failure.message);
      }
    }
    process.exitCode = 1;
  }
}
run().catch(e => { console.error("P21_ABORTED", e.message); process.exitCode = 1; });

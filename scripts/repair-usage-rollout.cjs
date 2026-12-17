#!/usr/bin/env node
/**
 * Usage dashboard controlled rollout, preserving the active PM2 configuration.
 *
 * --canary: start isolated frontend on localhost:20129, no production disruption.
 * --deploy: require healthy canary, then promote the verified artifact to :20128.
 * Refuse to deploy a partial Next standalone release or missing static assets.
 */
const { execFileSync } = require("node:child_process");
const { existsSync, copyFileSync, mkdirSync, chmodSync, readFileSync } = require("node:fs");
const { join, resolve } = require("node:path");

const root = resolve(__dirname, "..");
const dist = ".next-usage-repair-prod";
const release = join(root, dist);
const entrypoint = join(release, "standalone", "custom-server.js");
const pm2Home = "/home/sirobo/.pm2";
const canaryName = "toprouter-usage-canary";

function pm2(args, env = process.env) {
  return execFileSync("pm2", args, {
    cwd: root, env: { ...env, PM2_HOME: pm2Home },
    encoding: "utf8", timeout: 60000, maxBuffer: 20 * 1024 * 1024,
  });
}
function app(name) {
  return JSON.parse(pm2(["jlist"])).find(item => item.name === name);
}
function keepEnvironment(existing) {
  const env = {};
  for (const [key, val] of Object.entries(existing?.pm2_env || {})) {
    if (/^[A-Z][A-Z0-9_]*$/.test(key) && (typeof val === "string" || typeof val === "number")) {
      env[key] = String(val);
    }
  }
  return env;
}
function validateRelease() {
  const required = [
    entrypoint, join(release, "BUILD_ID"), join(release, "routes-manifest.json"),
    join(release, "static", "chunks"),
    join(release, "standalone", dist, "static", "chunks"),
  ];
  for (const path of required) if (!existsSync(path)) throw new Error("Incomplete release: " + path);
  const manifest = JSON.parse(readFileSync(join(release, "routes-manifest.json"), "utf8"));
  const rewriteGroups = manifest.rewrites;
  const rewrites = Array.isArray(rewriteGroups) ? rewriteGroups
    : Object.values(rewriteGroups || {}).flatMap(v => Array.isArray(v) ? v : []);
  if (!rewrites.some(r => r.source === "/v1/:path*" && String(r.destination).startsWith("http://127.0.0.1:3030/"))) {
    throw new Error("The release does not preserve the /v1 -> 3030 backend route");
  }
}
function start(name, port, inherited) {
  const env = {
    ...process.env, ...keepEnvironment(inherited),
    NEXT_DIST_DIR: dist, PORT: String(port),
    HOSTNAME: port === 20129 ? "127.0.0.1" : String(inherited.pm2_env.HOSTNAME || "0.0.0.0"),
    PM2_HOME: pm2Home,
  };
  pm2(["start", entrypoint, "--name", name, "--cwd", root,
    "--max-memory-restart", "1G", "--kill-timeout", "15000"], env);
}
const pause = ms => new Promise(r => setTimeout(r, ms));
async function ready(port) {
  const base = "http://127.0.0.1:" + port;
  for (let i = 0; i < 45; i++) {
    try {
      const health = await fetch(base + "/api/health", { signal: AbortSignal.timeout(1500) });
      if (!health.ok) throw new Error("Health " + health.status);
      const html = await fetch(base + "/dashboard/usage", { redirect: "manual", signal: AbortSignal.timeout(1800) });
      if (!([200, 307, 302].includes(html.status))) throw new Error("Usage " + html.status);
      const manifest = JSON.parse(readFileSync(join(release, "build-manifest.json"), "utf8"));
      const asset = manifest.rootMainFiles?.find(x => x.endsWith(".js"));
      if (!asset) throw new Error("No bundle in build manifest");
      const file = await fetch(base + "/_next/" + asset, { signal: AbortSignal.timeout(1800) });
      if (!file.ok) throw new Error("Asset " + file.status);
      return;
    } catch (err) {
      if (i === 44) throw err;
      await pause(500);
    }
  }
}
async function run() {
  const mode = process.argv[2];
  if (mode !== "--canary" && mode !== "--deploy") throw new Error("Specify --canary or --deploy");
  validateRelease();
  const existing = app("toprouter");
  if (!existing || existing.pm2_env.status !== "online") throw new Error("Missing active TopRouter frontend");

  if (mode === "--canary") {
    const old = app(canaryName);
    if (old) {
      pm2(["delete", canaryName]);
    }
    start(canaryName, 20129, existing);
    await ready(20129);
    console.log("USAGE_CANARY_READY port=20129 assets=200 dashboard=ok production_unchanged=true");
    return;
  }

  if (app(canaryName)?.pm2_env.status !== "online") throw new Error("Run --canary first");
  await ready(20129);
  pm2(["save"]);
  const backup = join(pm2Home, "backup-before-usage-repair-" + Date.now() + ".json");
  mkdirSync(pm2Home, { recursive: true });
  copyFileSync(join(pm2Home, "dump.pm2"), backup);
  chmodSync(backup, 0o600);
  const previous = existing.pm2_env.pm_exec_path;

  let switched = false;
  try {
    pm2(["delete", "toprouter"]);
    switched = true;
    start("toprouter", 20128, existing);
    await ready(20128);
    await ready(20129);
    pm2(["save"]);
    chmodSync(join(pm2Home, "dump.pm2"), 0o600);
    console.log("USAGE_PRODUCTION_PROMOTED frontend=online static=200 backend_untouched=true rollback_backup=saved");
  } catch (error) {
    console.error("USAGE_ROLLOUT_ERROR", error.message);
    if (switched) {
      try {
        if (app("toprouter")) pm2(["delete", "toprouter"]);
        if (existsSync(previous)) {
          const env = { ...process.env, ...keepEnvironment(existing), PORT: "20128", PM2_HOME: pm2Home };
          pm2(["start", previous, "--name", "toprouter", "--cwd",
            existing.pm2_env.pm_cwd || root], env);
          await ready(20128);
          console.error("PREVIOUS_FRONTEND_RESTORED");
        } else {
          console.error("PREVIOUS_ARTIFACT_MISSING, verified canary remains healthy on port 20129");
        }
      } catch (rollback) {
        console.error("ROLLBACK_ERROR", rollback.message);
      }
    }
    throw error;
  }
}
run().catch(err => { console.error("USAGE_ROLLOUT_ABORTED", err.message); process.exitCode = 1; });

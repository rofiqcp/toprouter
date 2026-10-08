/**
 * Safe parallel P0 deployment: local-only ports.
 * Does not touch the existing production listener at 20128 / backend 3030.
 * Start: pm2 start ecosystem.p0-preview.cjs
 * Stop:  pm2 delete toprouter-p0-preview toprouter-p0-backend
 */
const fs = require("node:fs");
const path = require("node:path");
const app = __dirname;
const built = path.join(app, ".next-p0-check", "standalone", "custom-server.js");
if (!fs.existsSync(built)) throw new Error("P0 build missing. Run NEXT_DIST_DIR=.next-p0-check npm run build first.");
const apps = require("./ecosystem.config.cjs").apps;
const backend = apps.find(a => a.name === "toprouter-backend");
const frontend = apps.find(a => a.name === "toprouter");
module.exports = {
  apps: [
    {
      name: "toprouter-p0-backend",
      cwd: app,
      script: "node",
      args: "--experimental-default-type=module --import ./src/backend/register.mjs src/backend/server.js",
      instances: 1, exec_mode: "fork", watch: false, autorestart: true,
      kill_timeout: 15000, max_memory_restart: "1G",
      env: { ...backend.env, BACKEND_PORT: "3031", BACKEND_HOST: "127.0.0.1", ENABLE_TRACE_INSPECTION: "true" },
    },
    {
      name: "toprouter-p0-preview",
      cwd: app,
      script: "node",
      args: ".next-p0-check/standalone/custom-server.js",
      instances: 1, exec_mode: "fork", watch: false, autorestart: true,
      kill_timeout: 15000, max_memory_restart: "1G",
      env: {
        ...frontend.env,
        PORT: "20129", HOSTNAME: "127.0.0.1",
        BACKEND_PORT: "3031", BACKEND_HOST: "127.0.0.1",
        ENABLE_TRACE_INSPECTION: "true",
        NEXT_DIST_DIR: ".next-p0-check",
      },
    },
  ],
};

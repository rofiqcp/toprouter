#!/usr/bin/env node

// Install optional desktop tray support. Gateway storage uses PostgreSQL.
const { ensureTrayRuntime } = require("./trayRuntime");

try {
  ensureTrayRuntime({ silent: false });
} catch (e) {
  console.warn(`[toprouter] tray runtime skipped: ${e.message}`);
}

process.exit(0);

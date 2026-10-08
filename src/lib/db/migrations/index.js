// Migration registry — append new entries when schema changes.
// Each migration: { version: number, name: string, up(db): void }
// Versions MUST be unique and monotonically increasing.
import m001 from "./001-initial.js";
import m002 from "./002-usage-timestamp-to-timestamptz.js";
import m003 from "./003-oauth-clients.js";
import m004 from "./004-remove-usage-dedup-index.js";
import m005 from "./005-api-key-fingerprints.js";

const createMigration = (version, name, upFn) => ({ version, name, up: upFn });

export const MIGRATIONS = [m001, m002, m003, m004, m005].sort((a, b) => a.version - b.version);

export function latestVersion() {
  return MIGRATIONS.length ? MIGRATIONS[MIGRATIONS.length - 1].version : 0;
}

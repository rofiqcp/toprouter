// Migration registry — append new entries when schema changes.
// Each migration: { version: number, name: string, up(db): void }
// Versions MUST be unique and monotonically increasing.
import m001 from "./001-initial.js";
import m002 from "./002-usage-timestamp-to-timestamptz.js";
import m003 from "./003-oauth-clients.js";
import m004 from "./004-remove-usage-dedup-index.js";
import m005 from "./005-api-key-fingerprints.js";
import m006 from "./006-api-key-policy.js";

import m007 from "./007-gateway-admissions.js";
import m008 from "./008-api-key-access.js";
import m009 from "./009-combo-token-limits.js";
import m010 from "./010-period-token-admissions.js";
import m011 from "./011-api-key-limits.js";
import m012 from "./012-drop-duplicate-indexes.js";

export const MIGRATIONS = [m001, m002, m003, m004, m005, m006, m007, m008, m009, m010, m011, m012].sort((a, b) => a.version - b.version);

export function latestVersion() {
  return MIGRATIONS.length ? MIGRATIONS[MIGRATIONS.length - 1].version : 0;
}

import { NextResponse } from "next/server";
import { access, constants } from "fs/promises";
import { homedir } from "os";
import { join } from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import { decodeStoredDpopKey, isEncryptedCursorSecret, unwrapCursorStoredSession } from "open-sse/utils/cursorSession.js";

const execFileAsync = promisify(execFile);
const json = (body, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });

const ACCESS_TOKEN_KEYS = ["cursorAuth/accessToken", "cursorAuth/token"];
const REFRESH_TOKEN_KEY = "cursorAuth/refreshToken";
const DPOP_KEY = "cursorAuth/dpopKey";
const MACHINE_ID_KEYS = [
  "storage.serviceMachineId",
  "storage.machineId",
  "telemetry.machineId",
];

/** Get candidate db paths by platform */
function getCandidatePaths(platform) {
  const home = homedir();

  if (platform === "darwin") {
    return [
      join(
        home,
        "Library/Application Support/Cursor/User/globalStorage/state.vscdb",
      ),
      join(
        home,
        "Library/Application Support/Cursor - Insiders/User/globalStorage/state.vscdb",
      ),
    ];
  }

  if (platform === "win32") {
    const appData = process.env.APPDATA || join(home, "AppData", "Roaming");
    const localAppData =
      process.env.LOCALAPPDATA || join(home, "AppData", "Local");
    return [
      join(appData, "Cursor", "User", "globalStorage", "state.vscdb"),
      join(
        appData,
        "Cursor - Insiders",
        "User",
        "globalStorage",
        "state.vscdb",
      ),
      join(localAppData, "Cursor", "User", "globalStorage", "state.vscdb"),
      join(
        localAppData,
        "Programs",
        "Cursor",
        "User",
        "globalStorage",
        "state.vscdb",
      ),
    ];
  }

  return [
    join(home, ".config/Cursor/User/globalStorage/state.vscdb"),
    join(home, ".config/cursor/User/globalStorage/state.vscdb"),
  ];
}

const normalize = (raw) => {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return typeof parsed === "string" ? parsed.trim() || null : null;
  } catch {
    return value;
  }
};

/** Read only the existing known keys and always close the native database. */
async function extractTokensViaBetterSqlite(dbPath) {
  const { default: Database } = await import("better-sqlite3");
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const query = db.prepare("SELECT value FROM itemTable WHERE key=? LIMIT 1");
    const first = keys => {
      for (const key of keys) {
        const value = normalize(query.get(key)?.value);
        if (value) return value;
      }
      return null;
    };
    // dpopKey is stored as raw JSON (a JWK), so it is read without normalize().
    const dpopKey = query.get(DPOP_KEY)?.value ?? null;
    return {
      accessToken: first(ACCESS_TOKEN_KEYS),
      refreshToken: first([REFRESH_TOKEN_KEY]),
      dpopKey: typeof dpopKey === "string" && dpopKey.trim() ? dpopKey : null,
      machineId: first(MACHINE_ID_KEYS),
    };
  } finally {
    db.close();
  }
}

/**
 * Extract tokens via sqlite3 CLI.
 * Fallback when better-sqlite3 native bindings are unavailable.
 */
async function extractTokensViaCLI(dbPath) {
  const query = async (sql) => {
    const { stdout } = await execFileAsync("sqlite3", ["-readonly", dbPath, sql], {
      timeout: 10000,
    });
    return stdout.trim();
  };

  // Try each key in priority order
  let accessToken = null;
  for (const key of ACCESS_TOKEN_KEYS) {
    try {
      const raw = await query(
        `SELECT value FROM itemTable WHERE key='${key}' LIMIT 1`,
      );
      if (raw) {
        accessToken = normalize(raw);
        break;
      }
    } catch {
      /* try next */
    }
  }

  let machineId = null;
  for (const key of MACHINE_ID_KEYS) {
    try {
      const raw = await query(
        `SELECT value FROM itemTable WHERE key='${key}' LIMIT 1`,
      );
      if (raw) {
        machineId = normalize(raw);
        break;
      }
    } catch {
      /* try next */
    }
  }

  let refreshToken = null;
  let dpopKey = null;
  try { refreshToken = normalize(await query(`SELECT value FROM itemTable WHERE key='${REFRESH_TOKEN_KEY}' LIMIT 1`)); } catch { /* optional */ }
  try { dpopKey = await query(`SELECT value FROM itemTable WHERE key='${DPOP_KEY}' LIMIT 1`); } catch { /* optional */ }

  return { accessToken, refreshToken, dpopKey, machineId };
}

async function readCursorSafeStoragePassword() {
  const { stdout } = await execFileAsync("security", [
    "find-generic-password",
    "-s", "Cursor Safe Storage",
    "-a", "Cursor",
    "-w",
  ], { timeout: 20000 });
  const password = stdout.trim();
  if (!password) throw new Error("Cursor Safe Storage keychain item is empty");
  return password;
}

function cursorImportPayload(tokens) {
  return {
    found: true,
    accessToken: tokens.accessToken,
    machineId: tokens.machineId,
    ...(tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
    ...(tokens.dpopJwk ? { dpopJwk: tokens.dpopJwk } : {}),
  };
}

async function revealCursorSession(tokens) {
  const encrypted = isEncryptedCursorSecret(tokens.accessToken) || isEncryptedCursorSecret(tokens.refreshToken);
  if (!encrypted) {
    let dpopJwk = null;
    try { dpopJwk = decodeStoredDpopKey(tokens.dpopKey); } catch { dpopJwk = null; }
    return { ...tokens, dpopJwk };
  }
  if (process.platform !== "darwin") {
    throw new Error("This Cursor login is encrypted at rest. Decrypt it on the Mac that holds the Cursor Safe Storage keychain item.");
  }
  const password = await readCursorSafeStoragePassword();
  return unwrapCursorStoredSession(tokens, password);
}

/**
 * GET /api/oauth/cursor/auto-import
 * Auto-detect and extract Cursor tokens from local SQLite database.
 * Strategy: better-sqlite3 → sqlite3 CLI → manual fallback
 */
export async function GET() {
  try {
    const platform = process.platform;
    if (!["darwin", "win32", "linux"].includes(platform)) return json({found:false,error:"Unsupported platform"},400);
    const candidates = getCandidatePaths(platform);

    let dbPath = null;
    for (const candidate of candidates) {
      try {
        await access(candidate, constants.R_OK);
        dbPath = candidate;
        break;
      } catch {
        // Try next candidate
      }
    }

    if (!dbPath) {
      return json({ found:false, error:"Cursor database not found on the TopRouter host. Open Cursor locally or enter your credentials manually." });
    }

    // On Linux, verify Cursor is actually installed (not just leftover config)
    if (platform === "linux") {
      let cursorInstalled = false;
      try {
        await execFileAsync("which", ["cursor"], { timeout: 5000 });
        cursorInstalled = true;
      } catch {
        try {
          const desktopFile = join(homedir(), ".local/share/applications/cursor.desktop");
          await access(desktopFile, constants.R_OK);
          cursorInstalled = true;
        } catch { /* not found */ }
      }
      if (!cursorInstalled) {
        return json({
          found: false,
          error: "Cursor config files found but Cursor IDE does not appear to be installed. Skipping auto-import.",
        });
      }
    }

    // Strategy 1: better-sqlite3 (bundled — no external tools required)
    // Strategy 2: sqlite3 CLI. A decrypt or keychain failure is returned as-is;
    // it is not a missing database driver.
    let extracted = null;
    try {
      extracted = await extractTokensViaBetterSqlite(dbPath);
    } catch {
      extracted = null;
    }
    if (!extracted?.accessToken) {
      try {
        extracted = await extractTokensViaCLI(dbPath);
      } catch {
        extracted = null;
      }
    }
    if (extracted?.accessToken && extracted?.machineId) {
      const tokens = await revealCursorSession(extracted);
      return json(cursorImportPayload(tokens));
    }

    // Strategy 3: ask user to paste manually
    return json({ found: false, windowsManual: true });
  } catch (error) {
    console.warn("Cursor local auto-import failed");
    // Only the fixed, secret-free "encrypted at rest" guidance is passed through.
    const encryptedAtRest = /encrypted at rest/i.test(String(error?.message || ""));
    return json({ found:false,error: encryptedAtRest ? error.message : "Local Cursor import failed. Enter your credentials manually." },500);
  }
}

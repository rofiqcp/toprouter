import { randomBytes, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { createServer } from "node:net";
import {
  CODEBUDDY_CLI, CODEBUDDY_SAFE_ARGS, codebuddyAccountHome, codebuddyEnvironment,
  stopCodebuddyProcess,
} from "open-sse/executors/codebuddy-local.js";

const MAX_AGE = 12 * 60 * 1000;
const regions = { cn: { method: "internal", host: "copilot.tencent.com" }, intl: { method: "external", host: "www.codebuddy.ai" } };
const sessions = globalThis.__toprouterCodebuddySessions ??= new Map();
const starting = globalThis.__toprouterCodebuddyStarting ??= new Set();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(error => error ? reject(error) : resolve(port));
    });
  });
}

async function call(session, endpoint, body, timeoutMs = 20000) {
  const response = await fetch("http://127.0.0.1:" + session.port + "/api/v1/auth/account/" + endpoint, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: "Bearer " + session.password,
      "x-codebuddy-request": "1", "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(timeoutMs), cache: "no-store",
  });
  if (!response.ok) throw new Error("CodeBuddy CLI authentication endpoint returned HTTP " + response.status + ".");
  const json = await response.json();
  return json.data ?? json;
}

function findSession(id) {
  const session = sessions.get(id);
  if (!session || Date.now() - session.started >= MAX_AGE) {
    if (session) void cancelCodebuddyAuthorization(id);
    const error = new Error("CodeBuddy authorization expired. Start a new connection.");
    error.status = 404;
    throw error;
  }
  return session;
}

function publicStatus(session, status) {
  return {
    id: session.id,
    status: status.authenticated === true ? "ready" : status.loginError || status.unavailable ? "error" : "waiting",
    authorizationUrl: session.url || "",
    ...(status.loginError || status.unavailable ? { error: "CodeBuddy CLI could not complete authorization." } : {}),
  };
}

async function stop(session) {
  stopCodebuddyProcess(session.child);
  for (let n = 0; n < 10 && session.child.exitCode === null && session.child.signalCode === null; n++) await sleep(100);
  stopCodebuddyProcess(session.child, "SIGKILL");
}

export async function startCodebuddyAuthorization(region) {
  if (!Object.hasOwn(regions, region)) {
    const error = new Error("Choose China or International CodeBuddy.");
    error.status = 400;
    throw error;
  }
  if (sessions.size + starting.size >= 4) {
    const error = new Error("Too many pending CodeBuddy sign-ins. Cancel one or retry later.");
    error.status = 429;
    throw error;
  }
  const id = randomUUID(), home = codebuddyAccountHome(id);
  starting.add(id);
  let session, created = false;
  try {
    await mkdir(dirname(home), { recursive: true, mode: 0o700 });
    await mkdir(home, { mode: 0o700 });
    created = true;
    const port = await freePort(), password = randomBytes(32).toString("hex");
    const child = spawn(CODEBUDDY_CLI, [
      "--serve", "--host", "127.0.0.1", "--port", String(port), "--auth", "password", ...CODEBUDDY_SAFE_ARGS,
    ], { cwd: home, detached: true, stdio: "ignore", env: codebuddyEnvironment(home, { CODEBUDDY_GATEWAY_PASSWORD: password }) });
    session = { id, home, region, port, password, child, started: Date.now(), keep: false };
    child.on("error", () => {});
    sessions.set(id, session);
    starting.delete(id);
    session.timer = setTimeout(() => void cancelCodebuddyAuthorization(id), MAX_AGE);
    session.timer.unref();
    let ready;
    for (let n = 0; n < 40; n++) {
      if (child.exitCode !== null || child.signalCode !== null) break;
      try { ready = await call(session, "status", undefined, 1200); if (ready.loginMethods?.some(m => m.id === regions[region].method)) break; } catch {}
      await sleep(500);
    }
    if (!ready?.loginMethods?.some(m => m.id === regions[region].method)) throw new Error("CodeBuddy CLI did not expose the requested login method.");
    if (ready.authenticated === true) throw new Error("New CodeBuddy profile was already authenticated. No account was added.");
    const login = await call(session, "login", { method: regions[region].method });
    if (!login.success || !login.authUrl) throw new Error("Unable to start CodeBuddy CLI browser authorization.");
    const url = new URL(login.authUrl);
    if (url.protocol !== "https:" || url.hostname !== regions[region].host || url.username || url.password) throw new Error("Unexpected CodeBuddy authorization URL.");
    session.url = url.toString();
    return publicStatus(session, { authenticated: false });
  } catch (error) {
    if (session) await cancelCodebuddyAuthorization(id);
    else if (created) await rm(home, { recursive: true, force: true });
    throw error;
  } finally { starting.delete(id); }
}

export async function getCodebuddyAuthorization(id) {
  const session = findSession(id);
  if (session.verified) return publicStatus(session, { authenticated: true });
  return publicStatus(session, await call(session, "status"));
}

export async function finishCodebuddyAuthorization(id) {
  const session = findSession(id);
  if (session.verified) return session.verified;
  if (session.completing) {
    const error = new Error("CodeBuddy account verification is in progress.");
    error.status = 409;
    throw error;
  }
  session.completing = true;
  try {
    const status = await call(session, "status");
    if (status.authenticated !== true) {
      const error = new Error("CodeBuddy login has not yet been approved.");
      error.status = 409;
      throw error;
    }
    const account = status.account || {};
    const label = [account.email, account.nickname, account.name, account.userName, account.username].find(v => typeof v === "string" && v.trim()) || "";
    const subject = [account.userId, account.id, account.uid, account.email]
      .find(v => (typeof v === "string" && v.trim()) || typeof v === "number");
    if (subject === undefined) throw new Error("CodeBuddy did not return an account identity. No account was added.");
    // Authentication and model availability are different checks. A valid login
    // must not be discarded merely because a model is unavailable.
    await stop(session);
    if (sessions.get(id) !== session) throw new Error("CodeBuddy authorization was cancelled.");
    session.verified = { accountId: id, region: session.region, label: label.slice(0, 160), subject: String(subject).trim() };
    return session.verified;
  } finally { session.completing = false; }
}

export async function cancelCodebuddyAuthorization(id, keep = false) {
  const session = sessions.get(id);
  if (!session) return;
  sessions.delete(id);
  clearTimeout(session.timer);
  await stop(session);
  if (!keep) await rm(session.home, { recursive: true, force: true });
}

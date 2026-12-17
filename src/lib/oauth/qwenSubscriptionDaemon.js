import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";

const BASE_DIR = join(homedir(), ".toprouter", "qwen-accounts");
const QWEN_PATH = process.env.QWEN_CLI_PATH || join(homedir(), ".local", "bin", "qwen");
const WORKSPACE = join(homedir(), "toprouter");
const MAX_AGE_MS = 12 * 60 * 1000;
const sessions = new Map();
const accountIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function getQwenAccountHome(accountId) {
  if (!accountIdPattern.test(accountId || "")) throw new Error("Invalid Qwen account identifier.");
  return join(BASE_DIR, accountId);
}

async function findPort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function authCall(session, method, pathname, body, timeoutMs = 12000) {
  const response = await fetch("http://127.0.0.1:" + session.port + pathname, {
    method,
    headers: { Authorization: "Bearer " + session.token, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  if (response.status === 204) return {};
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error("Qwen authorization failed: " + (result.code || result.error || response.status));
    error.status = response.status;
    throw error;
  }
  return result;
}

async function waitForDaemon(session) {
  for (let attempt = 0; attempt < 35; attempt++) {
    if (session.child.exitCode !== null) break;
    try {
      const health = await authCall(session, "GET", "/health", undefined, 1200);
      if (health) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 650));
  }
  throw new Error("Unable to start an isolated Qwen authorization session.");
}

function present(session, status) {
  const url = status.authorizationUrl;
  let authorizationUrl = "";
  if (typeof url === "string") {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === "https:" && parsed.hostname === "chat.qwen.ai") authorizationUrl = parsed.toString();
    } catch {}
  }
  return {
    id: session.id,
    status: status.status || "waiting",
    authorizationUrl,
    ...(status.errorCode ? { error: status.errorCode } : {}),
  };
}

function getSession(id) {
  if (!accountIdPattern.test(id || "")) throw new Error("Invalid Qwen OAuth flow identifier.");
  const session = sessions.get(id);
  if (!session) {
    const error = new Error("Authorization session expired. Select Connect again.");
    error.status = 404;
    throw error;
  }
  if (Date.now() - session.createdAt >= MAX_AGE_MS) {
    void cancelQwenAuthorization(id);
    const error = new Error("Authorization session expired. Select Connect again.");
    error.status = 410;
    throw error;
  }
  return session;
}

export async function startQwenAuthorization() {
  const id = randomUUID();
  const home = getQwenAccountHome(id);
  await mkdir(BASE_DIR, { recursive: true, mode: 0o700 });
  await mkdir(home, { mode: 0o700 });
  const port = await findPort();
  const token = randomBytes(32).toString("hex");
  const child = spawn(QWEN_PATH, [
    "serve", "--no-web", "--require-auth", "--hostname", "127.0.0.1",
    "--port", String(port), "--workspace", WORKSPACE,
  ], {
    cwd: WORKSPACE,
    stdio: "ignore",
    env: { ...process.env, QWEN_HOME: home, QWEN_SERVER_TOKEN: token },
  });
  child.on("error", () => {});
  const session = { id, home, port, token, child, createdAt: Date.now(), daemonFlowId: null, finished: false };
  sessions.set(id, session);
  session.expiration = setTimeout(() => {
    void cancelQwenAuthorization(id);
  }, MAX_AGE_MS);
  session.expiration.unref();
  try {
    await waitForDaemon(session);
    const flow = await authCall(session, "POST", "/auth/subscription/flows?paywallScene=cli", {});
    if (!flow.id) throw new Error("Qwen Code did not create the authorization flow.");
    session.daemonFlowId = flow.id;
    return present(session, flow);
  } catch (error) {
    await cancelQwenAuthorization(id);
    throw error;
  }
}

export async function getQwenAuthorization(id) {
  const session = getSession(id);
  const status = await authCall(session, "GET", "/auth/subscription/flows/" + encodeURIComponent(session.daemonFlowId));
  return present(session, status);
}

export async function finishQwenAuthorization(id) {
  const session = getSession(id);
  if (session.finished) throw new Error("Authorization has already been completed.");
  const status = await authCall(session, "GET", "/auth/subscription/flows/" + encodeURIComponent(session.daemonFlowId));
  if (status.status !== "ready") {
    const error = new Error("Qwen authorization is not yet approved.");
    error.status = 409;
    throw error;
  }
  const activated = await authCall(
    session, "POST", "/workspaces/" + encodeURIComponent(WORKSPACE) + "/auth/subscription", {},
    45000,
  );
  if (activated.authType !== "qwen-subscription") {
    throw new Error("Qwen Code could not activate the subscription.");
  }

  // The official Qwen Code daemon holds the OAuth tokens in the isolated QWEN_HOME.
  // Never send or persist OAuth tokens in a TopRouter connection record.
  const { getLocalQwenStatus, runQwenCli } = await import("open-sse/executors/qwen-cli.js");
  const local = await getLocalQwenStatus({ accountId: session.id });
  if (!local.ready) throw new Error("The new Qwen subscription is not ready for inference.");
  const model = local.models.includes("qwen3.8-flash") ? "qwen3.8-flash" : local.models[0];
  const inference = await runQwenCli({
    model, accountId: session.id,
    body: { messages: [{ role: "user", content: "Reply exactly QWEN_OK." }] },
  });
  if (!inference.text?.trim()) throw new Error("Qwen subscription model returned an empty result.");

  const info = status.userInfo && typeof status.userInfo === "object" ? status.userInfo : {};
  const identity = {
    sub: typeof info.sub === "string" ? info.sub.slice(0, 160) : "",
    email: typeof info.email === "string" ? info.email.slice(0, 200) : "",
    name: typeof info.name === "string" ? info.name.slice(0, 160) : "",
    memberType: typeof info.member_type === "string" ? info.member_type.slice(0, 70) : "",
  };
  session.finished = true;
  return { accountId: session.id, models: local.models, identity };
}

export async function cancelQwenAuthorization(id) {
  const session = sessions.get(id);
  if (!session) return;
  sessions.delete(id);
  clearTimeout(session.expiration);
  if (session.daemonFlowId) {
    try {
      await authCall(session, "DELETE", "/auth/subscription/flows/" + encodeURIComponent(session.daemonFlowId));
    } catch {}
  }
  if (session.child.exitCode === null) {
    session.child.kill("SIGTERM");
    await new Promise((resolve) => setTimeout(resolve, 350));
    if (session.child.exitCode === null) session.child.kill("SIGKILL");
  }
  if (!session.finished) await rm(session.home, { recursive: true, force: true });
}

import crypto from "node:crypto";
import { getProviderConnections, createProviderConnection, updateProviderConnection } from "@/lib/db/repos/connectionsRepo";

const BASE = "https://www.workbuddy.cn";
const COOKIE = "workbuddy_oauth_state";

export { COOKIE };

export function workbuddyConfig(request) {
  const clientId = process.env.WORKBUDDY_CLIENT_ID?.trim();
  const clientSecret = process.env.WORKBUDDY_CLIENT_SECRET?.trim();
  // The WorkBuddy callback must use the actual dashboard host, not TopRouter's
  // generic public website (NEXT_PUBLIC_CLOUD_URL may point elsewhere).
  const redirectUri = process.env.WORKBUDDY_REDIRECT_URI?.trim() ||
    new URL("/api/integrations/workbuddy/callback", request.url).toString();
  const scope = (process.env.WORKBUDDY_SCOPE || "user.profile.readable user.localassistant.readable").trim();
  return { clientId, clientSecret, redirectUri, scope, configured: Boolean(clientId && clientSecret && process.env.API_KEY_SECRET) };
}

function key() {
  if (!process.env.API_KEY_SECRET) throw new Error("TopRouter encryption secret unavailable");
  return crypto.createHash("sha256").update(process.env.API_KEY_SECRET).digest();
}

function seal(credentials) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(credentials), "utf8"), cipher.final()]);
  return `v1:${Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64url")}`;
}

function unseal(envelope) {
  if (typeof envelope !== "string" || !envelope.startsWith("v1:")) throw new Error("Unsupported WorkBuddy credential format");
  const bytes = Buffer.from(envelope.slice(3), "base64url");
  if (bytes.length < 29) throw new Error("Invalid WorkBuddy credential");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8"));
}

export function authorizeUrl(config, state) {
  const q = new URLSearchParams({
    response_type: "code", client_id: config.clientId,
    redirect_uri: config.redirectUri, scope: config.scope, state,
  });
  return `${BASE}/openapi/v2/authorize?${q}`;
}

async function fetchTokens(params) {
  const response = await fetch(`${BASE}/openapi/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(20000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`WorkBuddy token endpoint HTTP ${response.status}`);
  const data = await response.json();
  if (!data?.access_token) throw new Error("WorkBuddy token response incomplete");
  return data;
}

export async function exchangeCode(config, code) {
  const data = await fetchTokens({
    grant_type: "authorization_code", code, client_id: config.clientId,
    client_secret: config.clientSecret, redirect_uri: config.redirectUri,
  });
  if (!data.refresh_token) throw new Error("WorkBuddy authorization did not return refresh token");
  return data;
}

export async function refreshCredentials(config, refreshToken) {
  return fetchTokens({
    grant_type: "refresh_token", refresh_token: refreshToken,
    client_id: config.clientId, client_secret: config.clientSecret,
  });
}

async function apiGet(token, url) {
  const response = await fetch(`${BASE}${url}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`WorkBuddy API HTTP ${response.status}`);
  const json = await response.json();
  if (typeof json.code === "number" && json.code !== 0) throw new Error("WorkBuddy API did not grant this scope");
  return json.data ?? json;
}

export async function profile(accessToken) {
  return apiGet(accessToken, "/openapi/v2/user/profile");
}

export async function localAssistantStatus(accessToken) {
  return apiGet(accessToken, "/openapi/v2/localassistant");
}

export async function persistConnection(tokens, user) {
  const openId = tokens.open_id || user?.open_id || null;
  const existing = await getProviderConnections({ provider: "workbuddy" });
  const prior = openId && existing.find(c => c.providerSpecificData?.openId === openId);
  const data = {
    provider: "workbuddy",
    authType: "oauth",
    name: user?.nickname || user?.name || prior?.name || "WorkBuddy",
    isActive: true,
    expiresAt: new Date(Date.now() + Number(tokens.expires_in || 3600) * 1000).toISOString(),
    providerSpecificData: {
      ...(prior?.providerSpecificData || {}),
      openId,
      scope: tokens.scope || "",
      workbuddyCredentials: seal({
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
      }),
    },
    testStatus: "active",
  };
  return prior ? updateProviderConnection(prior.id, data) : createProviderConnection(data);
}

export async function usableToken(config, connection) {
  const credentials = unseal(connection.providerSpecificData?.workbuddyCredentials);
  if (Date.parse(connection.expiresAt || "") > Date.now() + 120000) return credentials.accessToken;
  const refreshed = await refreshCredentials(config, credentials.refreshToken);
  await updateProviderConnection(connection.id, {
    expiresAt: new Date(Date.now() + Number(refreshed.expires_in || 3600) * 1000).toISOString(),
    providerSpecificData: {
      ...connection.providerSpecificData,
      scope: refreshed.scope || connection.providerSpecificData?.scope,
      workbuddyCredentials: seal({
        accessToken: refreshed.access_token,
        refreshToken: refreshed.refresh_token || credentials.refreshToken,
      }),
    },
  });
  return refreshed.access_token;
}

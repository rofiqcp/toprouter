import REGISTRY from "../providers/registry/index.js";
const BLOCKED = /^(?:host|content-.*|connection|transfer-encoding|authorization|proxy-.*|cookie|set-cookie|user-agent|origin|referer|accept.*|te|trailer|upgrade|forwarded|x-forwarded-.*|x-real-ip|.*(?:api-key|token|secret|credential|auth|session|client|device|fingerprint|version|identity).*)$/i;
export function supportsProviderHeaderOverrides(provider) {
  const entry = REGISTRY.find(r => r.id === provider);
  return !!entry?.transport && entry.category === "apikey" && (entry.authType || "apikey") === "apikey";
}
export function normalizeProviderHeaders(headers) {
  if (!headers || typeof headers !== "object" || Array.isArray(headers)) throw new Error("headers must be an object");
  const entries = Object.entries(headers);
  if (entries.length > 20) throw new Error("Too many headers");
  const out = Object.create(null);
  for (const [raw, value] of entries) {
    const name = raw.toLowerCase();
    if (!/^[a-z0-9-]{1,128}$/.test(name) || BLOCKED.test(name)) throw new Error("Header cannot be overridden: " + raw);
    if (Object.hasOwn(out,name)) throw new Error("Duplicate header: " + raw);
    if (typeof value !== "string" || value.length > 8192 || /[\x00-\x1f\x7f-\xff]/.test(value)) throw new Error("Invalid header value");
    if (value) out[name] = value;
  }
  return {...out};
}

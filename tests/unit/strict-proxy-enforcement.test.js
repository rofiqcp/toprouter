// #4333: "Strict Proxy" did not hold. With a strict pool assigned and every
// proxy in it dead, requests still went out over the direct IP — the exact
// leak the setting exists to prevent.
//
// Two halves, one per layer:
//
// 1. resolveConnectionProxyConfig drops strictProxy whenever the pool is not
//    usable (inactive, or saved with an empty proxyUrl). isValidPool gates the
//    only two returns that carry strictProxy, so an unusable strict pool falls
//    through to the legacy/none branches, which report strictProxy:false.
//
// 2. proxyAwareFetch only honours strictProxy inside the catch of a proxy
//    attempt. When no proxy URL resolves there is nothing to try, so it
//    reaches the trailing `return originalFetch(url, options)` and connects
//    directly.
import { describe, expect, it, vi } from "vitest";

vi.mock("@/models", () => ({
  getProxyPoolById: vi.fn(),
}));

const { getProxyPoolById } = await import("@/models");
const { resolveConnectionProxyConfig } = await import("../../src/lib/network/connectionProxy.js");
const { proxyAwareFetch } = await import("../../open-sse/utils/proxyFetch.js");

describe("strict pool keeps strictProxy when the pool is unusable (#4333)", () => {
  it("keeps strictProxy for an inactive strict pool", async () => {
    getProxyPoolById.mockResolvedValue({
      id: "p1", isActive: false, proxyUrl: "http://127.0.0.1:7890", strictProxy: true,
    });
    const cfg = await resolveConnectionProxyConfig({ proxyPoolId: "p1" });
    expect(cfg.strictProxy).toBe(true);
  });

  it("keeps strictProxy for a strict pool saved without a proxy url", async () => {
    getProxyPoolById.mockResolvedValue({
      id: "p2", isActive: true, proxyUrl: "", strictProxy: true,
    });
    const cfg = await resolveConnectionProxyConfig({ proxyPoolId: "p2" });
    expect(cfg.strictProxy).toBe(true);
  });

  it("still reports strictProxy:false for a non-strict pool", async () => {
    getProxyPoolById.mockResolvedValue({
      id: "p3", isActive: false, proxyUrl: "http://127.0.0.1:7890", strictProxy: false,
    });
    const cfg = await resolveConnectionProxyConfig({ proxyPoolId: "p3" });
    expect(cfg.strictProxy).toBe(false);
  });

  it("still reports strictProxy:false when no pool is assigned", async () => {
    const cfg = await resolveConnectionProxyConfig({});
    expect(cfg.strictProxy).toBe(false);
  });
});

describe("strictProxy refuses a direct connection (#4333)", () => {
  it("throws when a pool is assigned but no proxy url resolved", async () => {
    await expect(
      proxyAwareFetch("https://api.example.com/v1/chat", {}, { proxyPoolId: "p1", strictProxy: true }),
    ).rejects.toThrow(/strictProxy/);
  });

  it("throws when the pool is enabled but carries an empty url", async () => {
    await expect(
      proxyAwareFetch("https://api.example.com/v1/chat", {}, { enabled: true, url: "", strictProxy: true }),
    ).rejects.toThrow(/strictProxy/);
  });

  it.each([true,false])("allows direct transport without a configured pool (strictProxy=%s)",async strictProxy=>{
    const directFetch=vi.fn(async()=>Response.json({ok:true}));
    vi.stubEnv("NO_PROXY","*");
    try {
      const response=await proxyAwareFetch("https://example.test",{directFetch},{strictProxy});
      expect(response.status).toBe(200);
      expect(directFetch).toHaveBeenCalledOnce();
    } finally {vi.unstubAllEnvs();}
  });

  it("rejects a missing strict proxy before entering the DNS bypass path",async()=>{
    const directFetch=vi.fn();
    await expect(proxyAwareFetch("https://cloudcode-pa.googleapis.com/v1/test",{directFetch},{proxyPoolId:"p1",strictProxy:true})).rejects.toThrow(/strictProxy/);
    expect(directFetch).not.toHaveBeenCalled();
  });

  it("does not substitute an unrelated environment proxy for a strict pool",async()=>{
    vi.stubEnv("HTTPS_PROXY","http://127.0.0.1:9090");
    const directFetch=Object.assign(vi.fn(),{proxyCapable:true});
    try {
      await expect(proxyAwareFetch("https://example.test",{directFetch},{proxyPoolId:"p1",strictProxy:true})).rejects.toThrow(/strictProxy/);
      expect(directFetch).not.toHaveBeenCalled();
    } finally {vi.unstubAllEnvs();}
  });
});

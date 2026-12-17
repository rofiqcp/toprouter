import { afterEach, expect, it, vi } from "vitest";
import { readDashboard, invalidateCatalog } from "../../src/shared/utils/dashboardReads";
const ok = data => ({ok:true,json:async()=>data});
afterEach(()=>{ invalidateCatalog();vi.unstubAllGlobals();vi.useRealTimers(); });
it("shares pending requests without retaining provider connections", async()=>{
  const fetch=vi.fn().mockResolvedValue(ok({connections:[]}));
  vi.stubGlobal("fetch",fetch);
  await Promise.all([readDashboard("/api/providers"),readDashboard("/api/providers")]);
  expect(fetch).toHaveBeenCalledTimes(1);
  await readDashboard("/api/providers");
  expect(fetch).toHaveBeenCalledTimes(2);
});
it("expires catalogs and invalidates after writes", async()=>{
  vi.useFakeTimers();
  const fetch=vi.fn().mockResolvedValue(ok({combos:[]}));
  vi.stubGlobal("fetch",fetch);
  const load=()=>readDashboard("/api/combos",10000);
  await load();await load();expect(fetch).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(10001);await load();expect(fetch).toHaveBeenCalledTimes(2);
  invalidateCatalog();await load();expect(fetch).toHaveBeenCalledTimes(3);
});
it("retries failed requests",async()=>{
  vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce({ok:false,status:500}).mockResolvedValueOnce(ok([])));
  await expect(readDashboard("/api/combos",10000)).rejects.toThrow("500");
  expect(await readDashboard("/api/combos",10000)).toEqual([]);
});

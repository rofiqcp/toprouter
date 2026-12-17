import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
let dir;
afterEach(()=>{
  vi.doUnmock("@/lib/db/pool.js");
  vi.unstubAllEnvs();
  delete global._toprouterPg;
  vi.resetModules();
  if(dir) fs.rmSync(dir,{recursive:true,force:true});
});
function prepare(url){
  dir=fs.mkdtempSync(path.join(os.tmpdir(),"toprouter-pg-required-"));
  vi.stubEnv("DATA_DIR",dir);
  vi.stubEnv("POSTGRES_ENABLED","true");
  vi.stubEnv("DATABASE_URL",url);
  delete global._toprouterPg;
  vi.resetModules();
}
describe("PostgreSQL required mode",()=>{
  it("rejects missing configuration rather than creating SQLite",async()=>{
    prepare("");
    const {getDatabase}=await import("@/lib/db/driver.js");
    await expect(getDatabase()).rejects.toThrow("DATABASE_URL is missing");
    expect(global._toprouterPg.instance).toBeNull();
    expect(global._toprouterPg.initPromise).toBeNull();
  });
  it("requires PostgreSQL in production even if the flag is disabled",async()=>{
    prepare("");
    vi.stubEnv("NODE_ENV","production");
    vi.stubEnv("POSTGRES_ENABLED","false");
    const {getDatabase}=await import("@/lib/db/driver.js");
    await expect(getDatabase()).rejects.toThrow("DATABASE_URL is missing");
    expect(global._toprouterPg.instance).toBeNull();
  });
  it("does not switch databases when PostgreSQL pool initialization fails",async()=>{
    prepare("postgresql://localhost/test");
    const create=vi.fn().mockRejectedValue(new Error("simulated connection failure"));
    vi.doMock("@/lib/db/pool.js",()=>({createPool:create}));
    const {getDatabase}=await import("@/lib/db/driver.js");
    await expect(getDatabase()).rejects.toThrow("simulated connection failure");
    await expect(getDatabase()).rejects.toThrow("simulated connection failure");
    expect(create).toHaveBeenCalledTimes(2);
    expect(global._toprouterPg.instance).toBeNull();
  });
});

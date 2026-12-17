import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const mocks=vi.hoisted(()=>({fetch:vi.fn(),catalog:vi.fn()}));
vi.mock("undici",async()=>({...await vi.importActual("undici"),fetch:mocks.fetch}));
vi.mock("../../open-sse/services/opencodeFreeCatalog.js",async()=>({...await vi.importActual("../../open-sse/services/opencodeFreeCatalog.js"),getOpenCodeFreeCatalog:mocks.catalog}));
import { OpenCodeExecutor } from "../../open-sse/executors/opencode.js";
const model="deepseek-v4.1-flash-free";
let dir;
beforeEach(()=>{
 dir=mkdtempSync(join(tmpdir(),"tr-replay-"));
 const file=join(dir,"key.json");
 writeFileSync(file,JSON.stringify({bridgeToken:"synthetic-test-key"}),{mode:0o600});
 vi.stubEnv("OPENCODE_LOCAL_BRIDGE_URL","http://127.0.0.1:25191");
 vi.stubEnv("OPENCODE_LOCAL_BRIDGE_SECRET_FILE",file);
 mocks.fetch.mockReset();
 mocks.catalog.mockReset().mockResolvedValue({models:[{id:model}],stale:false});
});
afterEach(()=>{vi.unstubAllEnvs();rmSync(dir,{recursive:true,force:true});});
const run=(overrides={})=>new OpenCodeExecutor().execute({model,body:{messages:[{role:"user",content:"fixture"}]},stream:true,credentials:{},...overrides});
describe("Official OpenCode replay and quota policy",()=>{
 it.each([[429,"overloaded"],[429,"free usage limit"],[403,"access denied"],[500,"server error"],[502,"gateway error"],[503,"unavailable"]])("preserves HTTP %s %s without a second inference attempt",async(status,message)=>{
  const data={error:{message}};
  mocks.fetch.mockImplementation(async()=>Response.json(data,{status,headers:{"retry-after":"30"}}));
  const r=await run();expect(r.response.status).toBe(status);expect(r.response.headers.get("retry-after")).toBe("30");
  expect(await r.response.json()).toEqual(data);expect(mocks.fetch).toHaveBeenCalledTimes(1);
 });
 it("preserves a successful streaming response",async()=>{
  mocks.fetch.mockImplementation(async()=>new Response("data: ok\n\n",{headers:{"content-type":"text/event-stream"}}));
  const r=await run();expect(await r.response.text()).toBe("data: ok\n\n");expect(mocks.fetch).toHaveBeenCalledTimes(1);
 });
 it("does not dispatch an already cancelled request",async()=>{
  const c=new AbortController();c.abort();await expect(run({signal:c.signal})).rejects.toMatchObject({name:"AbortError"});
  expect(mocks.fetch).not.toHaveBeenCalled();
 });
 it("cancels an in-flight request without replay",async()=>{
  const c=new AbortController();
  mocks.fetch.mockImplementation((_url,init)=>new Promise((_,reject)=>{
   if(init.signal.aborted)reject(init.signal.reason);else init.signal.addEventListener("abort",()=>reject(init.signal.reason),{once:true});
  }));
  const pending=run({signal:c.signal});
  await vi.waitFor(()=>expect(mocks.fetch).toHaveBeenCalledOnce());
  c.abort();await expect(pending).rejects.toMatchObject({name:"AbortError"});
  expect(mocks.fetch).toHaveBeenCalledOnce();
 });
 it("a later explicit caller retry is independent of the prior error",async()=>{
  mocks.fetch.mockImplementationOnce(async()=>Response.json({error:{message:"quota"}},{status:429}))
   .mockImplementationOnce(async()=>Response.json({choices:[]}));
  expect((await run()).response.status).toBe(429);expect((await run()).response.status).toBe(200);
  expect(mocks.fetch).toHaveBeenCalledTimes(2);
  const headers=mocks.fetch.mock.calls.map(c=>c[1].headers);
  expect(headers[0]).toEqual(headers[1]);expect(headers[0]["x-opencode-session"]).toBeUndefined();
 });
});

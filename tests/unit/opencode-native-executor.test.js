import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), catalog: vi.fn() }));
vi.mock("undici", async () => ({ ...await vi.importActual("undici"), fetch: mocks.fetch }));
vi.mock("../../open-sse/services/opencodeFreeCatalog.js", async () => ({
  ...await vi.importActual("../../open-sse/services/opencodeFreeCatalog.js"), getOpenCodeFreeCatalog: mocks.catalog,
}));
import { OpenCodeExecutor } from "../../open-sse/executors/opencode.js";

const model="deepseek-v4.1-flash-free";
const request=()=>({model,body:{messages:[{role:"user",content:"fixture"}]},stream:false,credentials:{apiKey:"caller-fixture-key",rawHeaders:{"x-opencode-session":"caller-session"}}});
let dir;
beforeEach(()=>{
  dir=mkdtempSync(join(tmpdir(),"tr-native-fixture-"));
  const file=join(dir,"fixture.json");
  writeFileSync(file,JSON.stringify({bridgeToken:"synthetic-local-test-key"}),{mode:0o600});
  vi.stubEnv("OPENCODE_LOCAL_BRIDGE_SECRET_FILE",file);
  vi.stubEnv("OPENCODE_LOCAL_BRIDGE_URL","http://127.0.0.1:25191");
  mocks.fetch.mockReset().mockImplementation(async()=>Response.json({choices:[{message:{content:"fixture-ok"}}]}));
  mocks.catalog.mockReset().mockResolvedValue({models:[{id:model}],stale:false});
});
afterEach(()=>{vi.unstubAllEnvs();rmSync(dir,{recursive:true,force:true});});
const run = overrides=>new OpenCodeExecutor().execute({...request(),...overrides});
describe("Native OpenCode executor",()=>{
  it("uses only the authenticated localhost bridge; never forwards caller credentials",async()=>{
    const result=await run({});
    expect(result.response.status).toBe(200);
    expect(mocks.fetch).toHaveBeenCalledOnce();
    const [url,init]=mocks.fetch.mock.calls[0];
    expect(url).toBe("http://127.0.0.1:25191/zen/v1/chat/completions");
    expect(init.redirect).toBe("error");
    expect(init.headers.Authorization).toBe("Bearer synthetic-local-test-key");
    expect(JSON.stringify(init.headers)).not.toContain("caller-fixture");
    expect(JSON.stringify(init.headers)).not.toContain("caller-session");
    expect(JSON.parse(init.body)).toEqual({...request().body,model,stream:false});
    expect(result.headers.Authorization).toBeUndefined();
  });
  it("rejects an approved but retired model without making inference",async()=>{
    mocks.catalog.mockResolvedValue({models:[],stale:false});
    const result=await run({});
    expect(result.response.status).toBe(410);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("fails closed when catalog discovery is stale or offline",async()=>{
    mocks.catalog.mockResolvedValue({models:[{id:model}],stale:true});
    expect((await run({})).response.status).toBe(503);
    mocks.catalog.mockRejectedValue(Error("offline"));
    expect((await run({})).response.status).toBe(503);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("rejects a strict proxy URL even without an enable flag",async()=>{
    expect((await run({proxyOptions:{strictProxy:true,connectionProxyUrl:"http://proxy.invalid:8080"}})).response.status).toBe(422);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it("converts an unavailable local transport into a safe retryable response",async()=>{
    mocks.fetch.mockRejectedValue(new TypeError("local fixture connection refused"));
    const r=await run({});
    expect(r.response.status).toBe(503);
    expect(JSON.stringify(await r.response.json())).not.toContain("fixture connection refused");
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });
  it("preserves client cancellation before dispatch",async()=>{
    const controller=new AbortController();controller.abort();
    await expect(run({signal:controller.signal})).rejects.toMatchObject({name:"AbortError"});
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it.each([429,403,502])("preserves upstream HTTP %s without replay",async status=>{
    mocks.fetch.mockImplementation(async()=>Response.json({error:{message:"fixture error"}},{status}));
    const r=await run({});
    expect(r.response.status).toBe(status);
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(await r.response.json()).toEqual({error:{message:"fixture error"}});
  });
  it("rejects tools and multimodal messages before any dispatch",async()=>{
    const body=request().body;
    expect((await run({body:{...body,tools:[{type:"function",function:{name:"fixture"}}],tool_choice:"required"}})).response.status).toBe(422);
    expect((await run({body:{messages:[{role:"user",content:[{type:"image_url",image_url:{url:"fixture"}}]}]}})).response.status).toBe(422);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});

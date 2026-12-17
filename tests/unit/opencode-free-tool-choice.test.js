import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const mocks=vi.hoisted(()=>({fetch:vi.fn(),catalog:vi.fn()}));
vi.mock("undici",async()=>({...await vi.importActual("undici"),fetch:mocks.fetch}));
vi.mock("../../open-sse/services/opencodeFreeCatalog.js",async()=>({...await vi.importActual("../../open-sse/services/opencodeFreeCatalog.js"),getOpenCodeFreeCatalog:mocks.catalog}));
import { OpenCodeExecutor } from "../../open-sse/executors/opencode.js";
const model="deepseek-v4.1-flash-free";
const tools=[{type:"function",function:{name:"get_weather"}}];
const messages=[{role:"user",content:"fixture"}];
let dir;
beforeEach(()=>{
 dir=mkdtempSync(join(tmpdir(),"tr-choice-"));
 const file=join(dir,"key.json");
 writeFileSync(file,JSON.stringify({bridgeToken:"synthetic-test-key"}),{mode:0o600});
 vi.stubEnv("OPENCODE_LOCAL_BRIDGE_URL","http://127.0.0.1:25191");
 vi.stubEnv("OPENCODE_LOCAL_BRIDGE_SECRET_FILE",file);
 mocks.fetch.mockReset().mockImplementation(async()=>Response.json({choices:[]}));
 mocks.catalog.mockReset().mockResolvedValue({models:[{id:model}],stale:false});
});
afterEach(()=>{vi.unstubAllEnvs();rmSync(dir,{recursive:true,force:true});});
const run=body=>new OpenCodeExecutor().execute({model,body:{messages,...body},stream:false,credentials:{}});
describe("Official OpenCode text-only tool policy",()=>{
 it.each(["auto","required",{type:"function",function:{name:"get_weather"}},undefined])("rejects active tool choice %j before dispatch",async tool_choice=>{
  const r=await run({tools,tool_choice});expect(r.response.status).toBe(422);expect(mocks.fetch).not.toHaveBeenCalled();
 });
 it("honors none without modifying caller tool definitions or injecting tools",async()=>{
  const body={tools:structuredClone(tools),tool_choice:"none"};
  const r=await run(body);expect(r.response.status).toBe(200);
  const sent=JSON.parse(mocks.fetch.mock.calls[0][1].body);
  expect(sent.tools).toBeUndefined();expect(sent.tool_choice).toBeUndefined();expect(sent.messages).toEqual(messages);
  expect(body.tools).toEqual(tools);expect(body.tool_choice).toBe("none");
 });
 it("sends an ordinary text request without fake tool definitions",async()=>{
  const r=await run({});expect(r.response.status).toBe(200);
  expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toEqual({messages,model,stream:false});
 });
 it("rejects tool history rather than pretending it is plain text",async()=>{
  const r=await run({messages:[{role:"tool",content:"fixture",tool_call_id:"call1"}]});
  expect(r.response.status).toBe(422);expect(mocks.fetch).not.toHaveBeenCalled();
 });
});

import {describe,it,expect,vi,afterEach} from "vitest";
import {OpenCodeExecutor} from "../../open-sse/executors/opencode.js";
const mock=vi.hoisted(()=>({fetch:vi.fn()}));
vi.mock("undici",async()=>({...await vi.importActual("undici"),fetch:mock.fetch}));
afterEach(()=>vi.unstubAllEnvs());
describe("Native OpenCode proxy isolation",()=>{
 it.each([{connectionProxyEnabled:true,connectionProxyUrl:"socks5://127.0.0.1:9050"},{proxyPoolId:"fixture"},{vercelRelayUrl:"https://fixture.invalid"},{connectionProxyUrl:"http://fixture.invalid"}])("rejects strict per-connection proxy rather than silently bypassing it",async proxy=>{
  vi.stubEnv("OPENCODE_LOCAL_BRIDGE_URL","http://127.0.0.1:25191");
  const r=await new OpenCodeExecutor().execute({model:"deepseek-v4.1-flash-free",body:{messages:[{role:"user",content:"fixture"}]},stream:false,credentials:{},proxyOptions:{...proxy,strictProxy:true}});
  expect(r.response.status).toBe(422);expect(r.url).toBeNull();expect(mock.fetch).not.toHaveBeenCalled();
 });
});

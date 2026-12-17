// Regression tests for the deployed local gateway (the old cloud Worker is absent).
import { beforeEach, describe, expect, it, vi } from "vitest";
const m=vi.hoisted(()=>({getSettings:vi.fn(),getProviderCredentials:vi.fn(),isValidApiKey:vi.fn(),getModelInfo:vi.fn(),handleEmbeddingsCore:vi.fn(),markAccountUnavailable:vi.fn(),clearAccountError:vi.fn()}));
vi.mock("../../src/sse/services/requestAdmission.js",()=>({withRequestAdmission:(_r,run)=>run(_r)}));
vi.mock("../../src/sse/services/keyPolicy.js",()=>({enforceKeyTarget:async()=>null}));
vi.mock("../../src/sse/services/keyAccess.js",()=>({getKeyAccessContext:async()=>null,enforceKeyAccessResolved:async()=>null}));
vi.mock("../../src/sse/services/auth.js",()=>({getProviderCredentials:m.getProviderCredentials,markAccountUnavailable:m.markAccountUnavailable,clearAccountError:m.clearAccountError,extractApiKey:r=>r.headers.get("authorization")?.replace(/^Bearer /,"")||null,isValidApiKey:m.isValidApiKey}));
vi.mock("@/lib/localDb",()=>({getSettings:m.getSettings}));
vi.mock("../../src/sse/services/model.js",()=>({getModelInfo:m.getModelInfo}));
vi.mock("../../open-sse/handlers/embeddingsCore.js",()=>({handleEmbeddingsCore:m.handleEmbeddingsCore}));
vi.mock("../../src/sse/services/tokenRefresh.js",()=>({updateProviderCredentials:vi.fn(),checkAndRefreshToken:async(_p,c)=>c}));
vi.mock("@/lib/usageDb.js",()=>({saveRequestUsage:vi.fn(async()=>{})}));
vi.mock("../../src/sse/utils/logger.js",()=>({request:vi.fn(),debug:vi.fn(),warn:vi.fn(),error:vi.fn(),info:vi.fn(),maskKey:()=>"[masked]"}));
import {handleEmbeddings} from "../../src/sse/handlers/embeddings.js";
const valid={model:"openai/text-embedding-3-small",input:"hello"};
const credential={connectionId:"fixture",connectionName:"Fixture",apiKey:"synthetic-provider-key"};
const call=(body=valid,key="synthetic-client-key",raw=false)=>handleEmbeddings(new Request("http://localhost/v1/embeddings",{method:"POST",headers:key?{authorization:"Bearer "+key}:{},body:raw?body:JSON.stringify(body)}));
beforeEach(()=>{
 vi.resetAllMocks();m.getSettings.mockResolvedValue({requireApiKey:true});m.isValidApiKey.mockResolvedValue(true);
 m.getModelInfo.mockResolvedValue({provider:"openai",model:"text-embedding-3-small"});m.getProviderCredentials.mockResolvedValue(credential);
 m.handleEmbeddingsCore.mockImplementation(async()=>({success:true,response:Response.json({object:"list",data:[{embedding:[0.1,0.2]}]})}));
});
describe("Deployed gateway embedding route",()=>{
 it("rejects missing key",async()=>{expect((await call(valid,null)).status).toBe(401);expect(m.handleEmbeddingsCore).not.toHaveBeenCalled();});
 it("rejects invalid key",async()=>{m.isValidApiKey.mockResolvedValue(false);expect((await call()).status).toBe(401);});
 it.each([null,[],false,"invalid",123])("rejects non-object JSON %j",async body=>{expect((await call(body)).status).toBe(400);expect(m.handleEmbeddingsCore).not.toHaveBeenCalled();});
 it("rejects malformed JSON",async()=>{expect((await call("{","synthetic-client-key",true)).status).toBe(400);});
 it.each([{input:"hello"},{model:"openai/m"},{model:42,input:"hello"},{model:"openai/m",input:{x:1}},{model:"openai/m",input:[]},{model:"openai/m",input:[-1,2]}])("rejects invalid payload %j",async body=>{expect((await call(body)).status).toBe(400);expect(m.handleEmbeddingsCore).not.toHaveBeenCalled();});
 it("rejects unknown model",async()=>{m.getModelInfo.mockResolvedValue({});expect((await call()).status).toBe(400);});
 it("reports no credentials",async()=>{m.getProviderCredentials.mockResolvedValue(null);expect((await call()).status).toBe(400);expect(m.handleEmbeddingsCore).not.toHaveBeenCalled();});
 it("reports provider unavailable",async()=>{m.getProviderCredentials.mockResolvedValue({allRateLimited:true,lastErrorCode:503,lastError:"fixture unavailable"});expect((await call()).status).toBe(503);});
 it.each(["hello",["hello","world"],[1,2],[[1,2],[3]]])("passes valid input %j",async input=>{const r=await call({...valid,input});expect(r.status).toBe(200);expect(m.handleEmbeddingsCore).toHaveBeenCalledWith(expect.objectContaining({body:{...valid,input},credentials:credential}));});
 it("falls back only when eligible",async()=>{m.getProviderCredentials.mockResolvedValueOnce(credential).mockResolvedValueOnce({...credential,connectionId:"fixture2"});m.handleEmbeddingsCore.mockResolvedValueOnce({success:false,status:503,error:"fixture",response:Response.json({error:"fixture"},{status:503})});m.markAccountUnavailable.mockResolvedValue({shouldFallback:true});expect((await call()).status).toBe(200);expect(m.handleEmbeddingsCore).toHaveBeenCalledTimes(2);});
});

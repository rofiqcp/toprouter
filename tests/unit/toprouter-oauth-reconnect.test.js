import { describe, expect, it, vi } from "vitest";
import { isolatedPg } from "../helpers/isolatedPg.js";
isolatedPg();
const mocks = vi.hoisted(() => ({ allowed: true, exchange: vi.fn(async () => ({accessToken:"new-access",refreshToken:"new-refresh",expiresIn:3600,email:"same@example.test"})), poll: vi.fn(async () => ({success:true,tokens:{accessToken:"new-access",name:"remote-name",email:"same@example.test"}})) }));
vi.mock("@/lib/models/modelAuth", () => ({ modelAdminAuth: async () => ({allowed:mocks.allowed,status:401}), modelMutationAllowed: req => req.headers.get("sec-fetch-site") !== "cross-site" }));
vi.mock("@/lib/oauth/providers", () => ({ getProvider:vi.fn(),generateAuthData:vi.fn(),exchangeTokens:mocks.exchange,requestDeviceCode:vi.fn(),pollForToken:mocks.poll }));
vi.mock("next/server", () => ({ NextResponse: { json:Response.json } }));
async function fixture(provider="github", authType="oauth", extra={}) {
 const db=await import("@/lib/db/index.js"); await db.initDb();
 const conn=await db.createProviderConnection({provider,authType,name:"existing-name",email:"same@example.test",accessToken:"old-access",providerSpecificData:{proxyPoolId:"existing-proxy"},...extra});
 await db.updateProviderConnection(conn.id,{isActive:false});
 const {POST}=await import("../../src/app/api/oauth/[provider]/[action]/route.js");
 const post=(p,action,body,headers={})=>POST(new Request(`http://localhost/api/oauth/${p}/${action}`,{method:"POST",headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body)}),{params:Promise.resolve({provider:p,action})});
 return {db,conn,post};
}
const exchange={code:"fixture",redirectUri:"http://localhost/callback",codeVerifier:"fixture",state:"fixture"};
describe("OAuth reconnect on isolated PostgreSQL",()=>{
 it("updates a selected device grant without renaming or reactivating the account",async()=>{
  const {db,conn,post}=await fixture();
  const res=await post("github","poll",{deviceCode:"test",reconnectConnectionId:conn.id});expect(res.status).toBe(200);
  expect((await res.json()).connection.id).toBe(conn.id);
  expect(await db.getProviderConnectionById(conn.id)).toMatchObject({name:"existing-name",isActive:false,accessToken:"new-access",providerSpecificData:{proxyPoolId:"existing-proxy"}});
  expect(await db.getProviderConnections({provider:"github"})).toHaveLength(1);
 });
 it("reconnects an authorization-code grant in place",async()=>{
  const {db,conn,post}=await fixture("gemini-cli"); const res=await post("gemini-cli","exchange",{...exchange,reconnectConnectionId:conn.id});expect(res.status).toBe(200);
  expect(await db.getProviderConnectionById(conn.id)).toMatchObject({accessToken:"new-access",refreshToken:"new-refresh",isActive:false});
 });
 it("rejects a mismatched target or cross-site operation before token exchange",async()=>{
  const {db,conn,post}=await fixture();mocks.exchange.mockClear();
  expect((await post("gemini-cli","exchange",{...exchange,reconnectConnectionId:conn.id})).status).toBe(404);
  expect((await post("github","poll",{deviceCode:"test",reconnectConnectionId:conn.id},{"sec-fetch-site":"cross-site"})).status).toBe(403);
  expect(mocks.exchange).not.toHaveBeenCalled();expect((await db.getProviderConnectionById(conn.id)).accessToken).toBe("old-access");
 });
 it("requires an authenticated dashboard session",async()=>{
  const {db,conn,post}=await fixture();mocks.allowed=false;try{expect((await post("github","poll",{deviceCode:"test",reconnectConnectionId:conn.id})).status).toBe(401);}finally{mocks.allowed=true;}
  expect((await db.getProviderConnectionById(conn.id)).accessToken).toBe("old-access");
 });
 it("does not overwrite the selected connection when the provider returns no identity",async()=>{
  const {db,conn,post}=await fixture("gemini-cli");mocks.exchange.mockResolvedValueOnce({accessToken:"unknown"});
  expect((await post("gemini-cli","exchange",{...exchange,reconnectConnectionId:conn.id})).status).toBe(409);
  expect((await db.getProviderConnectionById(conn.id)).accessToken).toBe("old-access");
 });
 it("rejects a different authenticated identity",async()=>{
  const {db,conn,post}=await fixture("gemini-cli");mocks.exchange.mockResolvedValueOnce({accessToken:"wrong",email:"other@example.test"});
  expect((await post("gemini-cli","exchange",{...exchange,reconnectConnectionId:conn.id})).status).toBe(409);
  expect((await db.getProviderConnectionById(conn.id)).accessToken).toBe("old-access");
 });
});

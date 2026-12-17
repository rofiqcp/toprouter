import {describe,it,expect,vi,beforeEach,afterEach} from "vitest";
const m=vi.hoisted(()=>({access:vi.fn(),get:vi.fn(),close:vi.fn(),construct:vi.fn(),execFile:vi.fn()}));
vi.mock("fs/promises",()=>({access:m.access,constants:{R_OK:4}}));
vi.mock("os",()=>({homedir:()=>"/synthetic-home",default:{homedir:()=>"/synthetic-home"}}));
vi.mock("better-sqlite3",()=>({default:class{
 constructor(path,options){m.construct(path,options);}
 prepare(){return {get:m.get};}
 close(){m.close();}
}}));
vi.mock("child_process",()=>({execFile:m.execFile}));
vi.mock("next/server",()=>({NextResponse:{json:(body,init)=>Response.json(body,init)}}));
const platform=process.platform;
beforeEach(()=>{
 vi.resetAllMocks();Object.defineProperty(process,"platform",{value:"darwin",configurable:true});
 m.access.mockResolvedValue(undefined);m.get.mockReturnValue(undefined);
 m.execFile.mockImplementation((_cmd,_args,_opts,cb)=>cb(Error("synthetic missing CLI")));
});
afterEach(()=>Object.defineProperty(process,"platform",{value:platform,configurable:true}));
const {GET}=await import("../../src/app/api/oauth/cursor/auto-import/route.js");
describe("Cursor local-only import handler (synthetic fixtures)",()=>{
 it("reports absent DB without exposing host paths or running a process",async()=>{
  m.access.mockRejectedValue(Error("ENOENT"));
  const r=await GET(),b=await r.json();
  expect(b.found).toBe(false);expect(b.error).toMatch(/database not found/i);
  expect(JSON.stringify(b)).not.toContain("/synthetic-home");
  expect(r.headers.get("cache-control")).toContain("no-store");
  expect(m.construct).not.toHaveBeenCalled();expect(m.execFile).not.toHaveBeenCalled();
 });
 it("uses read-only native DB and closes it on successful extraction of synthetic values",async()=>{
  m.get.mockImplementation(k=>({"cursorAuth/accessToken":{value:"fixture-token"},"storage.serviceMachineId":{value:"fixture-machine"}}[k]));
  const b=await (await GET()).json();expect(b).toMatchObject({found:true,accessToken:"fixture-token",machineId:"fixture-machine"});
  expect(m.construct).toHaveBeenCalledWith(expect.any(String),{readonly:true,fileMustExist:true});expect(m.close).toHaveBeenCalledOnce();
 });
 it("normalizes JSON-encoded fixture strings",async()=>{
  m.get.mockImplementation(k=>({"cursorAuth/accessToken":{value:'"fixture-token"'},"storage.serviceMachineId":{value:'"fixture-machine"'}}[k]));
  expect(await (await GET()).json()).toMatchObject({found:true,accessToken:"fixture-token",machineId:"fixture-machine"});
 });
 it("closes the database even if a query fails, then returns a manual fallback",async()=>{
  m.get.mockImplementation(()=>{throw Error("fixture read failure")});
  const b=await (await GET()).json();expect(b).toMatchObject({found:false,windowsManual:true});
  expect(m.close).toHaveBeenCalledOnce();expect(JSON.stringify(b)).not.toContain("/synthetic-home");
 });
 it("supports read-only CLI fallback after native open failure, without touching real files",async()=>{
  m.construct.mockImplementation(()=>{throw Error("fixture unavailable")});
  m.execFile.mockImplementation((cmd,args,opts,cb)=>{
   expect(cmd).toBe("sqlite3");expect(args[0]).toBe("-readonly");
   cb(null,{stdout:args.at(-1).includes("cursorAuth/accessToken")?"fixture-token":args.at(-1).includes("storage.serviceMachineId")?"fixture-machine":""});
  });
  expect(await (await GET()).json()).toMatchObject({found:true,accessToken:"fixture-token",machineId:"fixture-machine"});
 });
 it("reports incomplete credentials as manual fallback",async()=>{
  m.get.mockImplementation(k=>k==="cursorAuth/accessToken"?{value:"fixture-token"}:undefined);
  expect(await (await GET()).json()).toMatchObject({found:false,windowsManual:true});
 });
 it("Linux probes both known locations instead of assuming macOS logic",async()=>{
  Object.defineProperty(process,"platform",{value:"linux",configurable:true});m.access.mockRejectedValue(Error("ENOENT"));
  const b=await (await GET()).json();expect(b.found).toBe(false);expect(m.access).toHaveBeenCalledTimes(2);expect(m.execFile).not.toHaveBeenCalled();
 });
 it("rejects unsupported platforms before reading any filesystem",async()=>{
  Object.defineProperty(process,"platform",{value:"freebsd",configurable:true});
  const r=await GET();expect(r.status).toBe(400);expect(m.access).not.toHaveBeenCalled();
 });
});

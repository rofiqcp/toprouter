import {describe,it,expect,vi} from "vitest";
import {parseAntigravityModels,getAntigravityNativeStatus,probeAntigravityNative} from "../../open-sse/services/antigravityNativeStatus.js";
const fixture="gemini-4-neon-low\tGemini 4 Neon (Low)\n";
describe("Official CLI diagnostics",()=>{
 it("parses only model IDs and deduplicates rows",()=>expect(parseAntigravityModels(fixture+fixture+"Fetching models...\n--bad\tInvalid")).toEqual([{id:"gemini-4-neon-low",name:"Gemini 4 Neon (Low)"}]));
 it("reports catalog availability without claiming gateway access",async()=>{
  const execImpl=vi.fn().mockResolvedValueOnce({stdout:"1.5.22"}).mockResolvedValueOnce({stdout:fixture});
  expect(await getAntigravityNativeStatus({execImpl})).toMatchObject({connected:true,scope:"active-local-session",gatewaySupported:false});
 });
 it("never runs a prompt for unknown model IDs",async()=>{
  const execImpl=vi.fn().mockResolvedValueOnce({stdout:"1.5.22"}).mockResolvedValueOnce({stdout:fixture});
  expect((await probeAntigravityNative("--bad",{execImpl})).classification).toBe("MODEL_NOT_LISTED");
  expect(execImpl).toHaveBeenCalledTimes(2);
 });
 it("uses a fixed harmless prompt in sandboxed plan mode",async()=>{
  const execImpl=vi.fn().mockResolvedValueOnce({stdout:"1.5.22"}).mockResolvedValueOnce({stdout:fixture}).mockResolvedValueOnce({stdout:"TOPROUTER_NATIVE_OK\n"});
  expect((await probeAntigravityNative("gemini-4-neon-low",{execImpl})).ok).toBe(true);
  expect(execImpl.mock.calls[2][1]).toContain("--sandbox");
  expect(execImpl.mock.calls[2][1]).toContain("plan");
 });
 it("does not treat arbitrary response as pass",async()=>{
  const execImpl=vi.fn().mockResolvedValueOnce({stdout:"1.5.22"}).mockResolvedValueOnce({stdout:fixture}).mockResolvedValueOnce({stdout:"unauthorized"});
  expect((await probeAntigravityNative("gemini-4-neon-low",{execImpl})).ok).toBe(false);
 });
});

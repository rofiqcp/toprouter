import { describe,it,expect } from "vitest";
import { isolatedPg } from "../helpers/isolatedPg.js";
import { injectCustomPrompt } from "../../open-sse/rtk/customPrompt.js";
import { FORMATS } from "../../open-sse/translator/formats.js";
isolatedPg();
describe("TopRouter preset persistence",()=>{
 it("migrates legacy prompt, preserves examples during legacy writes and keeps unrelated settings",async()=>{
  const db=await import("@/lib/db/repos/settingsRepo.js");
  await db.updateSettings({customPrompt:"legacy",customPromptEnabled:true,rtkEnabled:false});
  expect((await db.getSettings()).customPromptConfig).toEqual({active:"Default",presets:[{name:"Default",system:"legacy",pairs:[]}]});
  await db.updateSettings({customPromptConfig:{active:"Code",presets:[{name:"Code",system:"Use TypeScript",pairs:[{user:"hi",assistant:"hello"}]}]}});
  await db.updateSettings({customPrompt:"Use JavaScript"});
  const settings=await db.getSettings();
  expect(settings.customPromptConfig.presets[0]).toEqual({name:"Code",system:"Use JavaScript",pairs:[{user:"hi",assistant:"hello"}]});
  expect(settings.rtkEnabled).toBe(false);
 });
 it("adds examples once and leaves tool continuations alone",()=>{
  const body={messages:[{role:"user",content:"actual"}]};const pairs=[{user:"example",assistant:"answer"}];
  injectCustomPrompt(body,FORMATS.OPENAI,"Be concise",pairs);injectCustomPrompt(body,FORMATS.OPENAI,"Be concise",pairs);
  expect(body.messages.map(m=>m.content)).toEqual(["Be concise","example","answer","actual"]);
  const continuation={previous_response_id:"fixture",input:[{type:"function_call_output",call_id:"c",output:"ok"}]};
  injectCustomPrompt(continuation,FORMATS.OPENAI_RESPONSES,"",pairs);expect(continuation.input).toHaveLength(1);
 });
});

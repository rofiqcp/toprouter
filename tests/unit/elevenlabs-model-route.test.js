import {describe,it,expect,vi,beforeEach} from "vitest";
const state=vi.hoisted(()=>({connections:vi.fn(),models:vi.fn()}));
vi.mock("@/lib/localDb",()=>({getProviderConnections:state.connections}));
vi.mock("open-sse/handlers/ttsCore.js",()=>({fetchElevenLabsModels:state.models}));
import {GET} from "@/app/api/media-providers/tts/elevenlabs/models/route.js";
beforeEach(()=>{state.connections.mockReset();state.models.mockReset()});
describe("ElevenLabs model discovery",()=>{
 it("returns static catalogue without configured connection",async()=>{
  state.connections.mockResolvedValue([]);
  const data=await (await GET()).json();
  expect(data.source).toBe("static");expect(data.models.length).toBeGreaterThan(0);expect(state.models).not.toHaveBeenCalled();
 });
 it("returns live models",async()=>{
  state.connections.mockResolvedValue([{apiKey:"fixture"}]);
  const models=[{id:"new-model",name:"Model",type:"tts"}];
  state.models.mockResolvedValue(models);
  expect(await (await GET()).json()).toEqual({source:"live",models});
 });
 it("falls back when discovery unavailable",async()=>{
  state.connections.mockResolvedValue([{apiKey:"fixture"}]);state.models.mockRejectedValue(new Error("unavailable"));
  expect((await (await GET()).json()).source).toBe("static");
 });
});

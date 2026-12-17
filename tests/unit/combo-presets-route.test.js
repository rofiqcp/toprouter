import {describe,it,expect,vi,beforeEach} from "vitest";
const fx=vi.hoisted(()=>({get:vi.fn(),create:vi.fn()}));
vi.mock("@/lib/db/repos/combosRepo.js",()=>({getCombos:fx.get,createMissingCombos:fx.create}));
import {GET,POST} from "@/app/api/combos/presets/route.js";
const req=(body)=>new Request("http://localhost/api/combos/presets",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
beforeEach(()=>{fx.get.mockReset();fx.create.mockReset();fx.get.mockResolvedValue([{name:"opus"}]);fx.create.mockResolvedValue({created:[],skipped:["opus"]})});
describe("preset route",()=>{
 it("validates source",async()=>{expect((await POST(req({source:"bad",names:[]}))).status).toBe(400)});
 it("previews existing names",async()=>{const r=await GET(new Request("http://localhost/api/combos/presets?source=claude"));expect((await r.json()).items.find(i=>i.name==="opus").exists).toBe(true)});
 it("rejects arbitrary model names",async()=>{expect((await POST(req({source:"claude",names:["not-a-preset"]}))).status).toBe(409);expect(fx.create).not.toHaveBeenCalled()});
 it("accepts selected preset names only",async()=>{expect((await POST(req({source:"claude",names:["opus"]}))).status).toBe(200);expect(fx.create.mock.calls[0][0].map(i=>i.name)).toEqual(["opus"])});
});

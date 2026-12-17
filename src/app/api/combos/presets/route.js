import { NextResponse } from "next/server";
import { getCombos, createMissingCombos } from "@/lib/db/repos/combosRepo.js";
import { buildPresetItems, PRESET_SOURCES } from "@/lib/comboPresets.js";
export const dynamic = "force-dynamic";
async function preview(source) {
  const combos = await getCombos();
  return buildPresetItems(source,{existingNames:combos.map(c=>c.name)});
}
const invalid = () => NextResponse.json({error:"source must be cursor or claude"},{status:400});
export async function GET(request) {
  const source = new URL(request.url).searchParams.get("source");
  if (!PRESET_SOURCES.has(source)) return invalid();
  try {
    const items = await preview(source);
    return NextResponse.json({source,items,toCreate:items.filter(i=>!i.exists).length,toSkip:items.filter(i=>i.exists).length});
  } catch { return NextResponse.json({error:"Failed to preview presets"},{status:500}); }
}
export async function POST(request) {
  const body=await request.json().catch(()=>null);
  if (!PRESET_SOURCES.has(body?.source)) return invalid();
  if (!Array.isArray(body.names) || body.names.length>500 || body.names.some(n=>typeof n!=="string"))
    return NextResponse.json({error:"Select preset names from the preview"},{status:400});
  try {
    const items=await preview(body.source);
    const selected=new Set(body.names);
    const eligible=items.filter(i=>selected.has(i.name));
    if (eligible.length!==selected.size) return NextResponse.json({error:"Preset catalog changed; refresh preview"},{status:409});
    const {created,skipped}=await createMissingCombos(eligible);
    return NextResponse.json({source:body.source,created,skipped,createdCount:created.length,skippedCount:skipped.length});
  } catch { return NextResponse.json({error:"Failed to create presets"},{status:500}); }
}

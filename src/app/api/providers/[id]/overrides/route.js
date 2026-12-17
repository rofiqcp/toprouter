import { NextResponse } from "next/server";
import { getSettings, updateProviderHeaders } from "@/lib/db/repos/settingsRepo.js";
import { resolveProviderAlias } from "open-sse/services/model.js";
import { supportsProviderHeaderOverrides, normalizeProviderHeaders } from "open-sse/utils/providerHeaderOverrides.js";
import { hasSpecializedExecutor } from "open-sse/executors/index.js";
export const dynamic = "force-dynamic";
const supported = id => supportsProviderHeaderOverrides(id) && !hasSpecializedExecutor(id);
export async function GET(_request,{params}) {
  const id=resolveProviderAlias((await params).id);
  if(!supported(id)) return NextResponse.json({supported:false,headers:{},builtinHeaders:{}});
  const settings=await getSettings();
  return NextResponse.json({supported:true,headers:settings.providerOverrides?.[id]?.headers||{},builtinHeaders:{}});
}
export async function PUT(request,{params}) {
  const id=resolveProviderAlias((await params).id);
  if(!supported(id)) return NextResponse.json({error:"Custom headers are not supported for this provider"}, {status:400});
  let headers;
  try{headers=normalizeProviderHeaders((await request.json()).headers);}catch(e){return NextResponse.json({error:e.message},{status:400});}
  await updateProviderHeaders(id,headers);
  return NextResponse.json({headers});
}

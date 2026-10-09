import {modelAdminAuth,modelMutationAllowed,privateHeaders} from "@/lib/models/modelAuth";
import { NextResponse } from "next/server";
import { pingModelByKind } from "./ping";

// POST /api/models/test - Ping a single model via internal completions or embeddings
export async function POST(request) {
 if(!modelMutationAllowed(request))return NextResponse.json({error:"Cross-site model test blocked"},{status:403,headers:privateHeaders});
 const access=await modelAdminAuth();
 if(!access.allowed)return NextResponse.json({error:"Dashboard login required"},{status:access.status,headers:privateHeaders});
  try {
    const { model, kind, maxOutputTokens } = await request.json();
    if (!model) return NextResponse.json({ error: "Model required" }, { status: 400 });
    const result = await pingModelByKind(model, kind || "llm", undefined,maxOutputTokens);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  }
}

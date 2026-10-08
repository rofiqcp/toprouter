import {NextResponse} from "next/server";
import {modelAdminAuth,modelMutationAllowed,privateHeaders} from "@/lib/models/modelAuth";
import {benchmarkPreflight} from "@/lib/models/benchmarkPreflight";
export const dynamic="force-dynamic";
export async function POST(request){
 if(!modelMutationAllowed(request))return NextResponse.json({error:"Cross-site benchmark estimate blocked"},{status:403,headers:privateHeaders});
 const a=await modelAdminAuth();
 if(!a.allowed)return NextResponse.json({error:"Unauthorized"},{status:a.status,headers:privateHeaders});
 try{return NextResponse.json(await benchmarkPreflight(await request.json()),{headers:privateHeaders});}
 catch(error){return NextResponse.json({error:String(error.message||"Invalid options").slice(0,180)},
  {status:400,headers:privateHeaders});}
}

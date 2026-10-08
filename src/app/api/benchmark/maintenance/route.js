import {NextResponse} from "next/server";
import {modelAdminAuth,modelMutationAllowed,privateHeaders} from "@/lib/models/modelAuth";
import {readMaintenance,configureMaintenance} from "@/lib/models/modelMaintenance";
export const dynamic="force-dynamic";
export async function GET(){
 const a=await modelAdminAuth();
 if(!a.allowed)return NextResponse.json({error:"Unauthorized"},{status:a.status,headers:privateHeaders});
 return NextResponse.json(await readMaintenance(),{headers:privateHeaders});
}
export async function POST(request){
 if(!modelMutationAllowed(request))return NextResponse.json({error:"Cross-site change blocked"},{status:403,headers:privateHeaders});
 const a=await modelAdminAuth();
 if(!a.allowed)return NextResponse.json({error:"Unauthorized"},{status:a.status,headers:privateHeaders});
 try{return NextResponse.json(await configureMaintenance(await request.json()),{headers:privateHeaders});}
 catch(e){return NextResponse.json({error:String(e.message||"Invalid schedule")},{status:400,headers:privateHeaders});}
}

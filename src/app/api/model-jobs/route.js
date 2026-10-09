import {NextResponse} from "next/server";
import {modelAdminAuth,privateHeaders,modelMutationAllowed} from "@/lib/models/modelAuth";
import {createJob,listJobs} from "@/lib/models/modelJobs";
export const dynamic="force-dynamic";
export async function GET(){
 const a=await modelAdminAuth();if(!a.allowed)return NextResponse.json({error:"Unauthorized"},{status:a.status,headers:privateHeaders});
 try{return NextResponse.json({jobs:await listJobs()},{headers:privateHeaders});}
 catch{return NextResponse.json({error:"Unable to list jobs"},{status:500,headers:privateHeaders});}
}
export async function POST(request){
 if(!modelMutationAllowed(request))return NextResponse.json({error:"Cross-site mutation blocked"},{status:403,headers:privateHeaders});
 const a=await modelAdminAuth();if(!a.allowed)return NextResponse.json({error:"Unauthorized"},{status:a.status,headers:privateHeaders});
 try{const body=await request.json(),result=await createJob(body.type,body.options||{});
 return NextResponse.json(result,{status:result.existing?200:202,headers:privateHeaders});}
 catch(e){const conflict=/active|conflict/i.test(String(e.message));return NextResponse.json({error:String(e.message).slice(0,200)},{status:conflict?409:400,headers:privateHeaders});}
}

import {NextResponse} from "next/server";
import {modelAdminAuth,privateHeaders,modelMutationAllowed} from "@/lib/models/modelAuth";
import {getJob,jobAction} from "@/lib/models/modelJobs";
export const dynamic="force-dynamic";
export async function GET(_request,{params}){
 const a=await modelAdminAuth();if(!a.allowed)return NextResponse.json({error:"Unauthorized"},{status:a.status,headers:privateHeaders});
 const {id}=await params;
 return NextResponse.json({job:await getJob(id,true)},{headers:privateHeaders});
}
export async function POST(request,{params}){
 if(!modelMutationAllowed(request))return NextResponse.json({error:"Cross-site mutation blocked"},{status:403,headers:privateHeaders});
 const a=await modelAdminAuth();if(!a.allowed)return NextResponse.json({error:"Unauthorized"},{status:a.status,headers:privateHeaders});
 try{const {id}=await params,body=await request.json();
 return NextResponse.json({job:await jobAction(id,body.action)},{headers:privateHeaders});}
 catch(e){return NextResponse.json({error:String(e.message).slice(0,130)},{status:e.status||400,headers:privateHeaders});}
}

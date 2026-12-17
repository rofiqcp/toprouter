import {NextResponse} from "next/server";
import {modelAdminAuth,modelMutationAllowed,privateHeaders} from "@/lib/models/modelAuth";
import {academicResults,prepareAcademic} from "@/lib/models/academicRepo";
export const dynamic="force-dynamic";
export async function GET(request){
 const a=await modelAdminAuth();if(!a.allowed)return NextResponse.json({error:"Unauthorized"},{status:a.status,headers:privateHeaders});
 try{const q=new URL(request.url).searchParams;return NextResponse.json(await academicResults({q:q.get("q")||"",jobId:q.get("jobId")||""}),{headers:privateHeaders})}
 catch{return NextResponse.json({error:"Academic benchmark results unavailable"},{status:500,headers:privateHeaders})}
}
export async function POST(request){
 const a=await modelAdminAuth();if(!a.allowed)return NextResponse.json({error:"Unauthorized"},{status:a.status,headers:privateHeaders});
 if(!modelMutationAllowed(request))return NextResponse.json({error:"Cross-site mutation blocked"},{status:403,headers:privateHeaders});
 try{return NextResponse.json(await prepareAcademic({...await request.json(),allowPaid:true}),{headers:privateHeaders})}
 catch(e){return NextResponse.json({error:String(e.message).slice(0,250)},{status:400,headers:privateHeaders})}
}

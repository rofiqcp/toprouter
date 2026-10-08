import {NextResponse} from "next/server";
import {modelAdminAuth,modelMutationAllowed,privateHeaders} from "@/lib/models/modelAuth";
import {getInternalHeaders} from "@/app/api/models/test/ping";
import {getPricingForModel} from "@/lib/db/repos/pricingRepo";
import {probeBenchmark} from "@/lib/models/benchmarkProbe";
import {BENCH_PROFILES} from "@/lib/models/benchmarkMetrics";
export const dynamic="force-dynamic";
export async function POST(request){
 if(!modelMutationAllowed(request))return NextResponse.json({error:"Cross-site benchmark blocked"},{status:403,headers:privateHeaders});
 const a=await modelAdminAuth();if(!a.allowed)return NextResponse.json({error:"Unauthorized"},{status:a.status,headers:privateHeaders});
 try{
  const body=await request.json(),model=String(body.model||"");
  if(model.length>300||!model.includes("/"))return NextResponse.json({error:"Invalid model"},{status:400,headers:privateHeaders});
  const profile=String(body.profile||"streaming");
  if(!BENCH_PROFILES[profile])return NextResponse.json({error:"Invalid profile"},{status:400,headers:privateHeaders});
  const maxOutputTokens=Math.min(256,Math.max(16,Number(body.maxOutputTokens)||128));
  const [provider,...rest]=model.split("/");
  const price=await getPricingForModel(provider,rest.join("/")).catch(()=>null);
  const result=await probeBenchmark({model,profile,maxOutputTokens,
   headers:await getInternalHeaders(),baseUrl:"http://127.0.0.1:20128",price});
  return NextResponse.json(result,{headers:privateHeaders});
 }catch{return NextResponse.json({error:"Benchmark probe unavailable"},{status:500,headers:privateHeaders});}
}

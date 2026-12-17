import {NextResponse} from "next/server";
import {modelAdminAuth,modelMutationAllowed,privateHeaders} from "@/lib/models/modelAuth";
import {getInternalHeaders} from "@/app/api/models/test/ping";
import {getPricingForModel} from "@/lib/db/repos/pricingRepo";
import {probeBenchmark} from "@/lib/models/benchmarkProbe";
import {SUITE_TASKS} from "@/lib/models/benchmarkSuite";
import {BENCH_PROFILES} from "@/lib/models/benchmarkMetrics";
export const dynamic="force-dynamic";
export async function POST(request){
 if(!modelMutationAllowed(request))return NextResponse.json({error:"Cross-site benchmark blocked"},{status:403,headers:privateHeaders});
 const a=await modelAdminAuth();if(!a.allowed)return NextResponse.json({error:"Unauthorized"},{status:a.status,headers:privateHeaders});
 // This endpoint performs real paid inference with an internal gateway key.
 // Only a short-lived signed PM2 worker session can invoke it.
 if(a.session?.modelWorker!==true)return NextResponse.json({error:"Only the authorized benchmark worker may send benchmark probes"},{status:403,headers:privateHeaders});
 try{
  const body=await request.json(),model=String(body.model||"");
  if(model.length>300||!model.includes("/"))return NextResponse.json({error:"Invalid model"},{status:400,headers:privateHeaders});
  const profile=String(body.profile||"streaming");
  const protocol=String(body.protocol||"chat");
  if(!["chat","responses","anthropic","gemini"].includes(protocol))return NextResponse.json({error:"Unsupported live benchmark protocol"},{status:400,headers:privateHeaders});
  if(["anthropic","gemini"].includes(protocol)&&profile==="streaming")
   return NextResponse.json({error:"Native stream benchmarking unavailable; use latency/stability/quality"},{status:400,headers:privateHeaders});
  if(profile==="tool"&&protocol!=="chat")
   return NextResponse.json({error:"Tool benchmark requires chat protocol"},{status:400,headers:privateHeaders});
  if(!BENCH_PROFILES[profile])return NextResponse.json({error:"Invalid profile"},{status:400,headers:privateHeaders});
  const maxOutputTokens=Math.min(256,Math.max(16,Number(body.maxOutputTokens)||128));
  const [provider,...rest]=model.split("/");
  const price=await getPricingForModel(provider,rest.join("/")).catch(()=>null);
  const caseId=["quality","suite"].includes(profile)?Number(body.caseId):0;
  if(!Number.isInteger(caseId)||caseId<0||caseId>=(profile==="suite"?SUITE_TASKS.length:5))return NextResponse.json({error:"Invalid objective test case"},{status:400,headers:privateHeaders});
  const result=await probeBenchmark({model,profile,maxOutputTokens,caseId,protocol,
   headers:await getInternalHeaders(),baseUrl:"http://127.0.0.1:20128",price});
  return NextResponse.json(result,{headers:privateHeaders});
 }catch{return NextResponse.json({error:"Benchmark probe unavailable"},{status:500,headers:privateHeaders});}
}

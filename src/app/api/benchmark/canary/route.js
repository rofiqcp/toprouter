import {NextResponse} from "next/server";
import {modelAdminAuth,privateHeaders} from "@/lib/models/modelAuth";
import {readBenchmarkCanaryGuard} from "@/lib/models/benchmarkRouting";
export const dynamic="force-dynamic";
export async function GET(){
 const a=await modelAdminAuth();
 if(!a.allowed)return NextResponse.json({error:"Unauthorized"},{status:a.status,headers:privateHeaders});
 try{
  const guard=await readBenchmarkCanaryGuard();
  return NextResponse.json({guard,smartRouting:process.env.TOPROUTER_SMART_ROUTING_MODE==="active"?"active":"shadow",
   benchmarkRouting:process.env.TOPROUTER_BENCHMARK_ROUTING_MODE==="canary"?"canary":"shadow",
   configuredPercent:Number(process.env.TOPROUTER_BENCHMARK_CANARY_PERCENT||0),
   warning:"Benchmark canary is never enabled from this dashboard. Manual production rollout and rollback verification required."},{headers:privateHeaders});
 }catch{return NextResponse.json({error:"Canary guard status unavailable"},{status:503,headers:privateHeaders})}
}

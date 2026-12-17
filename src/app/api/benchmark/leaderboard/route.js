import {NextResponse} from "next/server";
import {modelAdminAuth,privateHeaders} from "@/lib/models/modelAuth";
import {leaderboard} from "@/lib/models/benchmarkRepo";
export const dynamic="force-dynamic";
const esc=x=>{let s=String(x??"");if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"'};
export async function GET(request){
 const a=await modelAdminAuth();if(!a.allowed)return NextResponse.json({error:"Unauthorized"},{status:a.status,headers:privateHeaders});
 try{
  const u=new URL(request.url),q=u.searchParams;
  const body=await leaderboard({profile:q.get("profile")||"streaming",sort:q.get("sort")||"balanced",
   onlyRanked:q.get("ranked")==="true",limit:q.get("limit")||100,offset:q.get("offset")||0,q:q.get("q")||"",
   concurrency:q.get("concurrency")||1,maxOutputTokens:q.get("maxOutputTokens")||128,protocol:q.get("protocol")||"chat"});
  if(q.get("format")==="csv"){
   const cols=["modelId","profile","score","scoreStatus","attempts","successes","successRate","qualityAccuracy","qualityCaseCount","ttftP50Ms","outputTps","latencyP95Ms","estimatedCostUsd","confidence","version","updatedAt"];
   const lines=[cols.join(","),...body.rows.map(row=>cols.map(c=>esc(row[c])).join(","))];
   return new Response(lines.join("\n")+"\n",{headers:{...privateHeaders,"Content-Type":"text/csv; charset=utf-8",
    "Content-Disposition":'attachment; filename="toprouter-benchmark.csv"',"X-Content-Type-Options":"nosniff"}});
  }
  return NextResponse.json(body,{headers:privateHeaders});
 }catch{return NextResponse.json({error:"Benchmark leaderboard unavailable"},{status:500,headers:privateHeaders});}
}

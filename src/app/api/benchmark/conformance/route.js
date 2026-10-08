import {NextResponse} from "next/server";
import {modelAdminAuth,privateHeaders} from "@/lib/models/modelAuth";
import {runContractFixtures} from "@/lib/models/benchmarkConformance";
export const dynamic="force-dynamic";
export async function GET(){
 const a=await modelAdminAuth();
 if(!a.allowed)return NextResponse.json({error:"Unauthorized"},{status:a.status,headers:privateHeaders});
 return NextResponse.json(runContractFixtures(),{headers:privateHeaders});
}

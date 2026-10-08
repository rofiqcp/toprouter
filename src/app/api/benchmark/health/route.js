import {NextResponse} from "next/server";
import {modelAdminAuth,privateHeaders} from "@/lib/models/modelAuth";
import {providerHealthSnapshot} from "@/lib/models/benchmarkProviderHealth";
export const dynamic="force-dynamic";
export async function GET(){
 const auth=await modelAdminAuth();
 if(!auth.allowed)return NextResponse.json({error:"Unauthorized"},{status:auth.status,headers:privateHeaders});
 try{return NextResponse.json(await providerHealthSnapshot(),{headers:privateHeaders});}
 catch{return NextResponse.json({error:"Health summary unavailable"},{status:503,headers:privateHeaders})}
}

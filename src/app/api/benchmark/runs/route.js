import {NextResponse} from "next/server";
import {modelAdminAuth,privateHeaders} from "@/lib/models/modelAuth";
import {benchmarkRunDetails} from "@/lib/models/benchmarkRepo";
export const dynamic="force-dynamic";
export async function GET(request){
 const a=await modelAdminAuth();if(!a.allowed)return NextResponse.json({error:"Unauthorized"},{status:a.status,headers:privateHeaders});
 const id=new URL(request.url).searchParams.get("id")||"";
 if(!id||id.length>500)return NextResponse.json({error:"Run ID required"},{status:400,headers:privateHeaders});
 try{return NextResponse.json({result:await benchmarkRunDetails(id)},{headers:privateHeaders});}
 catch{return NextResponse.json({error:"Unable to fetch benchmark run"},{status:500,headers:privateHeaders});}
}

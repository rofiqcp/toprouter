import {NextResponse} from "next/server";
import {modelAdminAuth,privateHeaders} from "@/lib/models/modelAuth";
import {benchmarkPicker} from "@/lib/models/benchmarkPicker";
import {modelCatalog} from "@/lib/models/modelControl";
export const dynamic="force-dynamic";
export async function GET(request){
 const access=await modelAdminAuth();if(!access.allowed)return NextResponse.json({error:"Unauthorized"},{status:access.status,headers:privateHeaders});
 try{const u=new URL(request.url);
  if(u.searchParams.get("view")==="benchmark-picker")return NextResponse.json(await benchmarkPicker({provider:u.searchParams.get("provider")||"",q:u.searchParams.get("q")||"",limit:u.searchParams.get("limit"),offset:u.searchParams.get("offset")}),{headers:privateHeaders});
  return NextResponse.json(await modelCatalog({q:u.searchParams.get("q")||"",provider:u.searchParams.get("provider")||"",
   eligibleOnly:u.searchParams.get("eligible")==="true",sort:u.searchParams.get("sort")||"provider",limit:u.searchParams.get("limit"),offset:u.searchParams.get("offset")}),{headers:privateHeaders});
 }catch{return NextResponse.json({error:"Model catalog unavailable"},{status:500,headers:privateHeaders});}
}

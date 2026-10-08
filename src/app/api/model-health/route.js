import {NextResponse} from "next/server";
import {modelAdminAuth,privateHeaders,modelMutationAllowed} from "@/lib/models/modelAuth";
import {allHealth,resetHealth,cooldownPolicy} from "@/lib/models/modelControl";
import {getSettings,updateSettings} from "@/lib/localDb";
export const dynamic="force-dynamic";
export async function GET(){
 const a=await modelAdminAuth();if(!a.allowed)return NextResponse.json({error:"Unauthorized"},{status:a.status,headers:privateHeaders});
 try{const settings=await getSettings();
 return NextResponse.json({policy:cooldownPolicy(settings.comboModelCooldownPolicy),health:await allHealth()},{headers:privateHeaders});}
 catch{return NextResponse.json({error:"Health unavailable"},{status:500,headers:privateHeaders});}
}
export async function POST(request){
 if(!modelMutationAllowed(request))return NextResponse.json({error:"Cross-site mutation blocked"},{status:403,headers:privateHeaders});
 const a=await modelAdminAuth();if(!a.allowed)return NextResponse.json({error:"Unauthorized"},{status:a.status,headers:privateHeaders});
 try{const body=await request.json();
 if(body.action==="settings"){const policy=cooldownPolicy(body.policy);
 await updateSettings({comboModelCooldownPolicy:policy});
 return NextResponse.json({policy},{headers:privateHeaders});}
 if(body.action==="reset" && typeof body.model==="string" && body.model.length<450){
 await resetHealth(body.model);return NextResponse.json({success:true},{headers:privateHeaders});}
 return NextResponse.json({error:"Unsupported action"},{status:400,headers:privateHeaders});
 }catch{return NextResponse.json({error:"Operation failed"},{status:500,headers:privateHeaders});}
}

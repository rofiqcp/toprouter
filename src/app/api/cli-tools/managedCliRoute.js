import {NextResponse} from "next/server";
import {validateStaticApiKey} from "@/lib/db/repos/apiKeysRepo.js";
import {getManagedCliStatus,updateManagedCli,normalizeCliEndpoint,normalizeCliModel} from "./managedCliConfig.js";
const response=(data,status=200)=>NextResponse.json(data,{status});
const error=e=>response({error:{message:e.status?e.message:"CLI configuration failed"}},e.status||500);
export function managedCliRoutes(id){
 return {
  GET:async()=>{try{return response(await getManagedCliStatus(id))}catch(e){return error(e)}},
  POST:async request=>{
    try{
      const data=await request.json().catch(()=>null);
      if(!data||typeof data.apiKey!=="string"||data.apiKey.length>8192)return response({error:{message:"Enter the original gateway API key"}},400);
      normalizeCliEndpoint(data.baseUrl);normalizeCliModel(data.model);
      if(!await validateStaticApiKey(data.apiKey))return response({error:{message:"Invalid, inactive or expired gateway key"}},401);
      return response(await updateManagedCli(id,data));
    }catch(e){return error(e)}
  },
  DELETE:async()=>{try{return response(await updateManagedCli(id,null))}catch(e){return error(e)}}
 };
}

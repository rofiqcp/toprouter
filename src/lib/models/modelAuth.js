import { cookies } from "next/headers";
import {getDashboardAuthSession} from "@/lib/auth/dashboardSession";
import {getSettings} from "@/lib/localDb";
export const privateHeaders={"Cache-Control":"private, no-store, max-age=0"};
export async function modelAdminAuth(){
 const settings=await getSettings();
 if(settings.requireLogin===false)return {allowed:false,status:403};
 const jar=await cookies(),session=await getDashboardAuthSession(jar.get("auth_token")?.value);
 if(!session?.authenticated)return {allowed:false,status:401};
 return {allowed:true,session};
}


export { modelMutationAllowed } from "./requestPolicy.js";

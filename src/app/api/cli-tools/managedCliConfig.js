import fs from "node:fs/promises";
import {constants} from "node:fs";
import os from "node:os";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {parseTOML,parseYAML,stringifyTOML,stringifyYAML} from "confbox";

export const MANAGED_CLI_IDS = Object.freeze(["pi","omp","crush","forge","smelt","codewhale"]);
const OWNER="toprouter";
const MARKER="# TopRouter managed OpenAI configuration";
const layouts={
 pi:[".pi/agent/models.json","json"],omp:[".omp/agent/models.yml","yaml"],
 crush:[".config/crush/crush.json","json"],forge:[".forge/config.toml","toml"],
 smelt:[".smelt/config.json","json"],codewhale:[".codewhale/config.toml","toml"],
};
const locks=new Map();
const object=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const configuredOrigins=()=>new Set(["https://ai.otomasi.app","http://localhost:20128","http://127.0.0.1:20128",process.env.NEXT_PUBLIC_BASE_URL,process.env.BASE_URL].filter(Boolean).flatMap(s=>{try{return [new URL(s).origin]}catch{return []}}));
export function normalizeCliEndpoint(value) {
 let u;try{u=new URL(value)}catch{throw fail("Invalid gateway URL")}
 if(!configuredOrigins().has(u.origin)||!["http:","https:"].includes(u.protocol)||u.username||u.password||u.search||u.hash||!["","/","/v1","/v1/"].includes(u.pathname))
   throw fail("Choose a configured TopRouter gateway URL");
 return u.origin+"/v1";
}
export function normalizeCliModel(value) {
 if(typeof value!=="string"||!value.trim()||value.length>512||/[\x00-\x1f\x7f]/.test(value))throw fail("Invalid model identifier");
 return value.trim();
}
async function exists(p){try{await fs.access(p);return true}catch{return false}}
export async function getCliLayout(id,{home=os.homedir(),xdg=process.env.XDG_CONFIG_HOME}={}){
 if(!MANAGED_CLI_IDS.includes(id))throw fail("Unknown CLI tool");
 let [relative,format]=layouts[id];
 let file=id==="crush"&&xdg?path.join(xdg,"crush","crush.json"):path.join(home,relative);
 if(id==="pi"&&!await exists(file)&&await exists(path.join(home,".pi/models.json")))file=path.join(home,".pi/models.json");
 return {file,format};
}
async function executablePresent(id,searchPath=process.env.PATH||""){
 for(const dir of searchPath.split(path.delimiter).filter(Boolean)){
   for(const name of process.platform==="win32"?[id+".exe",id+".cmd",id+".bat",id]:[id]){
     try{await fs.access(path.join(dir,name),constants.X_OK);if((await fs.stat(path.join(dir,name))).isFile())return true}catch{}
   }
 }
 return false;
}
function parse(raw,format){
 if(!raw.trim())return {};
 let value;
 try{value=format==="toml"?parseTOML(raw):format==="yaml"?parseYAML(raw):JSON.parse(raw)}
 catch{throw fail("Existing config is invalid; no changes made",409)}
 if(value==null)return {};
 if(!object(value))throw fail("Existing config must contain an object",409);
 return value;
}
function serialize(value,format){
 return (format==="toml"?stringifyTOML(value):format==="yaml"?stringifyYAML(value):JSON.stringify(value,null,2)).trimEnd()+"\n";
}
function equalData(a,b){
 if(a===b)return true;
 if(Array.isArray(a)||Array.isArray(b))return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>equalData(v,b[i]));
 if(!object(a)||!object(b))return false;
 return Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>Object.hasOwn(b,k)&&equalData(a[k],b[k]));
}
function owned(id,data,raw){
 if(["forge","codewhale"].includes(id))return raw.includes(MARKER)&&object(data.openai);
 if(id==="smelt")return data._managedBy===OWNER;
 return object(data.providers)&&Object.hasOwn(data.providers,OWNER);
}
function endpointOf(id,data){
 if(["forge","codewhale"].includes(id))return data.openai?.base_url;
 if(id==="smelt")return data.baseUrl;
 return data.providers?.[OWNER]?.baseUrl||data.providers?.[OWNER]?.base_url;
}
function assertManaged(id,data,raw){
 if(!owned(id,data,raw))return false;
 try{normalizeCliEndpoint(endpointOf(id,data));return true}catch{throw fail("Existing TopRouter-named entry points to a different gateway; no changes made",409)}
}
export function buildCliConfig(id,raw,format,options){
 const data=parse(raw,format);
 const managed=assertManaged(id,data,raw);
 if(!options){
   if(!managed)return {changed:false,content:raw};
   if(["forge","codewhale"].includes(id)){
     delete data.openai;
   }else if(id==="smelt"){
     for(const k of ["baseUrl","apiKey","model","_managedBy"])delete data[k];
   }else{
     delete data.providers[OWNER];
   }
 }else{
   const baseUrl=normalizeCliEndpoint(options.baseUrl),model=normalizeCliModel(options.model),apiKey=options.apiKey;
   if(typeof apiKey!=="string"||!apiKey||apiKey.length>8192||/[\x00-\x1f\x7f]/.test(apiKey))throw fail("Enter a valid gateway API key");
   if(["forge","codewhale"].includes(id)){
     if(Object.hasOwn(data,"openai")&&!managed)throw fail("An unmanaged OpenAI configuration already exists; merge manually",409);
     data.openai={...(data.openai||{}),base_url:baseUrl,api_key:apiKey,model};
   }else if(id==="smelt"){
     if(!managed&&["baseUrl","apiKey","model","_managedBy"].some(k=>Object.hasOwn(data,k)))throw fail("An unmanaged Smelt connection already exists; merge manually",409);
     Object.assign(data,{baseUrl,apiKey,model,_managedBy:OWNER});
   }else{
     if(data.providers!==undefined&&!object(data.providers))throw fail("Existing providers section is invalid",409);
     data.providers ||= {};
     const old=data.providers[OWNER]||{};
     if(id==="pi"){
       const prev=Array.isArray(old.models)?old.models.find(m=>m?.id===model):null;
       const cap=(v,d,max)=>Number.isSafeInteger(v)&&v>0&&v<=max?v:d;
       const entry={...(prev||{}),id:model,name:prev?.name||model,contextWindow:cap(options.contextWindow,prev?.contextWindow||200000,2000000),maxTokens:cap(options.maxTokens,prev?.maxTokens||64000,200000)};
       if(typeof options.reasoning==="boolean")entry.reasoning=options.reasoning;
       if(Array.isArray(options.input)){const types=[...new Set(options.input)].filter(x=>x==="text"||x==="image");if(types.length)entry.input=types;}
       data.providers[OWNER]={...old,baseUrl,apiKey,api:"openai-completions",models:[entry]};
     }else if(id==="omp"){
       data.providers[OWNER]={...old,baseUrl,apiKey,api:"openai-completions",authHeader:true,disableStrictTools:true,discovery:{type:"proxy"}};
     }else{
       data.providers[OWNER]={...old,type:"openai-compat",base_url:baseUrl,api_key:apiKey,models:[{id:model,name:model,context_window:128000}]};
     }
   }
 }
 let content=serialize(data,format);
 if(options&&format==="toml")content=MARKER+"\n\n"+content;
 // Reject formats that cannot be losslessly represented as configuration data.
 if(!equalData(parse(content,format),data))throw fail("Config cannot be safely serialized; no changes made",409);
 return {changed:true,content};
}
async function readConfig(file){
 try{
   const st=await fs.lstat(file);
   if(!st.isFile()||st.isSymbolicLink()||st.size>2*1024*1024)throw fail("Unsupported config file; no changes made",409);
   return await fs.readFile(file,"utf8");
 }catch(e){if(e.code==="ENOENT")return "";throw e}
}
async function withFileLock(file,fn){
 const before=locks.get(file)||Promise.resolve();
 let done;const current=new Promise(resolve=>{done=resolve});
 locks.set(file,current);
 await before.catch(()=>{});
 try{return await fn()}finally{done();if(locks.get(file)===current)locks.delete(file)}
}
export async function getManagedCliStatus(id,opts={}){
 const {file,format}=await getCliLayout(id,opts),raw=await readConfig(file);
 const binaryInstalled=await executablePresent(id,opts.searchPath);
 const configExists=await exists(file);
 let hasTopRouter=false,configError=null;
 try{hasTopRouter=assertManaged(id,parse(raw,format),raw)}catch{configError="Configuration requires review";}
 return {installed:binaryInstalled||configExists,binaryInstalled,configExists,hasTopRouter,configPath:file,configError};
}
export async function updateManagedCli(id,options,opts={}){
 const {file,format}=await getCliLayout(id,opts);
 return withFileLock(file,async()=>{
   const original=await readConfig(file),next=buildCliConfig(id,original,format,options);
   if(!next.changed)return {success:true,changed:false,configPath:file};
   await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700});
   const temp=file+".toprouter-"+randomUUID()+".tmp";
   try{
     await fs.writeFile(temp,next.content,{encoding:"utf8",flag:"wx",mode:0o600});
     if(await readConfig(file)!==original)throw fail("Configuration changed concurrently; retry",409);
     await fs.rename(temp,file);
   }finally{await fs.rm(temp,{force:true}).catch(()=>{})}
   return {success:true,changed:true,configPath:file};
 });
}

import { firstRow, withTransaction } from "../queryResults.js";
import { createHash, randomUUID } from "node:crypto";
import { getDatabase } from "../driver.js";
const SCOPE="accountCircuit.v1";
const FAILURE_STATUSES=new Set([408,429,500,502,503,504]);
const THRESHOLD=3, COOLDOWN_MS=30000, PROBE_MS=120000;
function identity(provider,model,connectionId){
  return createHash("sha256").update(JSON.stringify([provider,model,connectionId])).digest("hex");
}
function initial(){return {generation:0,failures:0,openUntil:0,probe:null,probeUntil:0};}
async function locked(key,fn){
  const db=await getDatabase();
  return withTransaction(db, async tx=>{
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1)) AS locked",[SCOPE+":"+key]).then(firstRow);
    const row=await tx.query("SELECT value FROM kv WHERE scope=$1 AND key=$2",[SCOPE,key]).then(firstRow);
    const state=row?JSON.parse(row.value):initial();
    const write=async()=>tx.query("INSERT INTO kv(scope,key,value) VALUES($1,$2,$3) ON CONFLICT(scope,key) DO UPDATE SET value=excluded.value",[SCOPE,key,JSON.stringify(state)]);
    return fn(state,write);
  });
}
// Admission is atomic across workers; the generation and lease fence stale outcomes.
export async function claimAccountCircuit(provider,model,connectionId,now=Date.now()){
  if(!connectionId||connectionId==="noauth") return {allowed:true,lease:null};
  const key=identity(provider,model,connectionId);
  return locked(key,async(state,write)=>{
    if(state.openUntil>now)return {allowed:false,retryAt:state.openUntil};
    if(state.openUntil>0){
      if(state.probe&&state.probeUntil>now)return {allowed:false,retryAt:state.probeUntil};
      state.probe=randomUUID();state.probeUntil=now+PROBE_MS;
      await write();
      return {allowed:true,lease:{key,generation:state.generation,probe:state.probe}};
    }
    return {allowed:true,lease:{key,generation:state.generation,probe:null}};
  });
}
export async function settleAccountCircuit(lease,status,now=Date.now()){
  if(!lease)return;
  return locked(lease.key,async(state,write)=>{
    if(state.generation!==lease.generation || state.probe!==lease.probe)return;
    const ok=Number(status)>=200&&Number(status)<300;
    const failed=FAILURE_STATUSES.has(Number(status));
    if(ok){
      if(state.failures===0&&!state.openUntil&&!state.probe)return;
      Object.assign(state,{failures:0,openUntil:0,probe:null,probeUntil:0});
      if(lease.probe)state.generation++;
    }else if(failed){
      state.failures++;
      if(state.failures>=THRESHOLD||lease.probe){
        state.generation++;state.openUntil=now+COOLDOWN_MS;state.probe=null;state.probeUntil=0;
      }
    }else if(lease.probe){
      // Client cancellation/4xx is not an upstream failure or recovery signal.
      state.probe=null;state.probeUntil=0;
    }else return;
    await write();
  });
}

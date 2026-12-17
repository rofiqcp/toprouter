import { firstRow, resultRows, withTransaction } from "../queryResults.js";
import { getDatabase } from "../driver.js";
import { normalizeProviderQuota } from "../../quota/normalize.js";
const SCOPE="providerQuota.v1";
export async function storeProviderQuota(connection,usage,observedAt=Date.now()){
  const snapshot=normalizeProviderQuota(connection.provider,usage,observedAt);
  const db=await getDatabase();
  // Store only normalized numeric metadata, never raw upstream response or credentials.
  await withTransaction(db, async tx=>{
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1)) AS locked",[SCOPE+":"+connection.id]).then(firstRow);
    const old=await tx.query("SELECT value FROM kv WHERE scope=$1 AND key=$2",[SCOPE,connection.id]).then(firstRow);
    let prior;try{prior=JSON.parse(old?.value||"null");}catch{}
    if(prior?.observedAt>observedAt)return;
    await tx.query("INSERT INTO kv(scope,key,value) VALUES($1,$2,$3) ON CONFLICT(scope,key) DO UPDATE SET value=excluded.value",[SCOPE,connection.id,JSON.stringify(snapshot)]);
  });
  return snapshot;
}
export async function getProviderQuotaSnapshots(ids){
  if(!ids.length)return new Map();
  const db=await getDatabase(),out=new Map();
  for(let i=0;i<ids.length;i+=100){
    const batch=ids.slice(i,i+100);
    const rows=await db.query("SELECT key,value FROM kv WHERE scope=$1 AND key=ANY($2::text[])",[SCOPE,batch]).then(resultRows);
    for(const row of rows){try{out.set(row.key,JSON.parse(row.value));}catch{}}
  }
  return out;
}

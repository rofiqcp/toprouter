import { firstRow } from "../db/queryResults.js";
import {modelDb} from "./modelControl.js";
let init;
let lastClaim=null;
const now=()=>Date.now();
async function store(){
 if(!init)init=(async()=>{
  const db=await modelDb();
  await db.query("CREATE TABLE IF NOT EXISTS modelmaintenanceconfig(id TEXT PRIMARY KEY,enabled INTEGER NOT NULL,intervalhours INTEGER NOT NULL,nextatms TEXT NOT NULL,updatedat TEXT NOT NULL)");
  return db;
 })().catch(e=>{init=null;throw e});
 return init;
}
export async function readMaintenance(){
 const db=await store(),row=await db.query("SELECT * FROM modelmaintenanceconfig WHERE id='catalog'").then(firstRow);
 return {enabled:!!row?.enabled,intervalHours:Number(row?.intervalhours||24),
  nextAtMs:Number(row?.nextatms||0),
  note:"Automatic catalog refresh only retrieves model lists; paid benchmark jobs are never scheduled automatically."};
}
export async function configureMaintenance({enabled=false,intervalHours=24}={}){
 const valid=[6,12,24,48,72,168];
 if(!valid.includes(Number(intervalHours)))throw Error("Catalog refresh interval must be 6, 12, 24, 48, 72 or 168 hours");
 const db=await store(),at=now(),next=at+Number(intervalHours)*3600_000;
 await db.query("INSERT INTO modelmaintenanceconfig(id,enabled,intervalhours,nextatms,updatedat) VALUES('catalog',$1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled,intervalhours=excluded.intervalhours,nextatms=excluded.nextatms,updatedat=excluded.updatedat",
 [enabled===true?1:0,Number(intervalHours),String(next),new Date(at).toISOString()]);
 return readMaintenance();
}
export async function claimDueMaintenance(){
 const db=await store(),cfg=await readMaintenance(),at=now();
 if(!cfg.enabled||cfg.nextAtMs>at)return false;
 const active=await db.query("SELECT COUNT(*) AS n FROM modeljobs WHERE state IN ('queued','running','paused','pausing','cancelling')").then(firstRow);
 if(Number(active?.n)>0)return false;
 const change=await db.query("UPDATE modelmaintenanceconfig SET nextatms=$1,updatedat=$2 WHERE id='catalog' AND enabled=1 AND nextatms<=$3",
 [String(at+cfg.intervalHours*3600_000),new Date(at).toISOString(),String(at)]);
 if(change.rowCount===1)lastClaim={next:String(at+cfg.intervalHours*3600_000),updated:new Date(at).toISOString()};
 return change.rowCount===1;
}

// If creating the scheduled import job fails, do not silently skip an entire
// refresh interval. Compare-and-swap prevents resetting operator-edited config.
export async function retryFailedMaintenanceClaim(){
 const claim=lastClaim;lastClaim=null;
 if(!claim)return false;
 const db=await store(),next=String(now()+60_000);
 const changed=await db.query("UPDATE modelmaintenanceconfig SET nextatms=$1,updatedat=$2 WHERE id='catalog' AND enabled=1 AND nextatms=$3 AND updatedat=$4",
   [next,new Date().toISOString(),claim.next,claim.updated]);
 return changed.rowCount===1;
}

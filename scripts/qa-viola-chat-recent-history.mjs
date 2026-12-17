import { resultRows } from "../src/lib/db/queryResults.js";
import {getDatabase} from "../src/lib/db/driver.js";
const db=await getDatabase();
const rows=await db.query("SELECT timestamp,provider,model,status,data FROM requestdetails ORDER BY timestamp DESC LIMIT 95").then(resultRows);
let n=0;
for(const row of rows){
 const d=typeof row.data==="string"?JSON.parse(row.data):row.data||{};
 const group=d.routeGroup?.comboName;
 if(group!=="VIOLA-CHAT" && group!=="xai/grok-4-fast-reasoning")continue;
 console.log("RECENT_ROUTING",JSON.stringify({at:row.timestamp,provider:row.provider,
  model:row.model,status:row.status,group,attempt:d.routeGroup?.attemptIndex,
  strategy:d.routeGroup?.strategy,requestModel:d.request?.body?.model||d.request?.model||""}));
 n++;
 if(n>=23)break;
}
console.log("MATCHED",n);
process.exit(0);

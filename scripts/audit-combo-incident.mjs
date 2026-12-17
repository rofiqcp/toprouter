import { resultRows } from "../src/lib/db/queryResults.js";
import {getDatabase} from "../src/lib/db/driver.js";
const db=await getDatabase();
const rows=await db.query("SELECT timestamp,provider,model,status,data FROM requestdetails WHERE timestamp >= $1 AND timestamp < $2 ORDER BY timestamp DESC LIMIT 170",["2026-10-12T15:50:00.000Z","2026-10-12T17:00:00.000Z"]).then(resultRows);
for (const r of rows) {
 const d=typeof r.data==="string"?JSON.parse(r.data):(r.data||{});
 if(!(/grok/i.test(r.model)||/VIOLA-GENERATE/.test(d.routeGroup?.comboName||"")))continue;
 const obj={ts:r.timestamp,provider:r.provider,model:r.model,status:r.status,requested:d.routeGroup?.comboName,group:d.routeGroup?.parentTraceId,strategy:d.routeGroup?.strategy,attempt:d.routeGroup?.attemptIndex,
 requestModel:d.request?.body?.model||d.request?.model||d.request?.body?._preview,
 endpoint:d.request?.endpoint,
 ua:d.request?.headers?.["user-agent"],
 traceSource:d.trace?.metadata?.source,
 };
 console.log("ROUTE_SAMPLE",JSON.stringify(obj));
}
process.exit(0);

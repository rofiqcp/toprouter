import test from "node:test";
import assert from "node:assert/strict";
import {modelDb,saveCatalog} from "../../src/lib/models/modelControl.js";
import {readMaintenance,configureMaintenance,claimDueMaintenance,retryFailedMaintenanceClaim} from "../../src/lib/models/modelMaintenance.js";
import {providerHealthSnapshot} from "../../src/lib/models/benchmarkProviderHealth.js";

test("P2 catalog scheduler is disabled by default and only opt-in intervals accepted",async()=>{
 const cfg=await readMaintenance();
 assert.equal(cfg.enabled,false);
 assert.equal(await claimDueMaintenance(),false);
 await assert.rejects(()=>configureMaintenance({enabled:true,intervalHours:1}),/must be/);
 const enabled=await configureMaintenance({enabled:true,intervalHours:6});
 assert.equal(enabled.enabled,true);
 assert.ok(enabled.nextAtMs>Date.now());
 assert.equal(await claimDueMaintenance(),false);
 const db=await modelDb();
 await db.query("UPDATE modelmaintenanceconfig SET nextatms='1' WHERE id='catalog'");
 assert.equal(await claimDueMaintenance(),true);
 assert.equal(await claimDueMaintenance(),false);
 assert.equal(await retryFailedMaintenanceClaim(),true);
 const scheduled=(await readMaintenance()).nextAtMs;
 assert.ok(scheduled>Date.now()-1000 && scheduled<Date.now()+70000);
 const disabled=await configureMaintenance({enabled:false,intervalHours:24});
 assert.equal(disabled.enabled,false);
 assert.equal(await claimDueMaintenance(),false);
});
test("P2 private provider health includes stale counts but never leaks API credentials",async()=>{
 await saveCatalog({provider:"fixture-health",model:"new"});
 const snapshot=await providerHealthSnapshot();
 assert.ok(snapshot.providers.find(x=>x.provider==="fixture-health"&&x.models===1));
 assert.equal(snapshot.catalogTtlDays,7);
 assert.equal(JSON.stringify(snapshot).includes("apiKey"),false);
 assert.equal(JSON.stringify(snapshot).includes("accessToken"),false);
 assert.equal(JSON.stringify(snapshot).includes("email"),false);
});

import test from "node:test";
import assert from "node:assert/strict";
import {
  createRetryBudget, beginAttempt, isBudgetExhausted, budgetResponse,
  circuitKey, recordOutcome, getCircuitState, beginProbe, scoreCandidate,
  rankAccounts, chooseRoutingAccount, resetRoutingStateForTests,
} from "../../src/sse/services/intelligentRouting.js";

test("one parent budget counts attempts across distinct models and accounts",()=>{
 const budget=createRetryBudget({maxAttempts:3,deadlineMs:90_000,enforced:true});
 assert.equal(beginAttempt(budget).allowed,true);
 assert.equal(beginAttempt(budget).allowed,true);
 assert.equal(beginAttempt(budget).allowed,true);
 assert.equal(isBudgetExhausted(budget),true);
 const denied=beginAttempt(budget);
 assert.equal(denied.allowed,false);
 assert.equal(budget.used,3);
 assert.equal(budgetResponse(budget).headers.get("X-TopRouter-Retry-Budget-Exhausted"),"1");
});
test("disabled retry budget records shadow excess but preserves old routing",()=>{
 const budget=createRetryBudget({maxAttempts:1,enforced:false});
 assert.equal(beginAttempt(budget).allowed,true);
 assert.equal(beginAttempt(budget).allowed,true);
 assert.equal(budget.exceeded,true);
 assert.equal(isBudgetExhausted(budget),false);
});
test("deadline blocks further provider dispatch only when enforce enabled",()=>{
 const budget=createRetryBudget({maxAttempts:4,enforced:true});
 budget.deadline=100;
 assert.equal(beginAttempt(budget,101).allowed,false);
 assert.equal(budget.used,0);
});
test("breaker counts transient/429 but ignores bad request and aborted stream",()=>{
 resetRoutingStateForTests();
 const key=circuitKey("test-p","m","a");
 const timestamp=Date.now();
 for(const status of [400,422,499,401])recordOutcome({provider:"test-p",model:"m",connectionId:"a",status,timestamp});
 assert.equal(getCircuitState(key,timestamp),"closed");
 for(let i=0;i<3;i++)recordOutcome({provider:"test-p",model:"m",connectionId:"a",status:503,timestamp});
 assert.equal(getCircuitState(key,timestamp),"open");
 assert.equal(getCircuitState(key,timestamp+30_001),"half-open");
 assert.equal(beginProbe(key,timestamp+30_001),true);
 assert.equal(beginProbe(key,timestamp+30_002),false);
 assert.equal(getCircuitState(key,timestamp+30_002),"probe-running");
 recordOutcome({provider:"test-p",model:"m",connectionId:"a",status:200,timestamp:timestamp+30_005});
 assert.equal(getCircuitState(key,timestamp+30_005),"closed");
});
test("failed half-open probe re-opens breaker",()=>{
 resetRoutingStateForTests();
 const at=Date.now();
 const key=circuitKey("p","m","c");
 for(let i=0;i<3;i++)recordOutcome({provider:"p",model:"m",connectionId:"c",status:429,timestamp:at});
 assert.equal(beginProbe(key,at+30_100),true);
 recordOutcome({provider:"p",model:"m",connectionId:"c",status:504,timestamp:at+30_101});
 assert.equal(getCircuitState(key,at+30_102),"open");
});
test("account ranking considers actual TTFT/P95 failure history with stable baseline",()=>{
 resetRoutingStateForTests();
 const at=Date.now();
 for(let i=0;i<6;i++){
  recordOutcome({provider:"p",model:"m",connectionId:"slow",status:200,latencyMs:1200,ttftMs:700,timestamp:at+i});
  recordOutcome({provider:"p",model:"m",connectionId:"fast",status:200,latencyMs:140,ttftMs:40,timestamp:at+i});
 }
 const accounts=[{id:"slow",priority:10},{id:"fast",priority:10}];
 const ranks=rankAccounts({provider:"p",model:"m",connections:accounts,timestamp:at+10});
 assert.equal(ranks.recommended,"fast");
 assert.equal(ranks.mature,true);
 assert.equal(ranks.snapshots[0].ttftP95,40);
});
test("shadow route always preserves existing account even when a better score exists",()=>{
 resetRoutingStateForTests();
 const old=process.env.TOPROUTER_SMART_ROUTING_MODE;
 process.env.TOPROUTER_SMART_ROUTING_MODE="shadow";
 try{
  const at=Date.now();
  for(let i=0;i<6;i++){
   recordOutcome({provider:"p",model:"m",connectionId:"slow",status:200,latencyMs:1800,ttftMs:900,timestamp:at+i});
   recordOutcome({provider:"p",model:"m",connectionId:"fast",status:200,latencyMs:100,ttftMs:60,timestamp:at+i});
  }
  const accounts=[{id:"slow",priority:10},{id:"fast",priority:10}];
  const d=chooseRoutingAccount({provider:"p",model:"m",connections:accounts,legacy:accounts[0],timestamp:at+10});
  assert.equal(d.recommended,"fast");
  assert.equal(d.selected.id,"slow");
  assert.equal(d.decision,"shadow");
 }finally{
  if(old===undefined)delete process.env.TOPROUTER_SMART_ROUTING_MODE;
  else process.env.TOPROUTER_SMART_ROUTING_MODE=old;
 }
});
test("active routing can select the faster healthy account; preferred remains pinned",()=>{
 resetRoutingStateForTests();
 const old=process.env.TOPROUTER_SMART_ROUTING_MODE;
 process.env.TOPROUTER_SMART_ROUTING_MODE="active";
 try{
  const at=Date.now();
  for(let i=0;i<7;i++){
   recordOutcome({provider:"p",model:"m",connectionId:"slow",status:200,latencyMs:2500,ttftMs:1100,timestamp:at+i});
   recordOutcome({provider:"p",model:"m",connectionId:"fast",status:200,latencyMs:150,ttftMs:50,timestamp:at+i});
  }
  const a=[{id:"slow",priority:15},{id:"fast",priority:15}];
  const d=chooseRoutingAccount({provider:"p",model:"m",connections:a,legacy:a[0],timestamp:at+30});
  assert.equal(d.selected.id,"fast");
  assert.equal(d.decision,"score");
  const pinned=chooseRoutingAccount({provider:"p",model:"m",connections:a,legacy:a[0],preferred:"slow",timestamp:at+30});
  assert.equal(pinned.selected.id,"slow");
 }finally{
  if(old===undefined)delete process.env.TOPROUTER_SMART_ROUTING_MODE;
  else process.env.TOPROUTER_SMART_ROUTING_MODE=old;
 }
});

test("active mode never promotes an unmeasured account above proven provider",()=>{
 resetRoutingStateForTests();
 const previous=process.env.TOPROUTER_SMART_ROUTING_MODE;
 process.env.TOPROUTER_SMART_ROUTING_MODE="active";
 try {
  const current=Date.now();
  for(let i=0;i<6;i++) recordOutcome({provider:"p",model:"m",connectionId:"proven",status:200,latencyMs:500,ttftMs:70,timestamp:current+i});
  const candidates=[{id:"fresh",priority:1},{id:"proven",priority:70}];
  const result=chooseRoutingAccount({provider:"p",model:"m",connections:candidates,legacy:candidates[1],timestamp:current+7});
  assert.equal(result.selected.id,"proven");
 } finally {if(previous===undefined) delete process.env.TOPROUTER_SMART_ROUTING_MODE;else process.env.TOPROUTER_SMART_ROUTING_MODE=previous;}
});

import { firstRow, withTransaction } from "../queryResults.js";
import { randomUUID } from "node:crypto";
import { getDatabase } from "../driver.js";

export const LEASE_MS = 120000;
const DAY = 86400000;
const utcDay = now => new Date(now).toISOString().slice(0,10);
async function lock(tx, subject) {
  await tx.query("SELECT pg_advisory_xact_lock(hashtext($1)) AS locked", ["toprouter:admission:"+subject]).then(firstRow);
}
export async function reserveAdmission(subject, limits, now=Date.now()) {
  const db=await getDatabase(), day=utcDay(now), id=randomUUID();
  return withTransaction(db, async tx=>{
    await lock(tx,subject);
    // An abandoned reservation remains charged; its slot becomes available.
    await tx.query("UPDATE gatewayadmissions SET state='expired' WHERE subject=$1 AND state='active' AND expires<=$2",[subject,now]);
    if(limits.requestsPerMinute) {
      const row=await tx.query("SELECT COUNT(*) AS n FROM gatewayadmissions WHERE subject=$1 AND started>$2",[subject,now-60000]).then(firstRow);
      if(Number(row.n)>=limits.requestsPerMinute)return {allowed:false,reason:"requests_per_minute",retryAfter:60};
    }
    if(limits.requestsPerDay || limits.dailyBudgetMicros) {
      const row=await tx.query("SELECT COUNT(*) AS n,COALESCE(SUM(charged),0) AS cost FROM gatewayadmissions WHERE subject=$1 AND daykey=$2",[subject,day]).then(firstRow);
      const retryAfter=Math.ceil((Date.parse(day+"T00:00:00Z")+DAY-now)/1000);
      if(limits.requestsPerDay && Number(row.n)>=limits.requestsPerDay)return {allowed:false,reason:"requests_per_day",retryAfter};
      if(limits.dailyBudgetMicros && Number(row.cost)+(limits.reserveMicros||0)>limits.dailyBudgetMicros)return {allowed:false,reason:"daily_budget",retryAfter};
    }
    if(limits.maxConcurrent) {
      const row=await tx.query("SELECT COUNT(*) AS n FROM gatewayadmissions WHERE subject=$1 AND state='active' AND expires>$2",[subject,now]).then(firstRow);
      if(Number(row.n)>=limits.maxConcurrent)return {allowed:false,reason:"concurrency",retryAfter:1};
    }
    const reserve=limits.reserveMicros||0;
    await tx.query("INSERT INTO gatewayadmissions(id,subject,daykey,started,expires,state,reserved,actual,charged,observed) VALUES($1,$2,$3,$4,$5,'active',$6,0,$7,0)",[id,subject,day,now,now+LEASE_MS,reserve,reserve]);
    return {allowed:true,lease:{id,subject}};
  });
}
export async function renewAdmission(lease,now=Date.now()) {
  const db=await getDatabase();
  const result=await db.query("UPDATE gatewayadmissions SET expires=$1 WHERE id=$2 AND subject=$3 AND state='active' AND expires>$4",[now+LEASE_MS,lease.id,lease.subject,now]);
  return result.rowCount===1;
}
// Usage and ledger update can share the same transaction. Never lower an active
// reservation while a fallback, fusion panel or late usage write may still run.
export async function recordAdmissionUsage(tx,lease,micros) {
  if(!lease)return;
  const priced=Number.isSafeInteger(micros)&&micros>=0;
  await lock(tx,lease.subject);
  const r=await tx.query("SELECT state,actual,charged,reserved FROM gatewayadmissions WHERE id=$1 AND subject=$2",[lease.id,lease.subject]).then(firstRow);
  if(!r)return;
  const actual=Number(r.actual)+(priced?micros:0);
  const charged=Math.max(Number(r.charged),actual,priced?0:Number(r.reserved));
  await tx.query("UPDATE gatewayadmissions SET actual=$1,charged=$2,observed=observed+$3,unpriced=unpriced+$4 WHERE id=$5",[actual,charged,priced?1:0,priced?0:1,lease.id]);
}
export async function settleAdmission(lease,success,now=Date.now()) {
  if(!lease)return;
  const db=await getDatabase();
  await withTransaction(db, async tx=>{
    await lock(tx,lease.subject);
    const r=await tx.query("SELECT state,actual,charged,reserved,observed,unpriced FROM gatewayadmissions WHERE id=$1 AND subject=$2",[lease.id,lease.subject]).then(firstRow);
    if(!r || r.state!=="active")return;
    // Only release unused reservation for a successful request with measured usage.
    const charge=success&&Number(r.observed)>0&&Number(r.unpriced)===0?Number(r.actual):Math.max(Number(r.reserved),Number(r.actual),Number(r.charged));
    await tx.query("UPDATE gatewayadmissions SET state=$1,charged=$2,expires=$3 WHERE id=$4", [success?"completed":"failed",charge,now,lease.id]);
  });
}
export async function getAdmissionSummary(subject,now=Date.now()) {
  const db=await getDatabase(),day=utcDay(now);
  const row=await db.query("SELECT COUNT(*) AS requests,COALESCE(SUM(charged),0) AS charged,COALESCE(SUM(actual),0) AS actual FROM gatewayadmissions WHERE subject=$1 AND daykey=$2",[subject,day]).then(firstRow);
  const active=await db.query("SELECT COUNT(*) AS n FROM gatewayadmissions WHERE subject=$1 AND state='active' AND expires>$2",[subject,now]).then(firstRow);
  return { day,requests:Number(row.requests),chargedMicros:Number(row.charged),actualMicros:Number(row.actual),active:Number(active.n) };
}

// Combo tickets are ephemeral and share a subject-level transaction lock.
// The oldest unexpired waiter is admitted first, across independent workers.
export async function enqueueCombo(subject,limits,now=Date.now()) {
  const db=await getDatabase(),id=randomUUID(),deadline=now+limits.timeoutMs;
  return withTransaction(db, async tx=>{
    await lock(tx,subject);
    await tx.query("DELETE FROM gatewayadmissions WHERE subject=$1 AND expires<=$2",[subject,now]);
    const active=Number((await tx.query("SELECT COUNT(*) AS n FROM gatewayadmissions WHERE subject=$1 AND state='active'",[subject]).then(firstRow)).n);
    const waiting=Number((await tx.query("SELECT COUNT(*) AS n FROM gatewayadmissions WHERE subject=$1 AND state='waiting'",[subject]).then(firstRow)).n);
    const immediate=active<limits.maxActive && waiting===0;
    if(!immediate && waiting>=limits.maxWaiting)return {allowed:false,reason:"combo_queue_full"};
    await tx.query("INSERT INTO gatewayadmissions(id,subject,daykey,started,expires,state) VALUES($1,$2,$3,$4,$5,$6)",[id,subject,utcDay(now),now,immediate?now+LEASE_MS:deadline,immediate?"active":"waiting"]);
    return {allowed:immediate,waiting:!immediate,lease:{id,subject},deadline};
  });
}
export async function claimCombo(ticket,limits,now=Date.now()) {
  const db=await getDatabase();
  return withTransaction(db, async tx=>{
    await lock(tx,ticket.subject);
    await tx.query("DELETE FROM gatewayadmissions WHERE subject=$1 AND expires<=$2",[ticket.subject,now]);
    const own=await tx.query("SELECT state FROM gatewayadmissions WHERE id=$1 AND subject=$2",[ticket.id,ticket.subject]).then(firstRow);
    if(!own)return {allowed:false,reason:"combo_queue_timeout"};
    if(own.state==="active")return {allowed:true};
    const active=Number((await tx.query("SELECT COUNT(*) AS n FROM gatewayadmissions WHERE subject=$1 AND state='active'",[ticket.subject]).then(firstRow)).n);
    if(active>=limits.maxActive)return {waiting:true};
    const head=await tx.query("SELECT id FROM gatewayadmissions WHERE subject=$1 AND state='waiting' ORDER BY started,id LIMIT 1",[ticket.subject]).then(firstRow);
    if(head?.id!==ticket.id)return {waiting:true};
    await tx.query("UPDATE gatewayadmissions SET state='active',expires=$1 WHERE id=$2",[now+LEASE_MS,ticket.id]);
    return {allowed:true};
  });
}
export async function releaseCombo(lease) {
  const db=await getDatabase();
  await withTransaction(db, async tx=>{
    await lock(tx,lease.subject);
    await tx.query("DELETE FROM gatewayadmissions WHERE id=$1 AND subject=$2",[lease.id,lease.subject]);
  });
}

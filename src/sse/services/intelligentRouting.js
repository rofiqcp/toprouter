import { resultRows } from "../../lib/db/queryResults.js";
/**
 * P2.1 routing decisions: bounded, privacy-safe health observations.
 * Starts in shadow mode; live routing can only change with explicit opt-in.
 */
const stats = new Map();
const MAX_KEYS = 1600;
const MAX_OBSERVATIONS = 80;
const MIN_SAMPLES = 5;
const CIRCUIT_FAILS = 3;
const OPEN_MS = 30_000;
const PROBE_MS = 15_000;
const MAX_ATTEMPTS = 8;
const now = () => Date.now();
const clamp = (value, fallback, lo, hi) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= lo && n <= hi ? n : fallback;
};
export function smartMode() {
  return process.env.TOPROUTER_SMART_ROUTING_MODE === "active" ? "active" : "shadow";
}
export function createRetryBudget(settings = {}) {
  const max = clamp(settings.maxAttempts ?? process.env.TOPROUTER_MAX_PROVIDER_ATTEMPTS, MAX_ATTEMPTS, 1, 64);
  const durationMs = clamp(settings.deadlineMs ?? process.env.TOPROUTER_REQUEST_DEADLINE_MS, 90_000, 5000, 600_000);
  return { max, used: 0, deadline: now() + durationMs,
    enforced: settings.enforced ?? process.env.TOPROUTER_RETRY_BUDGET_ENFORCE === "true",
    exceeded: false, startedAt: now() };
}
export function beginAttempt(budget, timestamp=now()) {
  if (!budget) return { allowed: true, used: 0, max: null };
  const exhausted = budget.used >= budget.max || timestamp >= budget.deadline;
  if (exhausted) budget.exceeded = true;
  if (exhausted && budget.enforced) return { allowed: false, used: budget.used, max: budget.max };
  budget.used++;
  return { allowed: true, used: budget.used, max: budget.max, shadowExcess: exhausted };
}
export function isBudgetExhausted(budget, timestamp=now()) {
  return !!budget?.enforced && (budget.used >= budget.max || timestamp >= budget.deadline);
}
export function budgetResponse(budget) {
  return new Response(JSON.stringify({
    error: { type: "gateway_retry_budget", message: "Gateway provider attempt budget exhausted" },
    retryBudget: { attempted: budget?.used ?? 0, limit: budget?.max ?? 0 }
  }), { status: 503, headers: { "Content-Type": "application/json",
    "X-TopRouter-Retry-Budget-Exhausted": "1", "Cache-Control": "no-store" } });
}
export function circuitKey(provider, model, connectionId) {
  return [provider, model, connectionId].map(x => encodeURIComponent(String(x || "unknown").slice(0,128))).join("|");
}
function stateFor(key) {
  let item = stats.get(key);
  if (!item) {
    if (stats.size >= MAX_KEYS) stats.delete(stats.keys().next().value);
    item = { history: [], streak: 0, openedUntil: 0, halfOpen: false, probeUntil: 0, active: 0 };
    stats.set(key, item);
  }
  return item;
}
function failureIsHealthRelated(status) {
  return status === 429 || status === 502 || status === 503 || status === 504 || status === 408;
}
export function recordOutcome({ provider, model, connectionId, status, latencyMs, ttftMs, timestamp=now() }) {
  if (!provider || !model || !connectionId || connectionId === "noauth" || status === 499) return;
  const key = circuitKey(provider, model, connectionId);
  const s = stateFor(key);
  const healthy = Number(status) >= 200 && Number(status) < 300;
  const healthError = failureIsHealthRelated(Number(status));
  if (!healthy && !healthError) return; // client-scoped 400 must not poison the account.
  s.history.push({ ok: healthy, latency: Number(latencyMs)||0, ttft: Number(ttftMs)||0, at: timestamp });
  if (s.history.length > MAX_OBSERVATIONS) s.history.shift();
  if (healthy) {
    s.streak = 0; s.openedUntil = 0; s.halfOpen = false; s.probeUntil = 0;
  } else {
    s.streak++;
    if (s.halfOpen || s.streak >= CIRCUIT_FAILS) {
      s.openedUntil = timestamp + OPEN_MS; s.halfOpen = false; s.probeUntil = 0;
    }
  }
}
export function getCircuitState(key,timestamp=now()) {
  const s=stats.get(key);
  if (!s || !s.openedUntil) return "closed";
  if (timestamp < s.openedUntil) return "open";
  if (s.halfOpen && timestamp < s.probeUntil) return "probe-running";
  return "half-open";
}
export function beginProbe(key,timestamp=now()) {
  const mode=getCircuitState(key,timestamp);
  if (mode==="closed") return true;
  if (mode!=="half-open") return false;
  const s=stats.get(key);
  s.halfOpen=true;
  s.probeUntil=timestamp+PROBE_MS;
  return true;
}
function p95(numbers) {
  const v=numbers.filter(n=>Number.isFinite(n)&&n>0).sort((a,b)=>a-b);
  if (!v.length) return null;
  return v[Math.ceil(v.length * .95)-1];
}
export function scoreCandidate({provider,model,connection},timestamp=now()) {
  const key=circuitKey(provider,model,connection.id);
  const s=stats.get(key);
  const history=(s?.history||[]).filter(x=>timestamp-x.at < 20*60_000 && timestamp>=x.at);
  const total=history.length, bad=history.filter(x=>!x.ok).length;
  const failures=total?bad/total:0;
  const successes=history.filter(x=>x.ok);
  const latency=p95(successes.map(x=>x.latency));
  const ttft=p95(successes.map(x=>x.ttft));
  const breaker=getCircuitState(key,timestamp);
  const priority=Number.isFinite(Number(connection.priority))?Number(connection.priority):100;
  // Avoid treating missing latency as zero or unlimited good performance.
  const confidence=Math.min(1,total/MIN_SAMPLES);
  const weight= Math.max(-40,Math.min(40,100-priority));
  const score=200+weight -confidence*(failures*110+
    (latency!==null?Math.min(65,latency/170):0)+
    (ttft!==null?Math.min(45,ttft/120):0))-
    (breaker==="open"?250:breaker==="probe-running"?350:0);
  return {key,accountId:connection.id,score:Math.round(score*100)/100,
    sampleCount:total,confidence,failed:bad,latencyP95:latency,ttftP95:ttft,
    circuit:breaker, eligible:breaker==="closed"||breaker==="half-open"};
}
export function rankAccounts({provider,model,connections,timestamp=now()}) {
  const scored=connections.map((connection,index)=>({
    connection,index, metrics:scoreCandidate({provider,model,connection},timestamp)
  }));
  const ranking=[...scored].sort((a,b)=>b.metrics.score-a.metrics.score||a.index-b.index);
  return { ranking, baseline:connections[0]?.id??null, recommended:ranking[0]?.connection.id??null,
    mature:ranking.some(x=>x.metrics.sampleCount>=MIN_SAMPLES),
    snapshots:ranking.map(x=>x.metrics) };
}
export function chooseRoutingAccount({provider,model,connections,legacy,preferred=null,timestamp=now()}) {
  const ranked=rankAccounts({provider,model,connections,timestamp});
  const mode=smartMode();
  if (preferred) return { selected:legacy, ...ranked, mode, decision:"preferred" };
  if (mode!=="active") return { selected:legacy, ...ranked, mode, decision:"shadow" };
  if (!ranked.mature) return { selected:legacy, ...ranked, mode, decision:"insufficient-samples" };
  // Do not route real users to an unmeasured account simply because its missing
  // latency was treated as a perfect score. Each active candidate needs evidence.
  const first=ranked.ranking.find(x=>x.metrics.eligible && x.metrics.sampleCount>=MIN_SAMPLES);
  if (!first) return { selected:legacy, ...ranked, mode, decision:"all-circuits-open" };
  if (first.metrics.circuit==="half-open" && !beginProbe(first.metrics.key,timestamp))
    return { selected:legacy, ...ranked, mode, decision:"probe-busy" };
  return { selected:first.connection, ...ranked, mode, decision:"score" };
}
export function rankComboModels(models, timestamp=now()) {
  const entries=models.map((modelStr,index)=>{
    const sep=modelStr.indexOf("/");
    if (sep<1) return {modelStr,index,score:null,samples:0};
    const provider=modelStr.slice(0,sep);
    const model=modelStr.slice(sep+1);
    const prefix=circuitKey(provider,model,"").split("|").slice(0,2).join("|")+"|";
    const accounts=[...stats.keys()].filter(key=>key.startsWith(prefix));
    const measured=accounts.map(key=>{
      const connectionId=decodeURIComponent(key.slice(prefix.length));
      return scoreCandidate({provider,model,connection:{id:connectionId,priority:100}},timestamp);
    });
    const best=measured.sort((a,b)=>b.score-a.score)[0];
    return {modelStr,index,score:best?.score??null,samples:best?.sampleCount??0};
  });
  const eligible=entries.filter(x=>x.samples>=MIN_SAMPLES);
  const ordered=[...entries].sort((a,b)=>{
    const ac=a.samples>=MIN_SAMPLES,bc=b.samples>=MIN_SAMPLES;
    if (ac && bc) return b.score-a.score||a.index-b.index;
    if (ac !== bc) return ac?-1:1;
    return a.index-b.index;
  }).map(x=>x.modelStr);
  return {ordered,baseline:models[0]||null,recommended:eligible.length?ordered[0]:null,
    enoughData:eligible.length>0,scores:entries.map(x=>({model:x.modelStr,score:x.score,samples:x.samples}))};
}
export function routingSummary(limit=150) {
  return [...stats.entries()].slice(-Math.min(limit,300)).map(([key,s])=>({
    // No raw account IDs, keys, or prompts exposed from this process-level diagnostic.
    fingerprint: key ? "..." + key.slice(-10) : "",
    observations:s.history.length, failures:s.streak, circuit:getCircuitState(key),
    latencyP95:p95(s.history.filter(x=>x.ok).map(x=>x.latency)),
    ttftP95:p95(s.history.filter(x=>x.ok).map(x=>x.ttft))
  }));
}
let hydrationStarted=false;
let hydrationPromise=null;
export async function warmHistoricalRoutingHealth() {
  if (hydrationStarted) return hydrationPromise;
  hydrationStarted=true;
  hydrationPromise=(async()=>{
    try {
      const { getDatabase } = await import("../../lib/db/driver.js");
      const db=await getDatabase();
      const cutoff=new Date(now()-20*60_000).toISOString();
      const rows=await db.query(
        "SELECT id, provider, model, connectionId, status, data FROM requestDetails "+
        "WHERE timestamp >= $1 AND status IN ('success','error') ORDER BY timestamp DESC LIMIT 150",
        [cutoff]
      ).then(resultRows);
      for (const row of [...rows].reverse()) {
        try {
          const data=typeof row.data==="string"?JSON.parse(row.data):row.data||{};
          recordOutcome({provider:row.provider,model:row.model,connectionId:row.connectionId,
            status:row.status==="success"?200:Number(data?.trace?.upstreamStatus||data?.response?.status||502),
            latencyMs:Number(data?.latency?.total||0),ttftMs:Number(data?.latency?.ttft||0)});
        } catch { /* corrupt row does not invalidate all historical observations */ }
      }
      return rows.length;
    } catch { return 0; }
  })();
  return hydrationPromise;
}
export function resetRoutingStateForTests() {
  stats.clear();hydrationStarted=false;hydrationPromise=null;
}

// Benchmark the real PostgreSQL repository with isolated, disposable data.
import { describe,it,expect,beforeEach } from "vitest";
import { isolatedPg } from "../helpers/isolatedPg.js";
isolatedPg();
let db;
const N=500, Q=200;
beforeEach(async () => { db=await import("@/lib/db/index.js"); await db.initDb(); });
async function measure(label,fn) {
  const t=performance.now(); const result=await fn();
  console.log(label+": "+(performance.now()-t).toFixed(2)+" ms"); return result;
}
async function seed(n=N) {
  for(let i=0;i<n;i++) await db.createProviderConnection({provider:`bench-p${i%5}`,authType:"apikey",name:`fixture-${i}`,apiKey:`fixture-${i}`});
}
describe("PostgreSQL repository performance and correctness",()=>{
  it("inserts 500 connections without losing rows",async()=>{
    await measure("500 connection inserts",()=>seed());
    expect(await db.getProviderConnections()).toHaveLength(N);
  },60000);
  it("runs 200 provider-filtered reads",async()=>{
    await seed();
    await measure("200 filtered reads",async()=>{
      for(let i=0;i<Q;i++){
        const provider=`bench-p${i%5}`;
        const rows=await db.getProviderConnections({provider});
        expect(rows).toHaveLength(N/5);
        expect(rows.every(r=>r.provider===provider)).toBe(true);
      }
    });
  },60000);
  it("runs 200 indexed point reads",async()=>{
    await seed();
    const rows=await db.getProviderConnections();
    await measure("200 point reads",async()=>{
      for(const row of rows.slice(0,Q)) expect((await db.getProviderConnectionById(row.id)).id).toBe(row.id);
    });
  },60000);
  it("persists and aggregates 500 usage records",async()=>{
    await measure("500 usage inserts",async()=>{
      for(let i=0;i<N;i++) await db.saveRequestUsage({provider:"openai",model:"gpt-4o",connectionId:"fixture",tokens:{prompt_tokens:100+i,completion_tokens:50+i},status:"ok"});
    });
    const stats=await db.getUsageStats("24h");
    expect(stats.totalRequests).toBe(N);
    expect(stats.totalPromptTokens).toBe(N*100+N*(N-1)/2);
    expect(stats.totalCompletionTokens).toBe(N*50+N*(N-1)/2);
  },120000);
  it("runs 200 aggregate queries",async()=>{
    for(let i=0;i<50;i++) await db.saveRequestUsage({provider:"openai",model:"gpt-4o",tokens:{prompt_tokens:1},status:"ok"});
    await measure("200 aggregate reads",async()=>{
      for(let i=0;i<Q;i++) expect((await db.getUsageStats("24h")).totalRequests).toBe(50);
    });
  },60000);
});

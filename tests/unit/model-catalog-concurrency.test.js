import { describe, expect, it, vi, afterEach } from 'vitest';
const db=vi.hoisted(()=>({getProviderConnections:vi.fn(async()=>[{id:'catalog-fixture',provider:'openai-compatible-fixture',isActive:true,apiKey:'fixture',providerSpecificData:{baseUrl:'https://example.invalid/v1'}}]),getCombos:vi.fn(async()=>[]),getCustomModels:vi.fn(async()=>[]),getModelAliases:vi.fn(async()=>({}))}));
vi.mock('@/lib/localDb',()=>db);
vi.mock('@/lib/disabledModelsDb',()=>({getDisabledModels:vi.fn(async()=>({}))}));
const {buildModelsList}=await import('../../src/app/api/v1/models/route.js');
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
describe('live model catalog concurrency',()=>{
 it('coalesces simultaneous fetches for the same compatible connection',async()=>{
  vi.stubEnv('VITEST','');vi.stubEnv('NODE_ENV','production');
  let calls=0;
  vi.stubGlobal('fetch',vi.fn(async url=>{if(String(url).startsWith('https://example.invalid/')){calls++;await new Promise(r=>setTimeout(r,40));return Response.json({data:[{id:'fixture-model'}]});}return Response.json({data:[]});}));
  const [a,b]=await Promise.all([buildModelsList(['llm']),buildModelsList(['llm'])]);
  expect(a.some(m=>m.id.endsWith('/fixture-model'))).toBe(true);
  expect(b.some(m=>m.id.endsWith('/fixture-model'))).toBe(true);
  expect(calls).toBe(1);
 });
});

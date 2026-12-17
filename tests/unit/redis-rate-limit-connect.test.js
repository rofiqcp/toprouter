import { describe, it, expect, vi } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
const available=spawnSync('redis-server',['--version'],{stdio:'ignore'}).status===0;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function unusedPort(){const server=createServer();server.listen(0,'127.0.0.1');await once(server,'listening');const port=server.address().port;await new Promise(r=>server.close(r));return port;}
describe('distributed admission rate limiter',()=>{
 it.skipIf(!available)('connects on first use and moves subsequent requests to real Redis',async()=>{
  const port=await unusedPort();const redis=spawn('redis-server',['--bind','127.0.0.1','--port',String(port),'--save','','--appendonly','no'],{stdio:['ignore','pipe','pipe']});
  let cache;
  try{
   await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Redis fixture startup timed out')),3000);redis.once('error',e=>{clearTimeout(timer);reject(e);});redis.stdout.on('data',b=>{if(String(b).includes('Ready to accept connections')){clearTimeout(timer);resolve();}});});
   vi.stubEnv('REDIS_URL',`redis://127.0.0.1:${port}/0`);vi.stubEnv('REDIS_DB','0');vi.stubEnv('REDIS_CLUSTER_NODES','');vi.stubEnv('RATE_LIMIT_REDIS_ENABLED','true');vi.stubEnv('REDIS_PASSWORD','');
   cache=await import('../../src/lib/cache.js');
   const {incrementCounter}=await import('../../src/backend/middleware/rateLimit.js');
   await incrementCounter('isolated-warmup',10000);
   const client=cache.getRedisClient();
   for(let i=0;i<40&&client.status!=='ready';i++)await sleep(25);
   expect(client.status).toBe('ready');
   const a=await incrementCounter('isolated-key',10000),b=await incrementCounter('isolated-key',10000);
   expect(a.distributed).toBe(true);expect(a.count).toBe(1);expect(b.count).toBe(2);
  }finally{if(cache){cache.getRedisClient()?.disconnect();await cache.closeRedisConnection();}vi.unstubAllEnvs();redis.kill();await once(redis,'exit').catch(()=>{});}
 },12000);
 it.skipIf(!available)('recovers automatically when Redis becomes available after retry exhaustion',async()=>{
  const port=await unusedPort();let redis,cache;
  try{
   vi.stubEnv('REDIS_URL',`redis://127.0.0.1:${port}/0`);vi.stubEnv('REDIS_DB','0');vi.stubEnv('REDIS_CLUSTER_NODES','');vi.stubEnv('RATE_LIMIT_REDIS_ENABLED','true');vi.stubEnv('REDIS_PASSWORD','');vi.stubEnv('REDIS_MAX_RETRIES','1');
   vi.resetModules();
   cache=await import('../../src/lib/cache.js');
   const {incrementCounter}=await import('../../src/backend/middleware/rateLimit.js');
   const a=await incrementCounter('outage-fixture',10000);expect(a.distributed).toBe(false);
   await sleep(1200);
   redis=spawn('redis-server',['--bind','127.0.0.1','--port',String(port),'--save','','--appendonly','no'],{stdio:['ignore','pipe','pipe']});
   await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Redis fixture startup timed out')),3000);redis.once('error',e=>{clearTimeout(timer);reject(e);});redis.stdout.on('data',b=>{if(String(b).includes('Ready to accept connections')){clearTimeout(timer);resolve();}});});
   const client=cache.getRedisClient();
   for(let i=0;i<120&&client.status!=='ready';i++)await sleep(50);
   expect(client.status).toBe('ready');
   const b=await incrementCounter('recovered-fixture',10000);expect(b.distributed).toBe(true);expect(b.count).toBe(1);
  }finally{if(cache){cache.getRedisClient()?.disconnect();await cache.closeRedisConnection();}vi.unstubAllEnvs();if(redis&&redis.exitCode===null){redis.kill();await once(redis,'exit');}}
 },15000);

});

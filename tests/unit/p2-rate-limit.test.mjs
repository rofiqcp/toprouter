import test from "node:test";
import assert from "node:assert/strict";
import { createRateLimitMiddleware, credentialIdentity, peerIdentity, incrementCounter } from "../../src/backend/middleware/rateLimit.js";

function req(key, ip="1.2.3.4", extra={}) {
  return { socket:{remoteAddress:ip},headers:{ ...(key ? {authorization:"Bearer "+key}:{}),...extra } };
}
async function call(handler, request) {
  const headers={};
  const response={
    setHeader(k,v){headers[k]=v;},
    status(code){this.statusCode=code;return this;},
    json(data){this.body=data;return this;},
  };
  let next=false;
  await handler(request,response,()=>{next=true;});
  return {code:response.statusCode||200,next,headers,body:response.body};
}
test("fixed threshold denies N+1; each key has its own budget",async()=>{
  const totals=new Map();
  const clock=100000;
  const increment=async k=>{
    const n=(totals.get(k)||0)+1;
    totals.set(k,n);
    return {count:n,resetMs:30000};
  };
  const handler=createRateLimitMiddleware(10,60000,{keyMax:2,incrementCounter:increment});
  assert.equal((await call(handler,req("secret-one"))).code,200);
  assert.equal((await call(handler,req("secret-one"))).code,200);
  const rejected=await call(handler,req("secret-one"));
  assert.equal(rejected.code,429);
  assert.equal(rejected.headers["Retry-After"],"30");
  assert.equal((await call(handler,req("secret-two"))).code,200);
  assert.equal(JSON.stringify(totals).includes("secret-one"),false);
});
test("untrusted X-Forwarded-For and x-real-ip do not affect identity",()=>{
  assert.equal(peerIdentity(req("a","198.51.100.44",{"x-forwarded-for":"127.0.0.1","x-real-ip":"127.0.0.1","x-9r-real-ip":"127.0.0.1"})),"198.51.100.44");
  assert.equal(peerIdentity(req("a","::ffff:127.0.0.1",{"x-9r-real-ip":"192.0.2.99"})),"192.0.2.99");
  assert.equal(peerIdentity(req("a","::ffff:127.0.0.1",{"x-9r-real-ip":"bad.example.invalid"})),"::ffff:127.0.0.1");
  assert.equal(credentialIdentity(req("super-secret"))?.includes("super-secret"),false);
});
test("atomic Redis script increments and expires in same operation",async()=>{
 const calls=[];
 const fake={status:"ready",eval:async(...args)=>{calls.push(args);return [3,45000];}};
 const result=await incrementCounter("hashed-demo",60000,{redisClient:fake});
 assert.deepEqual(result,{count:3,resetMs:45000,distributed:true});
 assert.equal(calls[0][1],1);
 assert.equal(calls[0][2],"p2rate:hashed-demo");
 assert.ok(calls[0][0].includes("PEXPIRE"));
});
test("local memory fallback still rejects after Redis disconnect",async()=>{
 const key="specific-test-key-"+Date.now();
 const a=await incrementCounter(key,20000,{redis:false});
 const b=await incrementCounter(key,20000,{redis:false});
 assert.equal(a.distributed,false);
 assert.equal(b.count,a.count+1);
});

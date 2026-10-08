/**
 * P2 admission limiter. Limits by a trusted ingress IP and by opaque API-key
 * fingerprint. Uses one atomic Redis script when available; bounded local
 * memory fallback when Redis is down. No raw key or IP is saved in counters.
 */
import { createHash } from "node:crypto";
import { getRedisClient } from "../../lib/cache.js";

const buckets = new Map();
const MAX_BUCKETS = 30000;
const COUNTER_SCRIPT = [
  "local n=redis.call('INCR',KEYS[1])",
  "if n==1 then redis.call('PEXPIRE',KEYS[1],ARGV[1]) end",
  "local ttl=redis.call('PTTL',KEYS[1])",
  "return {n,ttl}",
].join("\n");

function positiveInt(value, fallback, max = 1_000_000) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 && n <= max ? n : fallback;
}
function fingerprint(value) {
  return createHash("sha256").update(String(value)).digest("hex").slice(0, 32);
}
function loopback(value) {
  return ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(value);
}
export function peerIdentity(req) {
  const peer = req.socket?.remoteAddress || req.connection?.remoteAddress || "unknown";
  // Only the local Next reverse proxy can forward the x-9r-real-ip generated
  // by custom-server.js. Do not read arbitrary XFF or x-real-ip headers.
  const stamped = req.headers?.["x-9r-real-ip"];
  if (loopback(peer) && typeof stamped === "string" && stamped.length < 80 &&
      /^(?:[0-9a-f:.]+)$/i.test(stamped)) return stamped;
  return peer;
}
export function credentialIdentity(req) {
  const headers = req.headers || {};
  const auth = typeof headers.authorization === "string" ? headers.authorization : "";
  const bearer = /^Bearer\s+(\S+)$/i.exec(auth)?.[1];
  const key = bearer || headers["x-api-key"] || headers["x-goog-api-key"] || null;
  return typeof key === "string" && key.length > 0 && key.length < 8192 ? fingerprint(key) : null;
}
async function incrementMemory(key, windowMs, now) {
  let b = buckets.get(key);
  if (!b || b.expires <= now) {
    if (buckets.size > MAX_BUCKETS) {
      for (const [k,v] of buckets) if (v.expires <= now) buckets.delete(k);
      if (buckets.size > MAX_BUCKETS) buckets.delete(buckets.keys().next().value);
    }
    b = { count: 0, expires: now + windowMs };
    buckets.set(key,b);
  }
  b.count += 1;
  return { count:b.count, resetMs:Math.max(1,b.expires-now), distributed:false };
}
export async function incrementCounter(key, windowMs, opts={}) {
  const now = opts.now?.() ?? Date.now();
  if (opts.redis !== false && process.env.RATE_LIMIT_REDIS_ENABLED !== "false") {
    const client = opts.redisClient ?? getRedisClient();
    if (client?.status === "ready") {
      try {
        const value = await client.eval(COUNTER_SCRIPT,1,"p2rate:"+key,String(windowMs));
        const count = Number(value[0]), resetMs = Number(value[1]);
        if (Number.isFinite(count) && Number.isFinite(resetMs) && resetMs > 0)
          return {count,resetMs,distributed:true};
      } catch (error) {
        // Do not put the key or user IP into logs.
        if (opts.onRedisError) opts.onRedisError(error);
      }
    }
  }
  return incrementMemory(key,windowMs,now);
}
export function cleanupTokenBuckets(now=Date.now()) {
  for (const [key,bucket] of buckets) if (bucket.expires <= now) buckets.delete(key);
}
const cleanup = setInterval(cleanupTokenBuckets,5*60_000);
cleanup.unref?.();
export function createRateLimitMiddleware(maxRequests=1000,windowMs=60_000,opts={}) {
  const ipMax = positiveInt(maxRequests,1000);
  const credentialMax = positiveInt(opts.keyMax ?? process.env.RATE_LIMIT_KEY_MAX,600);
  const window = positiveInt(windowMs,60_000,86_400_000);
  const counter = opts.incrementCounter || incrementCounter;
  const redis = opts.redis;
  return async (req,res,next) => {
    try {
      const ip = fingerprint(peerIdentity(req));
      const cred = credentialIdentity(req);
      const dims = [["ip:"+ip,ipMax]];
      if (cred) dims.push(["key:"+cred,credentialMax]);
      let minRemaining = ipMax, retryMs = 0, limit = ipMax;
      for (const [key,max] of dims) {
        const {count,resetMs} = await counter(key,window,{redis});
        const remaining = Math.max(0,max-count);
        if (remaining < minRemaining) { minRemaining = remaining; limit = max; }
        if (count > max) retryMs = Math.max(retryMs,resetMs);
      }
      res.setHeader("X-RateLimit-Limit",String(limit));
      res.setHeader("X-RateLimit-Remaining",String(minRemaining));
      res.setHeader("X-RateLimit-Reset",String(Math.ceil((Date.now()+Math.max(0,retryMs||window))/1000)));
      if (retryMs>0) {
        res.setHeader("Retry-After",String(Math.max(1,Math.ceil(retryMs/1000))));
        return res.status(429).json({error:{type:"rate_limit_error",code:"rate_limit_exceeded",message:"Request limit reached. Retry later."}});
      }
      return next();
    } catch (e) {
      // A limiter outage must not crash the AI gateway. Operators get a bounded,
      // generic warning. Explicit limits still work with the local-memory fallback.
      console.error("[rateLimit] admission degraded:",e?.name||"unknown");
      return next();
    }
  };
}
export default createRateLimitMiddleware;

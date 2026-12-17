"""Provider-level probe; intentionally never rewrites requested model."""
import asyncio, json, os, time, httpx
from dotenv import dotenv_values
env=dotenv_values("/home/sirobo/VIOLA/.env")
key=env.get("AIOTOMASI_APIKEY") or env.get("ROUTER_API_KEY")
models=[
"ag/gemini-3.8-flash-low",
"ag/gemini-3.8-flash-medium",
"ag/gemini-3.8-flash-high",
"ag/gemini-3.8-flash",
]
async def test(m):
    t=time.perf_counter()
    async with httpx.AsyncClient(timeout=httpx.Timeout(25,connect=5)) as c:
      try:
        r=await c.post("http://127.0.0.1:3030/v1/chat/completions",
         headers={"Authorization":"Bearer "+key},
         json={"model":m,"stream":False,"max_tokens":96,
          "messages":[{"role":"user","content":"Return exactly the word SUKSES and nothing else."}]})
        b=r.json()
        a=(b.get("choices") or [{}])[0].get("message",{}).get("content") or ""
        err=b.get("error") or {}
        print(json.dumps({"model":m,"http":r.status_code,"secs":round(time.perf_counter()-t,2),
          "content":str(a)[:180],"error":str(err)[:220]},ensure_ascii=False),flush=True)
      except Exception as e:
        print(json.dumps({"model":m,"error":str(e)[:160],"seconds":round(time.perf_counter()-t,2)}),flush=True)
async def main():
    await asyncio.gather(*(test(m) for m in models))
asyncio.run(main()) 

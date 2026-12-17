"""Small paid-provider smoke tests: selected models only; never print credentials or content."""
import asyncio
import os
import time
import json
import httpx
from dotenv import load_dotenv
load_dotenv("/home/sirobo/VIOLA/.env")
KEY = os.getenv("AIOTOMASI_APIKEY") or os.getenv("ROUTER_API_KEY")
BASE = "http://127.0.0.1:3030/v1/chat/completions"
MODELS = (
    "ag/gemini-3.8-flash-low",
    "ag/gemini-3.8-flash-medium",
    "ag/gemini-3.8-flash-high",
    "VIOLA-CHAT",
)
async def run():
    if not KEY:
        raise RuntimeError("Missing API key")
    async with httpx.AsyncClient(timeout=httpx.Timeout(55.0, connect=5.0)) as c:
        for model in MODELS:
            start = time.monotonic()
            try:
                response = await c.post(BASE,
                    headers={"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"},
                    json={
                        "model": model,
                        "stream": False,
                        "messages": [{"role":"user", "content":"Reply with exactly OK."}],
                        "max_tokens": 48,
                    },
                )
                t = round(time.monotonic()-start, 2)
                try:
                    data = response.json()
                except ValueError:
                    data = {}
                text = (str((data.get("error") or {}).get("message", "")) if isinstance(data.get("error"),dict)
                  else str(data.get("error", "")))
                choices = data.get("choices") or []
                answer = (choices[0].get("message") or {}).get("content") if choices else None
                print("LIVE_MODEL", json.dumps({"model": model,"http":response.status_code,"duration_s":t,
                        "response_model":data.get("model"),"content_chars":len(answer or ""), "content_preview":str(answer or "")[:180],"error":text[:450]}),flush=True)
            except Exception as e:
                print("LIVE_MODEL",json.dumps({"model":model,"error_type":type(e).__name__,
                    "duration_s":round(time.monotonic()-start,2),"message":str(e)[:180]}),flush=True)
if __name__ == "__main__":
    asyncio.run(run())

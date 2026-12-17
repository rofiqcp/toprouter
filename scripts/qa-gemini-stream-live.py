import httpx, json
from dotenv import dotenv_values
key = dotenv_values("/home/sirobo/VIOLA/.env").get("AIOTOMASI_APIKEY")
with httpx.Client(timeout=20.0) as c:
    with c.stream("POST", "http://127.0.0.1:3030/v1/chat/completions",
            headers={"Authorization": "Bearer " + key},
            json={"model":"ag/gemini-3.5-flash-extra-low",
                  "messages":[{"role":"user","content":"Reply only OK."}],
                  "max_tokens":40,"stream":True}) as r:
        print("SSE_STATUS",r.status_code,"TYPE",r.headers.get("content-type"),flush=True)
        for i,line in enumerate(r.iter_lines()):
            if line.startswith("data:"):
                try:
                    j=json.loads(line[5:].strip())
                    ch=(j.get("choices") or [{}])[0]
                    delta=ch.get("delta") or {}
                    print("SSE_TEXT",json.dumps({"content":str(delta.get("content",""))[:160],
                            "finish":ch.get("finish_reason")}),flush=True)
                except Exception:
                    print("SSE_FINISH",flush=True)
            if i>30:break

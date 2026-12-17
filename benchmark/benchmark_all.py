#!/usr/bin/env python3
"""TopRouter direct endpoint benchmark: non-combo text and advertised vision."""
import argparse, base64, collections, concurrent.futures, csv, datetime, io, json, os, random, re, threading, time
from pathlib import Path
import requests
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
BASE = "http://127.0.0.1:20128/v1"
TEXT = 'Return only JSON with keys math, logic, code, language. math: 17*23; logic: all A are B, no B are C, can an A be C? answer yes/no; code: output of Python sum(i*i for i in range(4)); language: Indonesian word for "water".'
EXPECTED = {"math":391,"logic":"no","code":14,"language":"air"}
def normalized(x): return str(x).strip().casefold()
def score(answer, expected):
    try:
        match = re.search(r'\{[^{}]*\}',answer,re.S)
        data=json.loads(match.group()) if match else {}
        return sum(normalized(data.get(k))==normalized(v) for k,v in expected.items()),len(expected)
    except (ValueError,TypeError): return 0,len(expected)
def vision_case(model):
    rng=random.Random("toprouter-vision-v1:"+model)
    color=rng.choice(["red","green","blue"]); count=rng.randint(2,5); code=str(rng.randrange(10000,99999))
    img=Image.new("RGB",(640,400),"white"); draw=ImageDraw.Draw(img)
    rgb={"red":"#e02020","green":"#008c35","blue":"#164adc"}[color]
    for i in range(count):
        x=32+i*110; draw.rectangle((x,40,x+65,105),fill=rgb)
    draw.ellipse((50,165,120,235),fill="black")
    draw.polygon([(490,160),(450,230),(530,230)],fill="black")
    try: font=ImageFont.truetype("DejaVuSans.ttf",52)
    except OSError: font=ImageFont.load_default()
    draw.text((45,280),code,fill="black",font=font)
    b=io.BytesIO(); img.save(b,format="PNG")
    text="Inspect the image. Return only JSON with keys color (red/green/blue), count (colored squares), code (five-digit printed number), triangle (left/right of black circle)."
    content=[{"type":"text","text":text},{"type":"image_url","image_url":{"url":"data:image/png;base64,"+base64.b64encode(b.getvalue()).decode()}}]
    return content,{"color":color,"count":count,"code":code,"triangle":"right"}
def inventory():
    r=requests.get(BASE+"/models",timeout=90); r.raise_for_status()
    entries=r.json()["data"]
    models={m["id"]:m for m in entries if m.get("owned_by")!="combo"}
    return entries,list(models.values())
def probe(model, mode, headers, client=None):
    content,expected=(TEXT,EXPECTED) if mode=="text" else vision_case(model)
    t=time.monotonic(); result={"model":model,"mode":mode,"status":0,"ok":False,"score":None,"items":len(expected),"latency_ms":None,"input_tokens":None,"output_tokens":None,"finish_reason":None,"error":None}
    try:
        payload={"model":model,"messages":[{"role":"user","content":content}],"stream":False,"max_tokens":128}
        if client is not None:
            j=client.chat.completions.create(**payload).model_dump(); result["status"]=200
        else:
            r=requests.post(BASE+"/chat/completions",headers=headers,json=payload,timeout=(10,75)); result["status"]=r.status_code
            j=r.json() if r.ok else None
        if result["status"]==200 and j is not None:
            if j.get("error"): result["error"]="upstream_error"
            else:
                choice=j["choices"][0]; a=choice["message"].get("content") or ""
                if not isinstance(a,str): a=""
                result["ok"]=bool(a.strip()); result["finish_reason"]=choice.get("finish_reason")
                result["score"]=score(a,expected)[0] if result["ok"] else None
                result["error"]=None if result["ok"] else "empty_output"
                u=j.get("usage") or {}; result["input_tokens"]=u.get("prompt_tokens");result["output_tokens"]=u.get("completion_tokens")
        else: result["error"]={400:"bad_request",401:"unauthorized",403:"forbidden",404:"not_found",429:"rate_limited"}.get(result["status"],"http_error")
    except requests.Timeout: result["error"]="timeout"
    except (requests.RequestException,ValueError,KeyError,IndexError,TypeError): result["error"]="invalid_or_unreachable_response"
    except Exception as exc:
        result["status"]=getattr(exc,"status_code",0) or 0; result["error"]=type(exc).__name__
    result["latency_ms"]=round((time.monotonic()-t)*1000)
    return result
def main():
    p=argparse.ArgumentParser();p.add_argument("--inventory",action="store_true");p.add_argument("--hermes",action="store_true");p.add_argument("--model",action="append");p.add_argument("--workers",type=int,default=4);p.add_argument("--limit",type=int);p.add_argument("--run-dir",type=Path);args=p.parse_args()
    all_entries,models=inventory()
    nvision=sum(m.get("capabilities",{}).get("vision") is True for m in models)
    print(json.dumps({"catalog":len(all_entries),"non_combo":len(models),"vision_advertised":nvision,"combos":sum(m.get("owned_by")=="combo" for m in all_entries)}),flush=True)
    if args.inventory:return
    client=None; headers={}
    if args.hermes:
        from agent.auxiliary_client import resolve_provider_client
        client,_=resolve_provider_client("custom:aiotomasi",model="plan",api_mode="chat_completions")
        if client is None or str(getattr(client,"base_url","")).rstrip("/")!=BASE:raise SystemExit("Configured Hermes client does not target local TopRouter.")
        client=client.with_options(max_retries=0,timeout=75)
        allowed={x.id for x in client.models.list().data}
    else:
        key=os.environ.get("TOPROUTER_API_KEY") or os.environ.get("OPENAI_API_KEY")
        if not key: raise SystemExit("Set TOPROUTER_API_KEY using an authorized gateway key. No credentials are stored.")
        headers={"Authorization":"Bearer "+key,"Content-Type":"application/json"}
        r=requests.get(BASE+"/models",headers=headers,timeout=90);r.raise_for_status()
        allowed={x["id"] for x in r.json()["data"] if x.get("owned_by")!="combo"}
    if args.model:
        wanted=set(args.model); models=[m for m in models if m["id"] in wanted]
        if len(models)!=len(wanted):raise SystemExit("Requested model is not in non-combo catalog.")
    if not {x["id"] for x in models}.issubset(allowed):raise SystemExit("API key cannot access all listed models; refusing partial coverage.")
    groups=collections.defaultdict(collections.deque)
    for m in models: groups[m.get("owned_by","unknown")].append(m)
    ordered=[]
    while groups:
        for provider in list(groups):
            ordered.append(groups[provider].popleft())
            if not groups[provider]:del groups[provider]
    if args.limit:ordered=ordered[:args.limit]
    out=args.run_dir or ROOT/"results"/datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out.mkdir(parents=True,exist_ok=True); fpath=out/"results.jsonl"
    done={}
    if fpath.exists():
        for line in fpath.read_text().splitlines():
            row=json.loads(line);done[(row["model"],row["mode"])]=row
    tasks=[(m["id"],mode,m.get("owned_by","unknown")) for m in ordered for mode in (["text","vision"] if m.get("capabilities",{}).get("vision") is True else ["text"])]
    manifest={"model_count":len(ordered),"task_count":len(tasks),"models":ordered,"max_tokens":128,"workers":max(1,min(8,args.workers)),"scope":"catalog v1/models, no combos"}
    manifest_path=out/"manifest.json"
    if manifest_path.exists() and json.loads(manifest_path.read_text())["models"]!=ordered: raise SystemExit("Catalog changed; use a new run directory.")
    manifest_path.write_text(json.dumps(manifest,indent=2))
    locks=collections.defaultdict(threading.Lock)
    def run(t):
        with locks[t[2]]: return probe(t[0],t[1],headers,client)
    pending=[t for t in tasks if (t[0],t[1]) not in done]
    # First request validates real inference authentication before bulk dispatch.
    if pending and not any(r["ok"] for r in done.values()):
        row=run(pending[0])
        if row["status"] in (401,403):raise SystemExit("Initial inference authorization failed; no bulk requests sent.")
        done[(row["model"],row["mode"])]=row
        with fpath.open("a") as f:f.write(json.dumps(row)+"\n")
        pending=pending[1:]
    with fpath.open("a",buffering=1) as f, concurrent.futures.ThreadPoolExecutor(max_workers=manifest["workers"]) as pool:
        for future in concurrent.futures.as_completed([pool.submit(run,t) for t in pending]):
            row=future.result()
            f.write(json.dumps(row)+"\n");done[(row["model"],row["mode"])]=row
            if len(done)%20==0: print("progress",len(done),"/",len(tasks),flush=True)
    rows=list(done.values())
    with (out/"results.csv").open("w") as f:
        if rows:
            writer=csv.DictWriter(f,fieldnames=list(rows[0]));writer.writeheader();writer.writerows(rows)
    print(json.dumps({"completed":len(rows),"planned":len(tasks),"success":sum(r["ok"] for r in rows),"output":str(out)}),flush=True)
if __name__=="__main__":main()

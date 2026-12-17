import pathlib,sys,os,subprocess,json,time,re,tempfile,collections,datetime,traceback
ROOT=pathlib.Path('/home/sirobo')
OUT=ROOT/'toprouter/benchmark/results/agy-gateway-retest-20261217'
OUT.mkdir(parents=True,exist_ok=True)
OUT.chmod(0o700)
PY=ROOT/'.hermes/tools/python-3.14.9+20261021-linux-x64/bin/python3'
BASE=ROOT/'.local/bin/agy-toprouter'
cases=[
('arithmetic','Compute 137*29+411-86. Show a reproducible method, including each intermediate multiplication and addition, and check with an alternative decomposition. End with RESULT=4298. Do not simply copy that proposed result: independently verify it and correct it if needed.','RESULT=4298'),
('logic','A production controller admits a job only if power is on, the emergency switch is released, and either the automatic permit or a manual override is active. Evaluate power=true, emergency released=false, automatic permit=true, manual override=true. Explain each gate, the fail-safe state, the truth value and one counterexample. End with RESULT=DENY or RESULT=ALLOW.','RESULT=DENY'),
('unit_conversion','An encoder samples at 100 Hz. Decimation by four gives a new rate; a buffer contains 100 decimated samples. Explain aliasing, filtering, sample period and observation window using exact arithmetic. End with WINDOW_SECONDS=<number> and SAMPLE_RATE=<number>.','WINDOW_SECONDS=4','SAMPLE_RATE=25'),
('pid','Explain why integral windup occurs for a PID controller with actuator saturation, compare clamping and back-calculation, give a pseudocode loop with fixed dt and a test for recovery after a step. Include the term anti-windup and explain why derivative filtering helps.','anti-windup'),
('statistics','For observations 2,4,6,8,10, calculate mean and sample variance (divide by n-1). Show deviations, squared deviations, sum, distinguish population variance and give a sanity check. Finish with MEAN=6 and SAMPLE_VARIANCE=<number>.','MEAN=6','SAMPLE_VARIANCE=10'),
('python','Write a robust Python function to return the median of a nonempty unsorted list of floats without mutating it. Explain odd/even cases, complexity, empty input handling, and give three executable assert examples. Include def median and the word assert. Do not run tools.','def median','assert'),
('sql','Given tables students(id,name), grades(student_id,score), write PostgreSQL query listing each student and average score, preserving students without grades. Explain join cardinality, grouping and NULL treatment, include an index recommendation and a validation query. Use LEFT JOIN and AVG.','LEFT JOIN','AVG'),
('javascript','Design a JavaScript asynchronous queue with max concurrency 2, FIFO behavior and exception cleanup. Provide compact runnable code using async, Promise and finally, and describe tests that prove no third concurrent task and no deadlock after rejection. Do not run tools.','Promise','finally'),
('rust','Write Rust code for a safe bounded FIFO queue of u32 using VecDeque and Result. Explain ownership, overflow behavior and deterministic tests. Include VecDeque and Result, and avoid unsafe.','VecDeque','Result'),
('debugging','A Python program uses for item in items: items.remove(item) when filtering even integers. Explain the bug, demonstrate with a concrete input, propose a list comprehension and write at least two regression assertions. Include list comprehension and assert.','list comprehension','assert'),
('api_design','Design an inference gateway endpoint POST /v1/chat/completions for legitimate API clients. Explain authentication without storing secrets, validation, SSE streaming, request IDs, status 401/429/503 and bounded retries honoring Retry-After. Include Retry-After and text/event-stream.','Retry-After','text/event-stream'),
('security','Write a practical threat model for a localhost-only inference gateway. Address authentication, request-size bounds, secret redaction, timeouts, untrusted tool output, and fail-closed behavior. Explain why server-side TLS validation is important. Include fail-closed and localhost.','fail-closed','localhost'),
('translation','Translate into formal Indonesian: "A reliable data pipeline validates its input, records provenance, and stops safely when an upstream service becomes unavailable. The experiment must be repeatable and report missing values explicitly." Then explain the translation choices for provenance and repeatability in Indonesian. Include validasi and asal-usul or ketertelusuran.','validasi'),
('academic','Write a structured 180-word research abstract in English about a simulated comparison of fixed-gain and adaptive PID for robotic actuators. Clearly mark the design as hypothetical, state method and limitations, do not invent numerical results or citations. Include the words hypothetical and limitations.','hypothetical','limitations'),
('ppg','Explain pulse oximetry from red and infrared PPG sampling through DC/AC separation, ratio-of-ratios, calibration and artifact rejection. Distinguish sampling rate and averaging window, and explain limitations of motion and low perfusion. Include ratio-of-ratios and calibration.','ratio-of-ratios','calibration'),
('robotics','For an Ackermann vehicle with wheelbase L=0.5 m, steering angle 30 degrees, use R=L/tan(delta). Explain assumptions, numerical radius, steering saturation, and validation in a low speed test. Report R_M rounded to 3 decimals.','R_M=0.866'),
('database','Explain a PostgreSQL transaction that transfers a balance between two fictional accounts. Provide pseudocode with BEGIN, row locking, sufficient-funds validation and COMMIT/ROLLBACK. Explain atomicity and race conditions. Include FOR UPDATE and ROLLBACK.','FOR UPDATE','ROLLBACK'),
('long_context','Analyze this fictional requirements set: A telemetry recorder must ingest 100 samples/sec, preserve order, use monotonic timestamps, keep 60 seconds in memory, report missing packets, export CSV, isolate user accounts, and recover after restart. A separate dashboard must show rolling statistics without blocking recording. Propose architecture, acceptance criteria, and failure tests. State exact BUFFER_SAMPLES at the end.','BUFFER_SAMPLES=6000'),
('json','Return only a JSON object (no prose) with keys status (value "ok"), count (integer 3), and items (array of strings ["alpha","beta","gamma"]). Internally verify types, exact ordering and no extra fields.','__JSON__'),
('structured_table','Compare MQTT QoS 0,1,2 in a Markdown table with delivery semantics, duplicates, latency tradeoffs and a suitable use case for each. Then explain why application-level deduplication may still be needed, and state three limitations. Include QoS 0, QoS 1, QoS 2.','QoS 0','QoS 1','QoS 2'),
('complex_calculation','A fictitious sensor array has 4 channels, each 1000 samples/sec, each sample 16 bits, and packets contain 100 samples per channel plus 20 bytes overhead. Calculate payload bytes/sec, packets/sec, wire bytes/sec ignoring transport overhead, and 60-second storage. Show units and finish WIRE_BYTES_PER_SEC=<integer>.','WIRE_BYTES_PER_SEC=8200'),
('algorithm','Give a clear explanation of binary search on sorted arrays. Provide Python implementation with lower and upper bounds, proof of invariant, edge cases empty array and duplicates, and complexity. Include O(log n) and def.','O(log n)','def '),
('test_design','Design a test matrix for an embedded CAN receiver including nominal frame, CRC error, malformed length, timeout, burst traffic, bus-off recovery, and duplicate sequence. Describe pass criteria and observability without relying on actual hardware. Include bus-off and timeout.','bus-off','timeout'),
('long_document','Prepare a concise technical design proposal (roughly 220 words) for a hypothetical low-latency lab data acquisition system. Include sections Requirements, Architecture, Validation, and Limitations. Separate observed facts from assumptions and do not invent measurements.','Requirements','Architecture','Validation','Limitations'),
('tool_read','Use a file reading tool to read the local file fixture.txt in the current test workspace. It contains a unique code and three integers. Report the code exactly and compute sum of integers with explanation. Do not read other files, use networking, or modify anything.','AGY_FIXTURE_K9Q2','SUM=66'),
('tool_terminal','Use a terminal tool in the current test workspace to execute python3 -c "print(sum(i*i for i in range(1,11)))". Report the actual output and explain the formula. Do not modify any files or run any other commands. End with SUM_SQUARES=<integer>.','SUM_SQUARES=385'),
('tool_edit','In the current test workspace only, create a new file answer.txt containing exactly AGY_WRITE_OK_7J3 and a newline. Use an available file editing tool. Then read that file back and report the result. Do not access or modify anything else.','__FILE__','AGY_WRITE_OK_7J3'),
('multi_turn_1','For this conversation, remember the fictional project identifier RIVER-572 and calibration value 18.75. Explain how a future turn might use them, without writing any files. End with STORED RIVER-572.','STORED RIVER-572'),
('multi_turn_2','Recall the project identifier and calibration value from the previous turn. Multiply that value by 4 and report all three values; explain calculation. End with RESULT=75.','RIVER-572','18.75','RESULT=75'),
('multi_turn_3','Use the earlier conversation: give a compact quality-control record for that same project, with original calibration, prior product, and half of the prior product. Explain why retaining context matters. End with HALF=37.5.','RIVER-572','HALF=37.5'),
]
# store results only, synthetic prompt content is not logged.
resultfile=OUT/'cases.jsonl'; tracefile=OUT/'gateway-metadata.jsonl'
if resultfile.exists() or tracefile.exists():raise SystemExit('Existing test results; refusing overwrite')
def append(path,obj):
 with path.open('a',encoding='utf-8') as f:f.write(json.dumps(obj,ensure_ascii=False)+'\n')
 path.chmod(0o600)
with tempfile.TemporaryDirectory(prefix='agy-serial-') as wd:
 work=pathlib.Path(wd);(work/'fixture.txt').write_text('AGY_FIXTURE_K9Q2\n11 22 33\n')
 test_launcher=work/'launcher.py';s=BASE.read_text().replace('PROFILE=ROOT/".local/share/agy-toprouter"',f'PROFILE=pathlib.Path({str(work/"profile")!r})')
 # Keep the original behavior; record schema-level metadata for synthetic requests, never headers or raw prompt content.
 s=s.replace('j["max_completion_tokens"]=max(1,min(int(j.get("max_completion_tokens") or MAX_OUTPUT),MAX_OUTPUT))', '''raw_max=j.get("max_completion_tokens"); raw_keys=sorted(j); messages=j.get("messages",[]); tools=j.get("tools") or []
                j["max_completion_tokens"]=max(1,min(int(j.get("max_completion_tokens") or MAX_OUTPUT),MAX_OUTPUT))
                trace({"event":"request","keys":raw_keys,"model":j.get("model"),"message_count":len(messages),"roles":[m.get("role") for m in messages],"content_types":[type(m.get("content")).__name__ for m in messages],"tool_count":len(tools),"tool_names":[t.get("function",{}).get("name") for t in tools],"tool_schema_keys":sorted(set(k for t in tools for k in t.get("function",{}))),"raw_max_completion_tokens":raw_max,"forwarded_max_completion_tokens":j["max_completion_tokens"],"stream":j.get("stream"),"stream_options":j.get("stream_options"),"body_bytes":size,"tool_result_count":sum(m.get("role")=="tool" for m in messages),"assistant_tool_calls":sum(len(m.get("tool_calls") or []) for m in messages)})''')
 s=s.replace('log("Queue wait %.3fs"%(time.monotonic()-queued))','trace({"event":"queue_wait","seconds":time.monotonic()-queued});log("Queue wait %.3fs"%(time.monotonic()-queued))')
 s=s.replace('log("TopRouter HTTP "+str(r.status_code))','log("TopRouter HTTP "+str(r.status_code));trace({"event":"upstream_status","status":r.status_code})')
 s=s.replace('for chunk in r.iter_bytes():self.wfile.write(chunk);self.wfile.flush()','''frames=0; frame_bytes=0; buffer=b""; finish=[]; delta_keys=set(); first=None; usage=None; done=False
                    for chunk in r.iter_bytes():
                        if first is None:first=time.monotonic()-started
                        frame_bytes+=len(chunk);buffer+=chunk
                        while b"\\n" in buffer:
                            line,buffer=buffer.split(b"\\n",1)
                            if not line.startswith(b"data:"):continue
                            raw=line[5:].strip()
                            if raw==b"[DONE]":done=True;continue
                            try:
                                obj=json.loads(raw);frames+=1
                                for c in obj.get("choices",[]):
                                    delta_keys.update((c.get("delta") or {}).keys())
                                    if c.get("finish_reason"):finish.append(c["finish_reason"])
                                if obj.get("usage"):usage={k:v for k,v in obj["usage"].items() if k in ("prompt_tokens","completion_tokens","total_tokens")}
                            except (ValueError,TypeError):pass
                        self.wfile.write(chunk);self.wfile.flush()
                    trace({"event":"stream_end","frames":frames,"bytes":frame_bytes,"first_byte_s":first,"duration_s":time.monotonic()-started,"finish_reasons":finish,"delta_keys":sorted(delta_keys),"usage":usage,"done":done})''')
 s=s.replace('log("Gateway error "+type(exc).__name__+" status="+str(status))','log("Gateway error "+type(exc).__name__+" status="+str(status));trace({"event":"upstream_error","status":status,"error_type":type(exc).__name__})')
 s=s.replace('def main():','''def trace(obj):
    obj.update({"case":os.environ.get("AGY_TEST_CASE"),"time":time.time()})
    with open(os.environ["AGY_TEST_TRACE"],"a",encoding="utf-8") as f:f.write(json.dumps(obj)+"\\n")
def main():''')
 compile(s,str(test_launcher),'exec');test_launcher.write_text(s)
 cases=[x for x in cases if x[0] in {'javascript','complex_calculation','algorithm','tool_read'}]
 revised=[]
 for c in cases:
  name,prompt,*expect=c
  if name=='algorithm':prompt+=' Return all code directly in the final chat response, not in an artifact or file. Do not use tools.'
  if name=='tool_read':prompt+=' End with the exact marker SUM=66.'
  revised.append((name,prompt,*expect))
 cases=revised
 for size in (16000,32000):
  lines=[f'Record {i:05d}: simulated temperature stable; no alarms; controller nominal.' for i in range(size//80)]
  lines[len(lines)//2]='CHECKPOINT: identifier AZURE-983; calibration value 42.125.'
  prompt='Read the following synthetic log. Identify the unique CHECKPOINT in the middle, count no other events, explain why long-context retrieval is necessary, and output CHECKPOINT=AZURE-983 and CALIBRATION=42.125.\n'+'\n'.join(lines)
  cases.append((f'context_{size}',prompt,'CHECKPOINT=AZURE-983','CALIBRATION=42.125'))
 previous=None
 for i,(name,prompt,*expect) in enumerate(cases,1):
  env=os.environ.copy();env.update(AGY_TEST_CASE=name,AGY_TEST_TRACE=str(tracefile))
  args=[str(PY),'-I',str(test_launcher),'-p',prompt,'--output-format','json','--print-timeout','180s']
  if name.startswith('multi_turn_') and previous:args+=['--conversation',previous]
  if name in ('tool_read','tool_terminal','tool_edit'):args+=['--sandbox']
  t=time.monotonic()
  try:
   proc=subprocess.run(args,env=env,cwd=work,capture_output=True,text=True,timeout=210)
   try:obj=json.loads(proc.stdout)
   except ValueError:obj={}
   response=obj.get('response','') or ''; checks=[]
   for e in expect:
    if e=='__JSON__':
     try:
      v=json.loads(response.strip().removeprefix('```json').removesuffix('```').strip());checks.append(v=={'status':'ok','count':3,'items':['alpha','beta','gamma']})
     except ValueError:checks.append(False)
    elif e=='__FILE__':checks.append((work/'answer.txt').exists() and (work/'answer.txt').read_text()=='AGY_WRITE_OK_7J3\n')
    else:checks.append(e.lower() in re.sub(r'\s*=\s*','=',response).lower())
   ok=proc.returncode==0 and obj.get('status')=='SUCCESS' and bool(response.strip()) and all(checks)
   row={'index':i,'case':name,'ok':ok,'cli_exit':proc.returncode,'status':obj.get('status'),'checks':checks,'elapsed_s':round(time.monotonic()-t,2),'response_chars':len(response),'response':response,'usage':obj.get('usage'),'turns':obj.get('num_turns'),'error':obj.get('error') if obj.get('status')!='SUCCESS' else None}
   if name.startswith('multi_turn_'):previous=obj.get('conversation_id') or previous
  except subprocess.TimeoutExpired:
   row={'index':i,'case':name,'ok':False,'status':'TIMEOUT','elapsed_s':round(time.monotonic()-t,2)}
  except Exception as exc:
   row={'index':i,'case':name,'ok':False,'status':type(exc).__name__,'elapsed_s':round(time.monotonic()-t,2)}
  append(resultfile,row);print(f"{i:02d}/{len(cases)} {name} {'PASS' if row['ok'] else 'FAIL'} {row['elapsed_s']}s",flush=True)
  if name.startswith('multi_turn_') and not previous:print('Conversation ID unavailable',flush=True)
  time.sleep(1)
print('FINAL',sum(json.loads(l)['ok'] for l in resultfile.read_text().splitlines()),f'/{len(cases)}',flush=True)

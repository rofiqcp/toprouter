#!/usr/bin/env python3
"""TopRouter bridge to the pinned upstream EvalScope harness.
Only allowlisted datasets. Code grading runs reference tests in a fresh isolated container.
"""
import ast
import hashlib
import json
import math
import os
import pathlib
import secrets
import subprocess
import sys
import uuid

ALLOWED = {
    "gsm8k": {}, "mmlu_pro": {}, "gpqa_diamond": {}, "math_500": {}, "ifeval": {},
    "humaneval": {}, "mbpp": {},
    "bfcl_v3": {"subset_list": ["simple", "multiple", "parallel", "parallel_multiple"]},
    "needle_haystack": {"subset_list": ["english"], "extra_params": {
        "context_lengths_min": 4096, "context_lengths_max": 32768,
        "context_lengths_num_intervals": 3, "document_depth_percent_intervals": 3}},
    "longbench_v2": {"subset_list": ["short", "medium"]},
    "mmmu": {"subset_list": ["Biology", "Chemistry", "Physics", "Computer_Science", "Math", "Mechanical_Engineering"]},
}
CODE = {"humaneval", "mbpp"}
DOCKER_IMAGE = "python:3.11-slim"

def isolated_python(code, timeout):
    # The evaluated program has no mounted host files, no network, no credentials,
    # a read-only rootfs and resource limits. Never execute a generated program on host.
    name = "toprouter-eval-" + uuid.uuid4().hex
    sentinel = "TESTS_PASSED_" + secrets.token_hex(16)
    runner = """import contextlib,json,os,sys
p=json.load(sys.stdin)
try:
    with open(os.devnull,"w") as null, contextlib.redirect_stdout(null), contextlib.redirect_stderr(null):
        exec(compile(p["code"],"<benchmark>","exec"),{})
except BaseException:
    sys.exit(1)
print(p["sentinel"],flush=True)
"""
    cmd = ["docker", "run", "--rm", "--pull=never", "--name", name,
           "--network=none", "--read-only", "--tmpfs", "/tmp:rw,noexec,nosuid,size=16m",
           "--cap-drop=ALL", "--security-opt=no-new-privileges", "--pids-limit=48",
           "--memory=256m", "--memory-swap=256m", "--cpus=0.5",
           "--user=65534:65534", "--log-driver=none", "-i", DOCKER_IMAGE,
           "python", "-I", "-B", "-c", runner]
    # A bounded read avoids accepting a nonzero exit or a SystemExit(0) as success.
    try:
        completed = subprocess.run(cmd, input=json.dumps({"code": code, "sentinel": sentinel}),
                                   text=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                   timeout=max(12, int(timeout) + 8), check=False)
        if completed.returncode == 125:
            raise RuntimeError("Isolated Docker grader unavailable")
        return completed.returncode == 0 and completed.stdout.strip() == sentinel
    except subprocess.TimeoutExpired:
        return False
    finally:
        subprocess.run(["docker", "rm", "-f", name], stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, timeout=15, check=False)

def patch_code_grading():
    from evalscope.api.metric import Score
    from evalscope.benchmarks.humaneval.humaneval_adapter import HumanevalAdapter
    from evalscope.benchmarks.mbpp.mbpp_adapter import MBPPAdapter
    def human(self, original_prediction, filtered_prediction, reference, task_state):
        problem = task_state.metadata
        completion = filtered_prediction
        # Accept a full function (chat response) or the canonical completion suffix.
        try:
            tree = ast.parse(completion)
            full = any(isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and
                       n.name == problem["entry_point"] for n in tree.body)
        except SyntaxError:
            full = False
        program = (completion if full else problem["prompt"] + completion)
        program += "\n" + problem["test"] + "\ncheck(" + problem["entry_point"] + ")\n"
        passed = isolated_python(program, self.review_timeout)
        return Score(extracted_prediction=filtered_prediction, prediction=original_prediction,
                     value={"acc": passed}, main_score_name="acc",
                     metadata={"task_id": problem["task_id"], "grader": "docker-isolated-reference-tests"})
    def mbpp(self, original_prediction, filtered_prediction, reference, task_state):
        program = filtered_prediction + "\n" + "\n".join(task_state.metadata["test_list"])
        passed = isolated_python(program, self.review_timeout)
        return Score(extracted_prediction=filtered_prediction, prediction=original_prediction,
                     value={"acc": passed}, main_score_name="acc",
                     metadata={"task_id": task_state.metadata["task_id"], "grader": "docker-isolated-reference-tests"})
    HumanevalAdapter.match_score = human
    MBPPAdapter.match_score = mbpp

def result_payload(report, cfg):
    data = report.to_dict()
    score = report.score
    execution = data.get("execution_summary") or {}
    primary = data.get("primary_metric_identity")
    metrics = []
    for m in data.get("metrics", []):
        value = m.get("score")
        metrics.append({"identity":m.get("identity"), "num":m.get("num"), "numCorrect":m.get("num_correct"),
                        "score":value if isinstance(value,(float,int)) and math.isfinite(value) else None})
    local = pathlib.Path("/home/sirobo/benchmark/datasets-local") / cfg["dataset"] / "provenance.json"
    provenance = json.loads(local.read_text()) if local.is_file() else None
    return {"provenance":provenance,"dataset":cfg["dataset"],"metric":primary,"score":score if isinstance(score,(float,int)) and math.isfinite(score) else None,
            "num":report.num,"execution":execution,"metrics":metrics,"perf":data.get("perf_metrics"),
            "grader":"EvalScope + network-isolated reference tests" if cfg["dataset"] in CODE else "EvalScope native",
            "source": {"gsm8k":"openai/grade-school-math@3101c7d5072418e28b9008a6636bde82a006892c","humaneval":"openai/human-eval@b9453e8f1865df0a0057a1383767caa400acfbcf"}.get(cfg["dataset"],"pinned EvalScope adapter"), "seed":cfg["seed"],"sampleLimitPerSubset":cfg["samples"],
            "maxOutputTokens":cfg["maxOutputTokens"]}

def run():
    cfg = json.load(sys.stdin)
    dataset = cfg["dataset"]
    if dataset not in ALLOWED: raise ValueError("Dataset not allowlisted")
    if dataset in CODE:
        subprocess.run(["docker","image","inspect",DOCKER_IMAGE],stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL,check=True,timeout=15)
        patch_code_grading()
    if dataset == "ifeval":
        from evalscope.benchmarks.ifeval.ifeval_adapter import IFEvalAdapter
        original_record = IFEvalAdapter.record_to_sample
        def decode_ifeval(self, record):
            record = dict(record)
            record["kwargs"] = [json.loads(x) if isinstance(x, str) else x for x in record["kwargs"]]
            return original_record(self, record)
        IFEvalAdapter.record_to_sample = decode_ifeval
    args = dict(ALLOWED[dataset])
    # Pinned upstream public data, not a third-party mirror. Other adapters retain
    # their official EvalScope dataset source and cached snapshots.
    local = pathlib.Path("/home/sirobo/benchmark/datasets-local") / dataset
    if local.is_dir() and (dataset in {"gsm8k", "humaneval"} or (local / "provenance.json").is_file()):
        args["local_path"] = str(local)
        args["shuffle"] = True
        if dataset in {"mmmu", "needle_haystack"}:
            args["shuffle"] = False
        if dataset == "needle_haystack":
            tokenizer = pathlib.Path("/home/sirobo/benchmark/tokenizers/Qwen3-0.6B")
            if not (tokenizer / "provenance.json").is_file():
                raise RuntimeError("Pinned local tokenizer is unavailable")
            args["extra_params"] = {**args["extra_params"], "tokenizer_path": str(tokenizer)}
        from evalscope.api.benchmark import DefaultDataAdapter
        original_loader = DefaultDataAdapter.load_from_disk
        # This upstream revision defaults to the HF builder for local mirrors.
        # Explicitly use its native JSONL loader for our pinned official files.
        def load_official_jsonl(self, use_local_loader=False):
            return original_loader(self, use_local_loader=True)
        DefaultDataAdapter.load_from_disk = load_official_jsonl
    from evalscope.config import TaskConfig
    from evalscope.run import run_task
    from evalscope.report import Report
    # No separate LLM judge, and no host-code grading. Official rule-based adapters only.
    task = TaskConfig(model=cfg["model"], model_id="target",
        api_url=cfg["apiUrl"], api_key=cfg["apiKey"], eval_type="openai_api",
        datasets=[dataset], dataset_args={dataset:args},
        dataset_dir="/home/sirobo/benchmark/datasets", dataset_hub="modelscope",
        limit=cfg["samples"], repeats=1, eval_batch_size=cfg["concurrency"],
        seed=cfg["seed"], generation_config={"max_tokens":cfg["maxOutputTokens"],
          "temperature":0, "stream":False, "retries":1, "timeout":120},
        judge={"strategy":"rule"}, ignore_errors=True,
        work_dir=cfg["workDir"], no_timestamp=True, collect_perf=True,
        enable_progress_tracker=True, analysis_report=False)
    result = run_task(task)
    report = result.get(dataset)
    if not isinstance(report,Report): raise RuntimeError("EvalScope did not produce a structured report")
    print("TOPROUTER_EVAL_RESULT "+json.dumps(result_payload(report,cfg),ensure_ascii=False,default=str),flush=True)

if __name__ == "__main__":
    if len(sys.argv)>1 and sys.argv[1]=="--check-sandbox":
        assert isolated_python("assert 2+2==4",4)
        assert not isolated_python("assert 2+2==5",4)
        assert not isolated_python("raise SystemExit(0)",4)
        assert isolated_python("import socket\ntry:\n socket.create_connection(('1.1.1.1',443),1)\nexcept OSError:\n pass\nelse:\n raise AssertionError('network accessible')",4)
        print("Sandbox positive, negative, exit and network-isolation checks passed")
    else:
        run()

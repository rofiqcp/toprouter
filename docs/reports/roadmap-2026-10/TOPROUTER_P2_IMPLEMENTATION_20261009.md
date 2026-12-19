# TopRouter P2 Benchmark & Leaderboard — 2026-10-09

Project: /home/sirobo/toprouter
Dashboard: https://ai.otomasi.app/dashboard/all-models
Backend port 3030; frontend 20128; worker PM2 toprouter-model-worker.
New frontend build: .next-p2-benchmark-prod. Previous rollback build: .next-p1-secure-prod.
Private pre-P2 PostgreSQL snapshot: .p2-backups/toprouter-before-p2-2026-10-08T17-50-03-596Z.dump, permissions 0600.

## Delivered
1. Profile-specific controlled benchmark: latency (non-stream), streaming (TTFT/TPS), sequential stability, and minimal JSON-format conformance. Quality here is NOT a broad intelligence assessment.
2. Protected local gateway probe measures request E2E, streaming first content TTFT, token throughput/TPOT when usage provided, error classifications and estimated cost. Never saves response content, prompts or credentials in benchmark records.
3. Versioned PostgreSQL benchmark run, sample and aggregate tables. Prompts hashed SHA256 and profiles/version recorded. Atomic unique sample IDs prevent duplicates.
4. Balanced 0–100 score: reliability 40%, TTFT 20%, output TPS 20%, P95 latency 10%, cost 10%; alternate fastest/reliable/cheapest. Minimum 20 comparable attempts and 15 valid successes AND all weighted dimensions; unknown metrics remain N/A, unranked.
5. All Models Benchmark All action: repeats 5–50/model, model cap 12/job, max requests 200, max output 256, explicit paid-test confirmation, estimated USD budget warning. It is not an invoice-guaranteed USD cap if provider pricing is unknown.
6. One-at-a-time worker persists checkpoints; pause/resume/cancel survive browser close/worker restart. Interrupted paid request is not silently replayed.
7. Protected API POST /api/benchmark/probe, GET /api/benchmark/leaderboard, GET /api/benchmark/runs and existing POST /api/model-jobs with type benchmark-all. Leaderboard CSV export has formula-injection escaping.
8. Leaderboard: sorting, provider/model search, ranked-only, version/confidence/sample count, TTFT/TPS/P95/reliability/estimated cost, per-run detail drawer and CSV.
9. Combo benchmark recommendation (optional TOPROUTER_BENCHMARK_SHADOW=true) only if all candidates have enough comparable ranked data. Canary requires smart routing active, explicit benchmark canary flag, approved 1/5/25/100 cohort and valid group identifier. Production remains shadow and 0% canary.
10. P1 cooldown and P2.1 per-account health/retry budget mechanisms preserved.

## Tested
- Unit metrics/probe/score/database/routing/guardrail: 10/10.
- Worker synthetic fixture: two models times 5 requests, exactly 10, maxActive 1; pause, kill, restart, resume without duplicates.
- Combined P1/P2 Node regression 39/39 passed; Combo Vitest 11/11; existing isolated request-trace E2E rerun passes.
- PostgreSQL benchmark tables created and queried successfully, zero live paid-provider benchmark runs or samples.
- P1 All Models catalog retained: 2,340 models from 21 provider types.
- Production Playwright and regression screenshot results in private .qa-p2/playwright.

## Limits and next operator-controlled gates
- Full real paid-provider benchmark of three independent providers, three repetitions/runs and live canary soak NOT executed, because paid-testing budget and authorized model shortlist were not supplied.
- Sequential stability profile implemented, but concurrency 2/4 scientific goodput, per-token ITL with an actual tokenizer, richer multimodal / native Anthropic / Gemini / tool calling conformance and region/account-specific benchmark history are still pending.
- No live canary rollout or auto-rollback exercised. Do not change active routing flags without measured baseline, thresholds and a rollback plan.
- USD is estimated from rate cards and token usage; unmetered/unknown-charge providers have no guaranteed provider-billing cap. Enforce request and output token limits instead.
- No model receives a fabricated leaderboard score from Import All or single-ping Test All.
- Source committed locally, not pushed without explicit instruction.

Rollback: retain previous PM2 dump in .p2-backups and prior .next-p1-secure-prod frontend; preserve live PM2 secrets/DB credentials. Deployment script is one-shot.

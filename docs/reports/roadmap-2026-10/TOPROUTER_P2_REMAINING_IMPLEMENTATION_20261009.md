# TopRouter P2 Remaining Plan — Implementation Audit (2026-10-09)

Project: /home/sirobo/toprouter
Previous release: commit 60de3ddb, .next-p2-benchmark-prod, production at 20128/3030.

## Added and verified locally
- Explicit model shortlists for benchmark jobs. Model IDs must exist, be enabled, be kind llm. Different job options cannot silently reuse an active job.
- Stability benchmark concurrency 1, 2, 4, bounded total request count, batch timing and measured goodput (successful requests/sec and observed output tokens/sec). Durable PM2 worker checkpoints, pause, resume and crash recovery do not replay previously dispatched requests.
- Fixed objective task dataset with five versioned tasks (JSON x2, arithmetic, simple factual QA, string transformation), prompt SHA-256 plus seed and coverage gate. This is functional conformance, not an IQ test. Needs 20 samples, 15 valid responses, 5 distinct objective tasks for quality ranking.
- OpenAI Chat Completions and OpenAI Responses tested by the local gateway benchmark probes. Protocol fixture validator for OpenAI Chat, OpenAI Responses, Anthropic Messages, Gemini, tool calls, streaming SSE. Fixture results are explicitly *not* provider validation.
- Per-content-chunk ITL P50 labeled chunk-based, chunk count, metering provenance; no claiming tokenizer-exact ITL when no tokenizer is used.
- Benchmark version v2: retained old v1 database tables/rows; v2 scores and rankings only compare same protocol, concurrency, maximum output tokens, dataset version and profile. Immutable per-run history, score deltas, output goodput, per-sample metadata and run detail inspection.
- Admin-only protocol fixture and canary status endpoints; dashboard benchmark probe endpoint additionally requires a signed worker-only claim, not just an ordinary dashboard login.
- PostgreSQL-backed distributed canary circuit latch: compare canary and baseline rate of HTTP 408/429/502/503/504 and initial-response latency P95 over 15-minute window. Stop canary if 10+ observations show >=30% failures, or mature 20/20 cohort shows >5 percentage point rate regression, or header-arrival P95 >1.5x baseline. This observes HTTP/stream terminal status but measures initial response-header time, not full TTFT. Latch fails closed until operator resets; no automatic reactivation. Emergency kill switch: scripts/benchmark-canary-emergency-stop.cjs --stop.
- Production deployment remains shadow-only / canary 0%. No live canary routing enabled by this work.

## Test evidence
- P1/P2 Node regression: 49/49 passed with serialized test suite to avoid shared SQLite fixture races.
- Focused remaining P2 tests: 10/10 passed, including synthetic canary auto halt and persisted latch.
- Durable worker fixture 2 models x5 probes, 10 samples, max simulated concurrency 4, pause + restart + resume.
- Existing Combo Vitest 11/11 passed.
- Full frontend build, PostgreSQL backup, Playwright and production smoke status: see log files in /tmp/p2_complete_build.log, /tmp/p2_complete_backup.log, /tmp/p2_complete_playwright.log and one-shot cutover log. Do not report success without confirming actual exits.

## Outstanding external/enterprise acceptance
- Real paid benchmark spanning 3+ live providers and 3 independent runs remains unperformed due to absent authorized shortlist and monetary budget.
- Native Anthropic Messages and Gemini content live gateway benchmark (not synthetic contract parsing) remains unverified; no paid outbound probes for these formats were made.
- Multimodal (images, audio), meaningful tool-calling/complex code benchmark datasets, precise tokenizer ITL, provider-region/account-specific quota/billing APIs and reserved *provider-billed* USD budget are not fully implemented. USD caps here are estimated; actual billing depends on provider prices and usage.
- Real canary 1% -> 5% -> 25% -> 100% soak tests and comparison against observed provider errors/latency have not been authorized/performed. A synthetic canary guard test is not real canary validation.
- If provider returns no token usage or configured rates, numeric token TPS and estimated-cost fields remain unavailable and weighted score is unranked rather than fabricated.
- Do not merge different protocols/concurrency/output lengths or synthetic provider fixtures in a live model leaderboard. Do not use quality scores as generic LLM IQ.

## Security and operational instructions
- Keep PM2 live env and secrets unchanged on cutover.
- Keep NEXT_DIST_DIR=.next-p2-complete-prod standalone as the final build, previous .next-p2-benchmark-prod as rollback.
- Do not publish .qa-p2-complete screenshots or private PostgreSQL dumps; SQL and API key contents may be confidential.
- git push requires separate operator instruction; commits remain local.

## FINAL VERIFIED RELEASE — 2026-10-09
- Rilis production: .next-p2-complete-prod/standalone/custom-server.js, old .next-p2-benchmark-prod retained for rollback. Deployment exit 0, backed by a verified private 22.6 MB PostgreSQL pg_dump in .p2-backups.
- Production PM2 toprouter, toprouter-backend, toprouter-model-worker all online, gateway and public health HTTP 200; benchmark mode shadow, canary 0%.
- Node regressions 49/49, Combo Vitest 11/11, Request Trace E2E 18/18, ESLint 0 errors, worker synthetic fixture 2 models x 5 = 10 requests max concurrency 4, pause/restart/resume no replay.
- Playwright 28/28 screens HTTP 200, zero browser errors/overflow, 17/17 interactive checks including worker-only API 403, consent rejected 400, protocol fixture pass 6/6 and canary 0%. 37 private screenshots and result JSON in .qa-p2-complete/TopRouter_P2_Complete_QA_20261009.zip (mode 0600).
- PostgreSQL catalog 2340 models / 21 providers unchanged; benchmark run count 0, sample count 0, no benchmark jobs or active model jobs. No real billed inference requests were generated in this release.
- Actual benchmark across 3 independent live providers, native Anthropic/Gemini paid conformance, rigorous tokenizer-exact ITL, multimodal and an observed live canary ramp remain blocked by external cost/protocol/test consent and measurement needs. Do not equate synthetic fixtures with real provider verification.

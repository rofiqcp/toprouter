# TOPROUTER MASTER ROADMAP P1–P3
**Tanggal:** 2026-10-08 | **Status:** PLANNING ONLY — belum mengimplementasikan fitur baru di dokumen ini.

**Source:** \`/home/sirobo/toprouter\` (commit awal audit \`975153bc\`), \`/home/sirobo/toprouter/referensi/CATALOG.json\` (50/50 Git clone terbaca). Snapshot katalog 2026-10-08 07:47 UTC. Git references are local snapshots, not a fresh upstream update. Dilarang menyalin GPL/AGPL/LGPL code tanpa peninjauan lisensi, walaupun konsep/algoritme dan pengujiannya boleh digunakan sebagai inspirasi.

## 0. HASIL AUDIT STATUS

### Yang sudah selesai
- P0: six-stage sanitized request traces, trace inspector, bounded stream preview, auth restrictions.
- P1 observability: parent/group attempt correlation, dashboard Performance provider/model/account, TTFT/P50/P95/P99, estimated usage/cost, CSV.
- P2.0 security: enforced backend RPM limiter (per IP/key), Redis atomic counter, phased hash-only storage for new API keys; 9 existing keys still plaintext until operator rotates.
- P2.1 Intelligent Routing: circuit breaker and retry budget logic, latency scoring/account ranking, combo fallback scoring; production **TOPROUTER_SMART_ROUTING_MODE=shadow**, **TOPROUTER_RETRY_BUDGET_ENFORCE=false**.
- Playwright v3: QA on 20 desktop + 6 mobile views, fallback when provider list empty/503; 33 private screenshots at \`.qa-p21/\`, UI fixes committed as \`975153bc\`.

### Yang baru sebagian / belum terlaksana
| Area | Sudah tersedia | Gap |
|---|---|---|
| Combo | fallback, round-robin, fusion dan capacity adapter | no model-wide programmable automatic cooldown, countdown, half-open re-probe across combos |
| Provider health | account/model lock and in-process breaker | shared model-level distributed state; ensure one failed account doesn't quarantine healthy alternate accounts |
| Smart router | shadow recommendations, observed P95/TTFT | no statistically validated live active-mode/canary rollout or distributed breaker |
| Model tests | single ping/response status/latency; Test All saves checkpoints in kv | sequential loop **runs in browser**, no server job, no TTFT/TPOT/quality/repeatability/sampling confidence |
| Model catalog | provider-local Import All, static/custom/disabled model stores, local /v1/models | no global All Models snapshot, cross-provider discovery/provenance/lifecycle |
| Bulk actions | per-provider import / test / delete | no cross-provider background import/test/delete, permissions, atomic cancellation/recovery |
| Tracing | chat request six stages and bounded SSE preview | not all multimedia adapters, no precise outgoing SSE byte timeline, no OTLP |
| Costs/security | estimated costs, legacy key compatibility | provider-returned usage reconciliation, budgets/TPM per key, per-tenant RBAC and show-once migration for old keys |
| Ops | PM2 20128 frontend and 3030 backend, Redis and PostgreSQL | no dedicated persistent model-worker, job leasing, job history/restart recovery, full load/chaos soak benchmarks |

**Important correction:** Current \`src/app/(dashboard)/dashboard/providers/[id]/page.js\` and \`CompatibleModelsSection.js\` implement \`for (... await testOneModel ...)\` in React state and save each result to \`/api/models/test-state\`. This is **checkpoint persistence**, NOT a background worker; closing the browser stops the loop. \`sortModelIdsByTestResult\` sorts success then one latency sample, NOT a reproducible benchmark.

**Current source anchor paths:**
\`open-sse/services/combo.js\`, \`src/sse/services/auth.js\`, \`src/sse/services/intelligentRouting.js\`, \`src/app/(dashboard)/dashboard/combos/page.js\`, \`src/app/(dashboard)/dashboard/providers/[id]/page.js\`, \`src/app/(dashboard)/dashboard/providers/[id]/CompatibleModelsSection.js\`, \`src/app/api/models/test/ping.js\`, \`src/lib/db/repos/modelTestStateRepo.js\`, \`src/lib/db/repos/disabledModelsRepo.js\`, \`src/lib/db/repos/combosRepo.js\`, \`src/shared/components/Sidebar.js\`, \`src/lib/db/migrations/\`.

---

## P1 — FONDASI YANG LANGSUNG TERASA: COMBO AUTO-COOLDOWN + ALL MODELS + DURABLE JOBS
**Prioritas P1: wajib selesai dan diuji sebelum mengubah active routing.** Perkiraan awal: 2–3 sprint kecil (bukan janji tanggal).

1. **Global Auto-Cooldown Settings di tab Combos** — bagian "Model Failure Protection" tampil di atas daftar Combo:
   - Toggle Enable Auto-Cooldown (default OFF saat migrasi, enable manual setelah tes).
   - \`Cooldown Duration\` satuan detik, nilai awal **30 detik**, batas 5–3600 detik. Berlaku pada **semua model kandidat Combo**, bukan satu baris model saja; satu default global di Combos. Per-Combo override opsional di P2.
   - \`Consecutive Failure Threshold\`: default 2, pilihan 1–5; \`Request Timeout\` dan \`Stream Idle Timeout\` dapat disetel (nilai konservatif terpisah).
   - \`Honor Retry-After\`: true, dibatasi cap; \`Probe after cooldown\`: true. Konfigurasi divalidasi server side.
   - Badge di setiap Combo/model: Healthy, Suspect, Cooldown (MM:SS), Probe, Manual Disabled, Unknown; tampilkan \`lastErrorCategory\`, \`lastSuccess\`, tombol "Reset cooldown" terotorisasi.
   - Scope default: \`providerAlias + canonical modelId\` **shared across all Combos/capacity adapters** using that exact model. Manual Disable permanent != Auto-Cooldown expiring. Direct single-model route can be opted into shared cooldown later without silently changing current behavior.
   - **Acceptance:** setting 15s dan dua gagal 503 -> model dilewati di dua Combo yang berbeda, countdown terlihat dan setelah 15s satu probe bisa jalan; konfigurasi persisten/restart.

2. **Kesalahan diklasifikasikan sesuai sumber, bukan "HTTP 200 = sehat"**:
   - Kategori \`timeout-connect\`, \`timeout-first-byte\`, \`stream-idle\`, \`SSE error before response committed\`, \`429/quota\`, \`408\`, \`502/503/504\`, \`provider-empty-invalid-output\`, \`client-abort\`, \`400-invalid-request\`, \`401/403-auth\`.
   - Trigger cooldown kandidat model: timeout, 429, 408, 502/503/504, error SSE sebelum downstream commit (dengan bukti kegagalan upstream). 400 prompt invalid, cancel client, dan validation JSON tidak boleh dianggap model rusak.
   - **Key safety:** bila hanya satu akun provider gagal, coba akun sehat lain; naikkan ke cooldown model global ketika semua akun kandidat model gagal / ambang kegagalan agregat tercapai. Lock akun P2.1 tetap prioritas tersendiri.
   - Untuk streamed output, jika sudah ada byte/tokens terkirim ke client, **jangan replay otomatis** dan menggandakan tool-call/side effect.
   - **Acceptance:** tests untuk 429+Retry-After, 503, 200+error SSE, 200+empty, half-open success/failure, 400, cancel, partial SSE, 1 akun gagal tetapi akun lain sehat.

3. **Shared cooldown state Redis + PostgreSQL (bukan RAM saja)**:
   - \`model_route_health\` composite key \`providerAlias, canonicalModelId\`: \`status\`, \`failureStreak\`, \`reason\`, \`lastFailedAt\`, \`cooldownUntil\`, \`lastProbedAt\`, \`lastSuccessAt\`, \`probeLeaseUntil\`, version.
   - PostgreSQL sumber audit/persistensi; Redis hot-path TTL atomic state + lease (SET NX expiry/Lua); validasi UTC epochs. Model ID normalization/alias security.
   - Cache failures never silently re-enable a model prematurely; defined fail-open/fail-safe policy and metrics; avoid a database query for each token/SSE chunk.
   - **Acceptance:** restart PM2 di tengah cooldown tidak menghapus timer; dua worker hanya mengirim satu half-open probe; expiry works without browser; test atomic concurrency.

4. **Single routing policy untuk Combo Fallback, Round Robin, Fusion, Vision/Capacity**:
   - Sebelum memilih model, filter manual-disabled, active model cooldown, unsupported capability, account quota; lalu existing requested order or scored order. Fallback harus langsung pindah tanpa \`sleep\` panjang.
   - Round Robin melewatkan kandidat quarantined tanpa membuat indeks macet; Fusion mengecualikan panel unhealthy sebelum fan-out dan memakai quorum yang aman; judge juga harus dicek.
   - Bila semua kandidat cooldown, jangan kirim panggilan boros; return HTTP 503/429 + \`Retry-After\` minimum yang akurat + trace sebab.
   - **Acceptance:** E2E fallback 3 model, RR rotation, Fusion 2/3 healthy, semua cooldown, timer expiry, SSE disconnect.

5. **Dedicated durable job engine yang tidak bergantung pada browser**:
   - Proses PM2 baru \`toprouter-model-worker\` terpisah dari frontend/backend. **PostgreSQL is source of truth** for job status/items/checkpoints; atomic lease/heartbeat/requeue via \`FOR UPDATE SKIP LOCKED\`, or BullMQ+Redis execution with PostgreSQL durable state. Do not rely only on React state, in-memory Promises, browser \`setInterval\`, PM2 log, or ephemeral Redis queue.
   - Job states: \`queued, running, pausing, paused, cancelling, cancelled, completed, completed_with_errors, failed\`; ID UUID, owner, type, options snapshot, progress, startedAt/finishedAt, lastHeartbeat, attempts, costBudget, cancelRequested, artifact.
   - Items: \`queued/running/success/failed/skipped\`, duration, try number, provider/connection/model, reason. Idempotency keys and checkpoint per item.
   - Default **Test All globally sequential concurrency=1**, per user request; Import All may discover providers one-by-one (or worker-concurrency 2 optional). Respect provider request/RPM and budget.
   - **Acceptance:** start Test All 50 models, close browser, reload another device, job continues; restart worker/PM2 midway, no orphan \`running\` item; retry only unconfirmed items without duplicate writes/inference; cancel/continue/retry failed; worker CPU/RAM bounded.

6. **New tab "All Models" below Combos**:
   - Sidebar route \`/dashboard/all-models\` (immediately after Combos), consistent TopRouter design and mobile responsiveness.
   - Global virtualized/paginated table: provider, account count, model name/canonical ID, modality, capability, source (built-in/imported/remote), enabled/manual disabled/cooldown, latest test, latency/TTFT/TPS, benchmark grade/confidence, price, lastSeen.
   - Search, group by provider, filter state/modality/capabilities/free, sort by provider/model/health/score/latency/cost/last tested; export CSV sanitized.
   - Detail drawer: source and model mapping, per-account availability, logs, test results, cost/attempt history; no raw credentials.
   - **Acceptance:** 5,000–20,000 rows paginated/virtualized without freezing UI; mobile Playwright no overflow; only authorized roles can mutate.

7. **Import All — all connected providers, safely and resumably**:
   - User clicks Import All -> \`POST /api/model-jobs\` type \`import-all\`; response 202 + jobId. Server discovers each active provider's \`/models\` API with auth/protocol adapters, pagination/cursor where supported, timeouts and per-provider concurrency/backoff; unsupported providers reported \`unavailable/not-supported\` not falsely imported.
   - Model identity \`providerAlias + modelId + modality\`, with alias to avoid duplicate custom entries; preserve existing manual enable/disable/order/pricing/aliases; model-level lastSeen, source, changed hash.
   - Discovery != publish: imported registry does **not** automatically enable every new model on the public endpoint; preview -> operator applies selected policies/whitelist. Report added/updated/unchanged/unsupported/errors per provider.
   - Snapshot and diff previous/imported catalog; refresh and recover after browser is closed/worker restart.
   - **Acceptance:** 10+ providers with mixed OpenAI, Anthropic, Gemini, non-standard and rate-limited APIs; import twice = no duplicate models; partial failure is recoverable; running across browser close continues.

8. **Test All — quick health pass in All Models, asynchronous and one-by-one**:
   - \`test-all\` durable job; snapshot of selected provider/model rows at start, sequential test attempts, deterministic lightweight prompt if permitted, streaming/non-streaming capability aware and strict timeout.
   - Save \`lastTestAt, result, httpStatus, latencyMs, errorCategory, provider, account, model, attempt\`; browser shows job progress as \`n/total\`, ETA from observed rate, completed/passed/failed/skipped, optional pause/resume/cancel; SSE live progress + fallback polling on reconnect.
   - **Very important:** "Quick Test" proves basic endpoint accessibility and rudimentary output, **not full quality benchmark**; badges "Unverified" vs "Passed" vs "Failed", never mislabel one fast answer as "best".
   - Budget: request/token cap per batch, upper limit models, dry-run estimate, user approval for paid inference. Could use provider-advertised free model health endpoint without generation when allowed.
   - **Acceptance:** 50 models sequential \`maxActive=1\`, close browser and reopen, results persist, endpoint overload/crash recovers safely.

9. **Delete All with two explicit meanings, never silently erase built-in models**:
   - \`Clear Imported Models\` (soft-delete discovered imported entries, preserve static catalog and combo references), and \`Deactivate All Models\` (manual disable existing listed models, reversible), not one destructive ambiguous action.
   - Preview total impact, combos that reference targeted models, in-use jobs; confirmation with count and named scope; permission admin. Server-side batched transaction with audit and rollback/snapshot.
   - Cancels or reconciles pending jobs using model versions to avoid model rows resurrected by a concurrent Import All.
   - **Acceptance:** delete does not remove accounts/API keys, doesn't break native static catalog; no ghost models; undo/snapshot works; POST and DELETE CSRF/auth protected.

10. **P1 observability & release gates**:
   - TopRouter Trace displays model selection reasons, remaining cooldown, fallback chain, jobId/benchmarkRunId, counted attempts, provider HTTP/SSE status.
   - Stats dedicated to model health vs per-account failures; measured vs imputed. API \`GET /api/model-health\`, \`POST /api/model-health/{provider}/{model}/reset\`, jobs \`POST /api/model-jobs\`, \`GET /api/model-jobs/{id}\`, \`POST /api/model-jobs/{id}/cancel|pause|resume\`, \`GET /api/all-models\`.
   - Migrations add \`modelCatalog\`, \`modelRouteHealth\`, \`modelJobs\`, \`modelJobItems\`, \`modelJobEvents\`; indexes, retention, job dedup. No migration altering live API keys or existing combos.
   - Test matrix: auth 401/403, repeated failures, false 200, deadline/cancel, stream partial, concurrency, provider failure, PM2 restart, UI screenshots, performance baseline and rollback.
   - Shadow-only release first, scoped canary, only then enable cooldown enforcement in all combos; *never quietly flip production active smart routing*.

## P2 — BENCHMARK ILMIAH + LEADERBOARD + INTELLIGENT ROUTING AMAN
**P2 runs only after P1 jobs and catalog durable state function correctly.**

1. **Separate test profiles (avoid comparing unlike experiments)**:
   - \`Connectivity\`: existing ping quick test, 1 cheap response; not a real model quality score.
   - \`Latency Benchmark\`: fixed seeded prompts, controlled context/output length, at least 5 repeats per model (label *provisional*). Recommended 20+ samples for useful percentile trending, with 50+ for relatively more stable high-percentile inference.
   - \`Streaming Benchmark\`: gather client-observed TTFT, per-token time TPOT, inter-token latency ITL, output tokens/s, E2E p50/p95/p99. Native non-stream models measured separately.
   - \`Stability Benchmark\`: timed sequential and opt-in concurrency 1/2/4, bounded requests/tokens; 429 and 5xx per-run, success rate, throughput goodput under declared SLOs.
   - \`Quality Evaluation\`: separate labeled dataset tasks (basic factual QA, format-constrained JSON, tool-calling, programming, reasoning, image/audio where supported). Do not infer intelligence from latency or HTTP 200.
   - Each run logs test-suite version, prompt hash/seed, exact model ID, provider, capability, region, sample size, stream=true/false, max_output_tokens, environment/time, tokenizer or provider token source, observed cost, cache control, error bars/variance.

2. **Metrics, with definitions aligned to known benchmark tooling**:
   - TTFT = client send -> first streamed output timestamp; E2E latency = client send -> fully read/validated response.
   - TPOT = (E2E - TTFT) / max(output tokens - 1,1); for actual output tokens >1 only. ITL = time gaps between streamed output chunks/tokens, with token-chunk batching disclosed.
   - TPS = decoded output tokens / decode seconds; request throughput req/s; token throughput tok/s. Prefer upstream usage token count if reliable; separate observed approximations.
   - Reliability = successes/attempts, error rates by 408/429/5xx/timeout/stream-incomplete, with retries not hiding original failures.
   - Price = price per 1M input/output/cached tokens, **estimated** vs billed; cost per successful task.
   - Percentiles by homogeneous test profiles and recorded sample sizes; no comparing streaming/non-stream, 32-token prompts vs 2K-token prompts as if equivalent.
   - Bench inspiration: vLLM \`bench serve\` (TTFT/TPOT/ITL, latency percentiles); vLLM GuideLLM (rate profiles and goodput); lm-evaluation-harness (quality tasks).

3. **Sortable 0–100 Benchmark Score with transparent rubric**, default profile "Balanced" **not model IQ**:
   - \`Reliability 40%\` (success rate/timeout/429), \`TTFT 20%\`, \`decode tok/s or TPOT 20%\`, \`P95 E2E 10%\`, \`estimated cost 10%\`.
   - Each dimension normalized against public, configurable SLO within same model modality/capability/profile; missing metric => "N/A" and unranked/provisional, not zero latency or 100 score. Apply minimum samples and confidence gate; ideally 20 comparable timed samples for ranking.
   - Profile alternatives: \`Fastest\`, \`Cheapest\`, \`Most Reliable\`, \`Best Quality\` (quality always separate evidenced test suite). Show raw measures, weights, sample size, date, confidence, and testVersion next to score.
   - Sample: score 86.4/100 (Balanced, 20 samples, streaming, 256 input / 128 output); **not** a universal score for every workload.

4. **Benchmark Job queue** — All Models "Benchmark All" (separate from "Test All"), queued sequential by default with approved spend/time limits, task dataset fingerprints, warmup, dry-run cost estimate, and budget reservation/refund. Pause/restart cancel preserve jobs and per-model checkpoints.
5. **Leaderboard table & visual analysis** — rank models by active profile, score, measured TTFT/TPS/P95, success %, cost, modality and provider; show trend and diff against previous test version, sample confidence, export CSV/JSON, filter only-comparable.
6. **Smart Combo selection based on benchmark** — \`strategy=score/fastest/cheapest/reliable\` opt-in after enough samples; preserve manual ordered fallback, one model circuit/probe per common pool; capability-first, quota/rate/budget filters, hard cap on total attempts. Human-readable "why A not B".
7. **Real canary test before activating P2.1 scoring** — shadow vs selected routes across stable workloads, 1%->5%->25%->100% only if metrics and absolute guardrails pass. Rollback on 5xx/TFTT regression, budget overspend or stream errors; retain user pin/sticky where required.
8. **Dynamic health/pricing/quotas** — report model capabilities per provider, health by region/account (not one global "alive" flag), TTL and quota reset time; enable auto-reimport periodically only if explicitly scheduled. Alert on stale lastSeen/status.
9. **Protocol conformance benchmark** — fixed tests for OpenAI chat/responses, Anthropic Messages, Gemini, tool calls, structured JSON, streaming chunk framing, reasoning content/cached tokens. Exclude unsupported modalities without marking them failed.
10. **P2 release acceptance** — benchmark data versioned/reproducible, at least 3 independent repeated benchmark runs on 3+ providers, ranking changes explainable; one benchmark job survives PM2 crash and preserves budget; duplicate measurement jobs/idempotency protected; Playwright screenshots of sortable score and filtering.

## P3 — INDUSTRIAL/ENTERPRISE CLASS ENDPOINT & OBSERVABILITY

1. **Real per-key/user/team budgets**: tokens/minute TPM, RPM, daily/monthly USD quota, atomic spend reservation and rollback after provider errors; multi-tenant roles (Admin, Operator, Auditor, Read-only), full CRUD audit trail.
2. **Multimodal traces**: six stages and model health for images, videos, TTS, STT, embeddings, search, web fetch, async jobs and tool calls; no storage of binary/base64 payloads by default.
3. **Full telemetry bridge**: OpenTelemetry OTLP spans, Prometheus metrics, Grafana/Tempo/Jaeger sample deployment, trace sampling, PII redaction and indexed trace search.
4. **SSE stream observability**: first-byte, first-token, chunk gaps/stalls, partial response cancellation, upstream and downstream transformed output redacted preview, optional explicit approved replay with side-effect warning.
5. **Policy engine and routing DSL**: constraints by API key, capability, provider region, cost tier, health, workload; dry-run rules, diff and preview; tenant isolation, guardrails/PII content policies.
6. **Smart caching**: only safe deterministic requests, tenant-isolated cache keys and TTL, opt-in semantic cache with leak and staleness evaluation; bypass tool calls and mutation/volatile content.
7. **Anomaly alerts + auto recovery**: 429 rate spikes, 5xx provider outages, sudden latency/TPS regression, unexpected spend, API key abuse; alert channels, incident timeline, maintenance mode, re-enable probe status.
8. **High availability and performance**: separate dedicated Redis/PostgreSQL health, horizontally scaled stateless backend, distributed breaker, queue worker autoscaling with leases, production load testing 1/5/20/100 concurrent clients without expensive provider abuse. Bench 15–30 minute soak with CPU/RAM event-loop lag, DB indexed query plans and per-test cost budget.
9. **API key security migration**: one-time view and hash storage for every legacy key after coordinated rotation; CSRF protection, permissions, token scopes, expiration, IP allowlists, key usage timeline.
10. **Release confidence system**: PR preview, adapter fixture lab, contract tests, visual Playwright mobile/desktop screenshots and diffs, synthetic fault injection, golden test snapshots, chaos testing and documented rollback per release.

---

## EXISTING REPOSITORY REFERENCES — SELECTED AFTER AUDITING ALL 50 CLONES

**Highest relevance and file-level anchors (read/reference algorithms and tests; do not wholesale copy source):**
1. \`tbphp--gpt-load/internal/gateway/model_cooldown_test.go\`, \`internal/control/model_cooldown.go\`, \`internal/control/catalog_sync.go\`, \`internal/gateway/retry_budget_test.go\` — explicit cooldown and model discovery/retry tests (**MIT**).
2. \`looplj--axonhub/internal/server/orchestrator/model_circuit_breaker.go\`, \`internal/server/orchestrator/load-balancing.md\`, \`internal/server/biz/catalog.go\`, \`internal/server/scheduler/scheduler.go\` — single probe lease, scheduling and routing quality (**Apache-2.0**).
3. \`maximhq--bifrost/core/schemas/modelcatalog.go\`, \`ui/app/workspace/model-catalog/views/modelCatalogTable.tsx\`, \`docs/benchmarking/run-your-own-benchmarks.mdx\` — global model catalog and benchmark UX (**Apache-2.0**; confirm enterprise-only features are excluded).
4. \`Portkey-AI--gateway/src/handlers/retryHandler.ts\`, \`cookbook/getting-started/resilient-loadbalancing-with-failure-mitigating-fallbacks.md\` — failover/retry constraints (**MIT**).
5. \`QuantumNous--new-api/web/src/features/channels/hooks/use-channel-model-discovery.ts\`, \`web/src/features/system-settings/request-policies/channel-health-section.tsx\`, \`web/src/features/usage-logs\` — model import/management and error dashboards (**AGPL-3.0**: concepts only until license review).
6. \`OctaFuse--octafuse-gateway/packages/proxy/src/services/provider-circuit-breaker.ts\`, \`user-model-circuit-breaker.ts\`, \`packages/proxy/src/services/catalog-discovery.ts\` — backoff and discovery (**AGPL-3.0**: concepts only).
7. \`ferro-labs--ai-gateway/internal/strategies/loadbalance.go\`, \`models/catalog.go\`, \`models/catalog_bench_test.go\` — latency-aware model catalog and routing (**Apache-2.0**).
8. \`higress-group--higress/plugins/wasm-go/extensions/ai-proxy/test/cooldown.go\` and \`ai-proxy/provider/retry.go\` — gateway robustness (**Apache-2.0**).
9. \`apache--apisix/t/plugin/ai-proxy-multi-domain-healthcheck-repro.t\`, \`t/plugin/ai-proxy-multi-retry.t\` — gateway failure and balancer regression tests (**Apache-2.0**).
10. \`bricks-cloud--BricksLLM\` — token/customer cost enforcement and API key quota architecture (**MIT**, validate current subtree modules before adopting code).

**Other 40 local repos:** The catalog is not useless; groups cover alternative auth/key pooling, protocol translations, quota integration and fast routing. They are lower priority for the specific cooldown/import/test/bulk-worker project. Re-audit any upstream source changes before importing and always run a license scan. Do not add fifty dependencies or clone duplicate functionality into the production runtime.

**Additional targeted benchmark references to consider (not in the 50 local clone snapshot):**
- vLLM benchmark serving: https://github.com/vllm-project/vllm/blob/main/docs/benchmarking/cli.md — TTFT, TPOT, ITL and measured throughput.
- GuideLLM: https://github.com/vllm-project/guidellm — synthetic repeatable request rates, concurrency, SLO.
- LM Evaluation Harness: https://github.com/EleutherAI/lm-evaluation-harness — actual repeatable quality datasets rather than one latency ping.
- Benchmark fixtures should be vendored/configured in a separate research/test directory with version pins if implemented later, not installed into production gateway by default.

## API AND STORAGE CONTRACT (PROPOSED, NOT EXISTING)

**Routes:** \`GET /api/all-models?limit=50&cursor=&provider=&sort=\`, \`POST /api/model-jobs {type:import-all|test-all|benchmark-all|delete-all, scope, options, idempotencyKey}\`, \`GET /api/model-jobs\`, \`GET /api/model-jobs/:id\`, \`POST /api/model-jobs/:id/{pause|resume|cancel}\`, \`GET /api/model-jobs/:id/events\`, \`GET /api/model-health\`, \`PATCH /api/settings {comboModelCooldownPolicy: {...}}\`, \`POST /api/model-health/reset\`.

**Database tables:** \`model_catalog\` (unique providerAlias+canonicalModelId+kind, source, enabledManual, lastSeen), \`model_cooldown\` (key, state, until, reason, failureCount, leaseUntil), \`model_jobs\` (jobId, type, state, owner, idempotencyKey, optionsSnapshot, counts, leaseOwner/Expires, progress, costBudget), \`model_job_items\` (jobId+itemKey unique, state, tries, result, duration, metering), \`model_benchmark_runs\` (test suite version/profile/time/seed), \`model_benchmark_samples\` (raw metric records), \`model_benchmark_aggregate\` (sortable scored metrics). These should be actual indexed/atomic migrations; do not put all job item rows into one \`kv\` JSON blob.

**Background:** PM2 \`toprouter-model-worker\` active alongside \`toprouter\`/ \`toprouter-backend\`, with DB-backed persistent leases and heartbeat. Redis can cache progress, not replace durable results. Long operations must not run inside Next request lifecycle.

**Security:** local dashboard auth/roles, CSRF and idempotency protection for mutations, no key values in job logs, safe CSV escaping, explicit pay-per-token probe budget and deletion confirmation, per-account provider limit integration.

## EXECUTION ORDER, DELIVERY BOUNDARIES, AND GO/NO-GO

1. **P1A** schema migrations + model-health state + cooldown configuration + tests on a staging DB; no routing changes in production while validating.
2. **P1B** worker and job persistence, import all and All Models page, server API auth, deletion UX, Playwright 20 desktop/mobile screenshots.
3. **P1C** sequential Test All and recovery tests, fault injection, quota budget, shared cooldown filters for Combo strategies, canary/rollback.
4. **P2A** benchmark profile instrumentation + dataset snapshots + durable benchmark jobs.
5. **P2B** score, confidence, leaderboard and optional canary smart routing with measured guardrails.
6. **P3** multimodal traces, enterprise quota/RBAC, OTLP, long-running load/chaos resilience.

**Mandatory acceptance for P1:** 2 failing combo models rotate to healthy model; configured 15-second model quarantine expires; single half-open probe only; independent healthy account unaffected; 50-model job continues after browser close and after worker restart; import second time no duplicates; Delete All leaves built-ins and existing credentials unchanged; 5,000-row page smooth on desktop/mobile; production 20128/3030 health=200 and unauthorized APIs=401/403 after release; 0 Playwright page errors; config default opt-in until operator turns on.

**Mandatory acceptance for P2:** reproducible same-workload benchmark run with TTFT/TPOT/P95/throughput/success/cost and testVersion, transparent score, no comparing incomplete/unsupported candidates as "best", no uncontrolled paid tests, previous ordering/selection preserved until canary passes.

**Planning-only audit:** This document changes no runtime feature, PM2 service, provider key, combo, or database. Source references audited from local snapshot; final implementation must be independently built, tested and deployed.

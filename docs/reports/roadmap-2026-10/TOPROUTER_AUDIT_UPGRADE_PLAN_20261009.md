# TOPROUTER — AUDIT FRONTEND/BACKEND DAN MASTER PLAN UPGRADE
Tanggal audit: 2026-10-09 | Host: sirobo
Source: /home/sirobo/toprouter | Commit audit: 26aef3d8
Scope: pemeriksaan READ-ONLY, tidak mengubah service, provider, database atau source program.
Catatan: label C = direproduksi dalam test; S = dikonfirmasi dari kode; O = failure produksi; R = risiko yang perlu integration test. Tidak mungkin menjamin semua bug sudah ditemukan.

## 1. Baseline audit
- 50 repo Git di referensi/CATALOG.json (snapshot 8 Oktober): 23 gateway, 19 router/key pool, 6 protocol adapter, 2 observability/infrastructure. License catalog: MIT 27, Apache-2.0 15, AGPL-3.0 4, LGPL-3.0 2, GPL-3.0 2.
- Next frontend, Express backend, dan model-worker PM2 seluruhnya online. Public /api/health HTTP 200. Repository clean di awal audit, main 125 commit di depan origin/main.
- Struktur sekitar 30 halaman, 180 route API, 430 berkas server/proxy JS. Node regression 61/61, Combo Vitest 11/11.
- Full ESLint: 110 error dan 222 warning; rule error: react-hooks/set-state-in-effect 67, react-hooks/immutability 33, react-hooks/purity 5, react/no-unescaped-entities 2, react-hooks/refs 2, no-require-imports 1. Bukan berarti ada 110 bug runtime.
- Playwright: 28/28 halaman HTTP 200 tanpa browser error atau overflow. Satu assertion Basic Chat false-positive; audit lanjutan menemukan kiro/claude-haiku-4.5 tampil normal, model picker bekerja. Jangan perlakukan Basic Chat sebagai bug terbukti.
- Real Import All sebelumnya: 68 akun diproses, 50 berhasil, 18 gagal (400 x4; 401 x2; 404 x8; kosong x4), 2943 listing dari akun sukses dan 2347 ID model unik.

## 2. BUG YANG BENAR-BENAR DIREPRODUKSI
| ID | Prioritas | Bug & bukti | Fix yang diperlukan |
|---|---|---|---|
| B01 | P0 | Dua createJob paralel jenis berbeda (import-all dan deactivate-all) sama-sama queued; Promise.all isolated SQLite sukses dua-duanya. modelJobs.js 38-63. Indeks di modelControl.js hanya unik per jenis job. | Global mutation lock/atomic claim PostgreSQL dan partial unique index across ALL mutating types, 409 conflict. Uji 100 simultaneous submissions. |
| B02 | P0 | createJob test-all dengan maxModels=10000, maxRequests=1, maxEstimatedUsd=0 menyimpan opsi hanya maxModels dan allowPaid; server tidak enforce paid request/biaya hard limit. modelJobs.js 6-35; model-worker.mjs 145-154. | Wajib request/token cap dan estimasi biaya runtime per job, policy unpriced models, reservasi per-batch dan audit billing. Uji 1 maxRequests = <=1 dispatch. |
| B03 | P1 | jobAction resume pada job queued mengembalikan job berstatus queued tanpa error/transisi. modelJobs.js 87-95; API model-jobs/[id] dapat menanggapi sukses untuk noop. | Enforce transition matrix; return 409 untuk invalid state, 404 jika tidak ada job; cover Pause/Cancel/Resume in tests. |
| B04 | P1 | Playwright produksi: setelah preflight mengestimasi 5 request, mengubah jumlah model 1 ke 2 membuat planned 10 tetapi preflight tetap 5. page.js All Models. | Invalidate cached estimate whenever ANY protocol/profile/models/repeats/length/seed/budget changes; fingerprint server selection; require fresh preflight to start paid benchmark. |
| B05 | P1 | Test All per-provider masih menjalankan loop await di browser: providers/[id]/page.js 1258-1315 dan CompatibleModelsSection.js 127-174. Close tab menghentikan sisa loop. | Unify with durable model-worker Test All jobs, per-provider selection, persist status/progress/resume across tabs, test close/reopen mid-run. |

## 3. AUDIT KODE DAN FAILURE OPERASIONAL (tidak semua direproduksi)
| ID | Level | Temuan | Tindakan + acceptance |
|---|---|---|---|
| B06 | P1/O | 18 akun provider bermasalah saat Import All (4 x400,2 x401,8 x404,4 empty). | Diagnosa per-account auth/endpoint/config; provider adapters and status Not Supported vs Auth Failed vs Rate-Limited; jangan buat sukses palsu. |
| B07 | P1/S | Maintenance scheduler menggeser nextatms sebelum createJob, modelMaintenance.js 26-34 dan worker main 235-246. Jika enqueue gagal, jadwal bisa hilang satu interval. | Outbox/atomic scheduling, rollback klaim saat insert error; inject failure. |
| B08 | P1/S | All Models polling /api/all-models + /api/model-jobs setiap 3500ms tanpa AbortController / out-of-order response guard, page.js 17-25. | SSE/job events + polling backoff, visibility pause, cancellation request, last-query guard; delayed response E2E. |
| B09 | P1/S | Maintenance toggle memakai React draft state sebagai server state; cancel Save atau HTTP error bisa menyisakan UI tak sesuai backend, page.js 26-44. | Pending/draft/saved separation, explicit dirty indicator, revert rejected edit. |
| B10 | P1/S | getJob details hanya 200 item (modelJobs.js 69), belum ada pagination/filter; Test All 2000 models tidak bisa inspect lengkap. | Cursor paging, status provider/error filter, CSV, virtualized table, 10k rows load test. |
| B11 | P1/S | Endpoint upstream /api/providers/[id]/models fetch tanpa AbortSignal.timeout pada beberapa resolver. | Consistent per-provider abort, quota controls, timeout taxonomy, caching; fake upstream infinite hang test. |
| B12 | P1/R | Jika worker crash setelah paid test dikirim, job item running jadi failed tetapi lasttest di modelcatalog bisa tetap Not tested. Replay secara default memang harus dihindari. | Status khusus uncertain/in-flight-crash; manual authorized retry, SIGKILL mid-response integration test. |
| B13 | P1/S | Delete All imported melakukan DELETE langsung tanpa snapshot/undo. | Soft-delete/versioned snapshot, preview Combo references, audit trail and restore. |
| B14 | P1/S | 110 ESLint errors: highest concentration in CLI Tools cards, MITM, Proxy Pools, provider detail, Usage topology. | React hooks correctness refactor one screen at a time, no blind eslint --fix; visual/unit regression CI. |
| B15 | P2/S | Health endpoint hanya menjawab ok, belum memeriksa DB, Redis, worker, backlog, auth guard. | Separate public liveness and private readiness, dependency health and worker heartbeat. |
| B16 | P2/S | benchmarkRunDetails merekalkulasi samples sementara immutable summary menyimpan provenance/goodput/scoreDelta di modelbenchmarkhistory (benchmarkRepo.js 143-152). | UI detail membaca immutable summary plus current sample audit; cross-check CSV. |
| B17 | P2/R | Distributed cooldown, active routing/canary dan outcome nyata belum teruji menyeluruh; saat ini shadow dan 0% canary. | Redis+PG atomic half-open lease, rollout baseline 1/5/25%, automatic circuit stop and explicit rollback. |
| B18 | P2/R | Native Anthropic/Gemini SSE streaming dan multimodal quality, per-provider billed cost, tokenizer-exact ITL belum diverifikasi live. | Protokol conformance test + sandbox approved accounts and budget, usage ledger, labeled benchmark datasets. |
| B19 | P2/S | Catalog tidak sepenuhnya memodelkan per-account verified model support, source hash/version, alias lineage, three-state capability. | Unified canonical model registry, lifecycle/diff and provenance. |
| B20 | P2/S | Full typed trace/OTLP observability multimedia belum selengkap chat path. | Shared protocol lifecycle, safe trace spans, binary content excluded, Prometheus/OTLP. |
| B21 | P2/R | Legacy plaintext API keys masih didukung sampai diputar; route guard sentral aman secara default (src/dashboardGuard.js 238-244). | Zero raw key listing, key rotation/show-once migration, scopes and revocation, authenticated regression. |

## 4. ROADMAP PRIORITAS DAN TES PENERIMAAN
### P0 — Correctness and cost safety (harus lebih dulu)
1. Mutating-job singleton atomik lintas jenis job, migration PostgreSQL, chaos parallel 100x, reject HTTP 409, rollback non-destructive.
2. Paid Test All request cap + token caps + max parallel + budget reservation; unknown provider cost fails closed/explicit override; crash never auto-resends paid requests.
3. Strict state machine error responses/monotonic counts, cancel and lease behavior, no overlapping Import vs Delete/Deactivate/Test.
4. Signed migration + pg_dump backup, shadow mode retained; automated CI gates.

### P1 — Functional frontend/backend bugs and usability
1. Replace both browser-bound Test All loops on individual provider pages with server-managed model-worker jobs.
2. Fix stale benchmark estimate, stale async search result, cross-tab mutation state, add refreshing status and last sync time.
3. Save per-account import diagnostics and investigate all 18 failed provider accounts, preserving accurate failures.
4. Atomic scheduled refresh/queue, job detail paging/errors/status, retryable metadata discovery with provider-specific backoff.
5. Safe Delete All with preview, snapshot, undo; preserve referenced Combo models and account credentials.
6. Refactor React hooks offenders (CLI tools, MITM, proxy pools, usage) with Playwright desktop/mobile, accessibility and slow-network probes.

### P2 — Robust intelligent gateway
1. Distributed circuit breaker / model+account cooldown across providers and combos; half-open probe one-per-model; shared bounded retry and cost budgets.
2. Real scored benchmarking with homogeneous prompt seeds, sample confidence, per-mode scores and provider billed-vs-estimated ledger.
3. Per-key/tenant RPM, TPM, concurrency and budget quotas, distributed atomic reservations/refunds and reconciliation.
4. Shadow scoring -> explicit canary rollout (1/5/25%) -> active only when p95/errors improve; no double replay of streams/tools.
5. Full protocol adapters and traced observability for SSE, audio, image, video, embedding, search, tools; OTLP/Prometheus, retention and access controls.
6. Operational readiness, worker heartbeat, reconciliation and SLO alerting.

### P3 — Advanced features
1. Visual policy/routing rule builder and dry-run explanation; weighted latency/cost/capability/region/account.
2. Side-by-side model playground/verified benchmark score, reproducible manual replay, safe dry-run comparison.
3. Opt-in tenant-isolated semantic cache + deterministic cache with guard for PII, tools and mutation requests.
4. Guardrails, attachment scanning and credentials/PII redaction with audited allowlisted provider plugins.
5. Enterprise RBAC, HA model-worker failover, deployment manifests and automated disaster recovery drills.
6. Generated SDK and protocol conformance packs, full long-lived Prometheus dashboards and alerting.

## 5. REFERENSI PRIORITAS (local clone, file path diverifikasi)
- GPT-Load: referensi/tbphp--gpt-load/internal/gateway/retry_budget_test.go, target_health_test.go, client_model_budget_test.go.
- AxonHub: referensi/looplj--axonhub/internal/tracing/tracing.go, internal/contexts/trace.go.
- Portkey: referensi/Portkey-AI--gateway/src/handlers/retryHandler.ts dan src/services/conditionalRouter.ts.
- Bifrost: referensi/maximhq--bifrost/core/schemas/trace.go dan core/internal/llmtests.
- New API: referensi/QuantumNous--new-api/service/billing.go, image_billing.go, task_billing.go (AGPL).
- OctaFuse: referensi/OctaFuse--octafuse-gateway/docs/developers/reference/streaming-billing.md, budget-audit-logs.md (AGPL).
- Sub2API: referensi/Wei-Shaw--sub2api/backend/internal/repository/account_repo_ratelimit_cas_integration_test.go (LGPL).
- APISIX: referensi/apache--apisix/t/plugin/, docs/en/latest/plugins/limit-req.md.
- Higress: referensi/higress-group--higress/plugins/wasm-go/extensions/ai-context-limit/.
- CLIProxyAPI: referensi/router-for-me--CLIProxyAPI/internal/runtime/executor/, in_flight_contract_test.go.
- Claude Code Router: referensi/musistudio--claude-code-router/packages/core/src/observability/route-trace.ts.
- Inference Gateway: referensi/inference-gateway--inference-gateway/tests/tracing_test.go.

## 6. BUKTI LULUS DAN BATASAN AUDIT
- 61/61 regression Node and 11/11 Combo pass; 28/28 Playwright page checks HTTP 200, no browser errors/overflow.
- One Basic Chat screenshot heuristic was a false-positive, validated by focused browser selecting model kiro/claude-haiku-4.5.
- 110 ESLint errors have not been interpreted as 110 independently reproduced runtime failures.
- No paid inference or destructive production DB/PM2 action in this audit.
- No guarantee every API/provider is bug-free. 50 clones are local snapshots and not confirmed latest upstream. OSS/enterprise feature split and licenses require review; do not copy GPL/AGPL/LGPL into TopRouter without legal/compatibility evaluation.

## APPENDIX: Inventory of all 50 local reference repositories
All references were enumerated from CATALOG.json and checked for local .git presence (read-only); not all codebases were executed. License metadata is as cataloged on 2026-10-08.

| # | Repo | Category | License | Git clone local |
|---:|---|---|---|---|
| 1 | decolua/9router | Gateway / multi-provider | MIT | yes |
| 2 | lcrsx/omniroute | Gateway / multi-provider | MIT | yes |
| 3 | Portkey-AI/gateway | Gateway / multi-provider | MIT | yes |
| 4 | maximhq/bifrost | Gateway / multi-provider | Apache-2.0 | yes |
| 5 | QuantumNous/new-api | Gateway / multi-provider | AGPL-3.0 | yes |
| 6 | songquanpeng/one-api | Gateway / multi-provider | MIT | yes |
| 7 | coaidev/coai | Gateway / multi-provider | Apache-2.0 | yes |
| 8 | looplj/axonhub | Gateway / multi-provider | Apache-2.0 | yes |
| 9 | mozilla-ai/otari | Gateway / multi-provider | Apache-2.0 | yes |
| 10 | ENTERPILOT/GoModel | Gateway / multi-provider | MIT | yes |
| 11 | LeenHawk/gproxy | Gateway / multi-provider | AGPL-3.0 | yes |
| 12 | OctaFuse/octafuse-gateway | Gateway / multi-provider | AGPL-3.0 | yes |
| 13 | api7/aisix | Gateway / multi-provider | Apache-2.0 | yes |
| 14 | bricks-cloud/BricksLLM | Gateway / multi-provider | MIT | yes |
| 15 | APIParkLab/APIPark | Gateway / multi-provider | Apache-2.0 | yes |
| 16 | inference-gateway/inference-gateway | Gateway / multi-provider | Apache-2.0 | yes |
| 17 | ferro-labs/ai-gateway | Gateway / multi-provider | Apache-2.0 | yes |
| 18 | smg-project/smg | Gateway / multi-provider | Apache-2.0 | yes |
| 19 | atopos31/llmio | Gateway / multi-provider | MIT | yes |
| 20 | majiayu000/litellm-rs | Gateway / multi-provider | MIT | yes |
| 21 | traceloop/hub | Gateway / multi-provider | Apache-2.0 | yes |
| 22 | TokenFlux/TokenRouter | Gateway / multi-provider | LGPL-3.0 | yes |
| 23 | THESIS-AGENT/AIRouter | Gateway / multi-provider | MIT | yes |
| 24 | router-for-me/CLIProxyAPI | Router / key pool | MIT | yes |
| 25 | musistudio/claude-code-router | Router / key pool | MIT | yes |
| 26 | Wei-Shaw/sub2api | Router / key pool | LGPL-3.0 | yes |
| 27 | tbphp/gpt-load | Router / key pool | MIT | yes |
| 28 | justlovemaki/AIClient2API | Router / key pool | GPL-3.0 | yes |
| 29 | lidge-jun/opencodex | Router / key pool | MIT | yes |
| 30 | hkqr/my-free-code | Router / key pool | MIT | yes |
| 31 | caidaoli/ccLoad | Router / key pool | MIT | yes |
| 32 | Calcium-Ion/AstrLink | Router / key pool | Apache-2.0 | yes |
| 33 | kittors/CliRelay | Router / key pool | MIT | yes |
| 34 | routatic/proxy | Router / key pool | AGPL-3.0 | yes |
| 35 | ypollak2/llm-router | Router / key pool | MIT | yes |
| 36 | 0xzr/freellmpool | Router / key pool | MIT | yes |
| 37 | Devansh-365/freellm | Router / key pool | MIT | yes |
| 38 | Felix-au/OmniKey-AI-Unified-Key-Manager | Router / key pool | MIT | yes |
| 39 | nghyane/launchdock | Router / key pool | MIT | yes |
| 40 | edison7009/EchoBird | Router / key pool | MIT | yes |
| 41 | gargpratyush/jev-router | Router / key pool | MIT | yes |
| 42 | pleaseai/shunt | Router / key pool | Apache-2.0 | yes |
| 43 | google-gemini/proxy-to-gemini | Protocol adapter | Apache-2.0 | yes |
| 44 | PublicAffairs/openai-gemini | Protocol adapter | MIT | yes |
| 45 | fuergaosi233/claude-code-proxy | Protocol adapter | MIT | yes |
| 46 | jasonxu114514/opencode2api | Protocol adapter | GPL-3.0 | yes |
| 47 | NikkeTryHard/zerogravity | Protocol adapter | MIT | yes |
| 48 | youssefvdel/qwengate | Protocol adapter | MIT | yes |
| 49 | higress-group/higress | Observability / infrastructure | Apache-2.0 | yes |
| 50 | apache/apisix | Observability / infrastructure | Apache-2.0 | yes |

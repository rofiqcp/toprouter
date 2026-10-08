# TopRouter P1 Delivery — 2026-10-08

Status: Implemented and production deployed on sirobo, with final auth hardening deployment and smoke testing in progress.
Project: /home/sirobo/toprouter
Public UI: https://ai.otomasi.app/dashboard/all-models

## P1 delivered
- Model Failure Protection under Combos: automatic shared model cooldown (5–3600 seconds, default 30; threshold 1–5, default 2), persisted PostgreSQL, single half-open probe lease, cooldown countdown, reset.
- Cooldown remains OFF by default, as existing routing behavior must not silently change. Smart routing remains in shadow mode.
- All Models sidebar below Combos: global imported catalog with search, sorted lists (provider/model/test status/latency/last test), pagination 100/page, responsive desktop/mobile.
- Bulk Import All/Test All/Delete All (Imported)/Deactivate All/Activate All. Delete only affects the imported catalog; never provider credentials or native/static catalog entries.
- Durable single PM2 model-worker service: PostgreSQL jobs and items, lease and heartbeat, sequential model tests, pause/resume/cancel, recovery after process restart. In-flight paid requests are not replayed automatically.
- Streamed HTTP 200 responses containing explicit event: error or top-level SSE data.error are treated as model failures at stream completion. An already emitted response cannot be replayed automatically.
- Security: session authentication and origin checks for bulk mutation APIs. Model testing POST routes require signed dashboard session after final secured frontend cutover.
- Controlled deployment preserving live PM2 settings and existing API keys, backed by PostgreSQL pg_dump private 0600 archive.

## Real catalog import
68 active provider connections from 28 kinds. First import failed due to PostgreSQL column normalization (connectionId vs connectionid); bug fixed and job repeated.
Second real import: 68/68 processed, 50 successful and 18 unsuccessful. 2,340 distinct models from 21 providers saved in the All Models catalog.
Unsuccessful connections reported legitimate upstream HTTP 400/401/404, unsupported resolvers or empty model lists, and cannot be claimed successful. This operation did NOT request paid text completions.
Import All can be repeated to refresh the catalog, using operator-selected max connection count.

## Verified testing
- P1 unit tests 11/11 passed, including concurrent cooldown count, half-open single probe, successful stream flush, HTTP 200 SSE error events, CSRF, and sorting.
- Combined Node regressions 29/29 and combo Vitest 11/11 passed; isolated request trace E2E 18/18 passed in earlier P1 testing, and final isolated rerun 14/14 passed.
- Synthetic actual worker process: Import All one fake account yields 3 models; Test All 3/3 sequential with max concurrency one; Pause, stop process, restart, Resume and no duplicate paid request all passed.
- Playwright live 28 routes: all HTTP 200, no redirect to login, no page-wide horizontal overflow. A single sporadic Chromium ERR_SOCKET_NOT_CONNECTED resource warning occurred on the first Dashboard load in one run; 6/6 focused recheck was clean, including All Models and Combos controls.
- Live health and model listing HTTP 200; unauthenticated private All Models/job/health/keys APIs HTTP 401. Final secured deployment also checks anonymous POST /api/models/test and provider test-models return HTTP 401.

## Not P1
P2 includes scientifically repeatable TTFT, TPOT, TPS, P95 and quality benchmark scoring. Current Test All is a sequential connectivity test with one latency sample, not a quality grade or universal benchmark.
Per-account and regional health semantics, provider-specific unsupported catalogs, automatic USD spend caps and exhaustive multimodal tracing are future improvements. No mass paid inferencing or prolonged load/chaos run was executed.

## Operations and rollback
PM2_HOME=/home/sirobo/.pm2, services: toprouter, toprouter-backend, toprouter-model-worker.
Old frontend artifacts preserved: .next-p21-qa-v3, .next-p1-final-prod, .next-p1-stable-prod. Secured build: .next-p1-secure-prod.
Private DB snapshot: .p1-backups/toprouter-before-p1-2026-10-08T14-38-17-058Z.dump, 0600.
Private screenshots/reports: .qa-p1/production-playwright/. Do not publish credentials, DB snapshots, or internal dashboard screenshots.
One-shot deployment scripts intentionally refuse reuse after their expected old-build precheck no longer matches.
Git commits should remain local unless operator explicitly requests a push.

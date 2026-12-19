# TopRouter P1 — Routing Trace and Performance Observatory

Date: 2026-10-08

## Implemented

1. Parent request group ID connects combo/fusion/capacity adapter/account fallback attempts without changing upstream request data.
2. Individual trace IDs remain distinct per actual provider attempt.
3. Group metadata records original requested model, strategy, attempt order, provider, model, status, duration and anonymized account tag.
4. Upstream retry timeline captures initial HTTP status and refresh retry status with elapsed durations.
5. Signed-session-only, metadata-only analytics endpoint /api/usage/performance; no prompts, credentials, raw headers or completions are returned.
6. P50/P95/P99 latency and TTFT from successful recorded request samples.
7. Provider/model/account leaderboards: success/error/pending, HTTP 429/5xx/auth errors, input/output/cached/reasoning tokens.
8. Estimated provider-model cost when an actual configured price is known. Missing prices are null, not invented zeros.
9. Interactive group drilldown linking attempts to the six-stage P0 Request Trace Inspector.
10. CSV export contains metrics only; login-protected and spreadsheet-formula-safe.
11. Request analytics bounded to recent retained rows (default 500, maximum 2000), with short in-process caching to avoid repeated large queries.
12. Regression tests for redaction, retention, fallback status, privacy, group ordering, percentile computations and API login controls.

## How to use

- Dashboard: /dashboard/usage?tab=performance
- Trace Explorer: /dashboard/usage?tab=details
- 1h/24h/7d/30d ranges count RETAINED diagnostic samples, not all traffic.
- Historic P0 rows cannot be retroactively linked into parent group graphs.
- CSV export includes only provider/model/hashed-account aggregate metadata.

## Architecture and references

Inspiration: AxonHub linked traces; Portkey provider observability; Bifrost latency analytics; new-api token/cost monitoring; GPT-Load retry/fallback diagnostics. No downloaded repository was blindly merged into TopRouter.

## Not covered yet

- Replay of paid requests (intentionally disabled to avoid unexpected charges or side effects).
- Replacing existing circuit-breaker / model switching policy. The existing routing and cooldown semantics are preserved; this version adds visibility.
- OpenTelemetry/Tempo/Jaeger/Grafana, full binary SSE capture, tenant-scoped RBAC and encrypted long-term archival: further reviewed phases.
- Paid inference requests against live provider credentials. Automated tests use synthetic fixtures and safe model listing.

## Verification and rollout

- Unit: node --no-warnings --test tests/unit/observability-performance-p1.test.mjs tests/unit/request-trace-node.test.mjs
- Routing: cd tests && npm test -- unit/combo-routing.test.js unit/account-fallback-4xx.test.js
- Isolated API: NEXT_DIST_DIR=.next-p1-prod node --experimental-default-type=module --import ./src/backend/register.mjs tests/e2e/request-trace-isolated.mjs
- Build: BACKEND_PORT=3030 NEXT_DIST_DIR=.next-p1-prod npm run build
- Deployment: node scripts/deploy-p1-production.cjs --check then --deploy, preserving existing runtime secrets and keeping P0 for rollback.
- Smoke: /api/health = 200, /v1/models = 200, anonymous /api/usage/performance = 401, authenticated JSON/CSV = 200.


## Final live deployment result (2026-10-08)

- P1 deployed to production via /home/sirobo/.pm2, restoring no backup.
- Frontend: 20128, PM2 name toprouter, executable .next-p1-prod/standalone/custom-server.js.
- Backend: 3030, PM2 name toprouter-backend; P1 source modules reloaded.
- Live JWT/API secrets preserved from existing PM2 processes. P0 build .next-p0-prod remains available for rollback.
- Production localhost smoke: health 200, backend models 200, proxied models 200, private trace API without login 401, performance API without login 401, CSV without login 401.
- Public ai.otomasi.app health 200, Performance route redirects to login (307), metadata API without session denies (401).
- Tests: 9/9 Node unit, 8/8 existing combo/fallback Vitest, 14/14 isolated authenticated API E2E. Build success and ESLint clean.
- No paid provider request was sent. Provider-specific runtime inference and user-authenticated visual inspection remain to be verified with normal approved credentials.
- Private PM2 backups are stored under /home/sirobo/.pm2/backup-before-p0-* for cutovers completed before this filename normalization and backup-before-p1-* for later runs (never share them).
- Command for later safety checks: PM2_HOME=/home/sirobo/.pm2 pm2 list; use scripts/deploy-p1-production.cjs --check ONLY before a future P1 cutover from P0; it intentionally refuses to overwrite unknown active builds.

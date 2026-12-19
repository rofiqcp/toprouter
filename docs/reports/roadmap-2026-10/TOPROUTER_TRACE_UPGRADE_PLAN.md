# TopRouter upgrade plan: request observability, AI display, routing and reliability

Date: 2026-10-08. Source references: 50 cloned projects at /home/sirobo/toprouter/referensi/ (ignored from Git).

## P0 — Implemented in TopRouter source

1. Trace lifecycle with 6 stages: client payload, normalized payload, provider-format translation, outbound HTTP provider payload, upstream response, client response.
2. Provider HTTP URL and sanitized outbound headers, plus response headers/status for non-stream requests.
3. Trace ID correlation for core requests; response header X-TopRouter-Trace-ID for successful streaming/nonstreaming core paths.
4. Streaming raw SSE preview (bounded to 16,000 characters) + chunk counts, bytes, truncation marker, and reconstructed client output.
5. Explicit "pending" status for active streams; success on stream completion; error records for stalled streams/non-SSE upstream responses.
6. HTML dashboard Request Trace Explorer with stage selector, JSON inspection, field search, JSON copy and field-path differences from prior stage.
7. Chat-like conversation viewer for up to 30 messages and output preview; JSON remains authoritative for complete structures.
8. Model, provider, status, time and exact trace ID filtering in the request-details table.
9. Page-scoped summary counts and latency; never label them as global provider SLAs.
10. Never return raw prompt/response data from the public-ish pagination endpoint. Detail API requires explicit opt-in, dashboard login and approved user.
11. Redact secrets recursively, including nested credentials and headers; avoid writing unredacted SSE chunks to plaintext file logs.
12. Per-stage bounded storage, automatic retention from existing observability DB settings, no additional dependency or schema migration required.
13. Unit tests for redaction, stage completeness and circular/oversize handling; ESLint and isolated Next build checks.

### How to access

- Route: /dashboard/usage?tab=details
- Select Inspect for a request, then select each stage in the drawer.
- The operator must log in with a configured dashboard password.
- Private payload inspection requires ENABLE_TRACE_INSPECTION=true, requireLogin=true and a valid signed auth_token cookie.
- SSO accounts require explicit TRACE_VIEWER_EMAILS comma-separated allowlist. Password-session access requires a configured password hash.
- ENABLE_REQUEST_LOGS=true enables request-detail storage (and diagnostic logs); OBSERVABILITY_MAX_JSON_SIZE=64 caps one stage at 64 KiB.
- The exact trace id is in X-TopRouter-Trace-ID for successful core chat responses (streaming and JSON). Some early reject/bypass and auxiliary protocols still need unified ID propagation.
- The response content may be private. Restrict operator account access and protect database backups.
- Historical rows do not acquire missing stages retroactively.

### Important coverage boundaries

- The six stages are recorded in the core chat flow. Other endpoints (images, audio, video, embeddings, tools) require their own interceptors.
- Preview captures a bounded portion, not the entire raw stream and not necessarily byte-perfect on re-encoding; explicit size limits prevent unbounded storage.
- Stream final response is a reconstructed content summary, not literal downstream SSE frames; final SSE wire-framing needs a separate, bounded outgoing stream tap.
- Some provider SDKs reformat internally; the actual dispatched body depends on each executor exposing transformedBody.
- Account combo/fallback attempts currently generate one trace per attempt. Grouping them into a single parent trace is a future phase.
- If the app is already running, build artifacts/environment flags require a managed deploy/restart before the live URL shows these features.

## P1 — Next implementation priorities (not yet implemented)

14. Parent-child trace graph for combo, fallback, retries, token refresh and account switching (AxonHub, Portkey Gateway).
15. Queryable structured events with timestamps and per-hop durations (AxonHub, Bifrost).
16. End-to-end HTTP/SSE bytes preview after *client* translation, including tool-call chunk assembly (Portkey Gateway).
17. Provider reliability scoreboard: successes, rate limits, timeouts, P50/P95/P99 TTFT/total per provider/model/account (Bifrost, LiteLLM design).
18. Detailed token accounting: prompt, output, cached input, cache creation, reasoning, cost and estimated vs reported (New API, CoAI).
19. Reproducible replay workflow with sanitized payload and explicit operator confirmation (AxonHub).
20. Model health checks, latency leaderboard and auto-prioritization driven by measured metrics (EchoBird, GPT-Load).
21. Circuit breaker, exponential jitter, idempotency rules, retry budgets, upstream health and failover visualization (Portkey, GPT-Load).
22. Multi-user audit roles (admin, auditor, read-only), scoped access by API-key owner and read audit trail (New API, CoAI).
23. Retention schedules, archive/export, structured event indexing and searchable transaction IDs (AxonHub, Bifrost).

## P2 — Advanced research targets (not yet implemented)

24. OpenTelemetry spans / OTLP export, integration with Tempo/Jaeger/Grafana (AxonHub, Bifrost).
25. Cost-aware and capability-aware smart routing across available models (Claude Code Router, new-api).
26. Prompt diffs and trace-level regression tests across provider adapters (Portkey, Higress).
27. Policy engine / guardrails / content privacy controls and anomaly alerts (Portkey, Higress).
28. API gateway quota/rate limit per user, tenant, IP and model (Apache APISIX, Higress).
29. Advanced streaming UX: live token timeline, chunk heat map, stalls, JSON/SSE side-by-side, export HAR-like redacted trace.
30. Operational observability: configurable sampling, trace retention quotas, data encryption at rest, and backup/restore validation.

## Architecture recommendation

- Keep TopRouter's existing Next.js + open-sse + database architecture.
- The core uses src/lib/observability/trace.js for immutable sanitized snapshots.
- The API list provides metadata only; private detail is fetched separately and checked against a signed login.
- The UI is implemented in RequestDetailsTab + TraceInspector, without importing external repository source.
- Prefer explicit adapter hooks and small isolated regression tests to wholesale gateway migrations.
- Default-deny payload inspection on shared/public installations.

## Verification checklist

- node --no-warnings --test tests/unit/request-trace-node.test.mjs
- npx eslint (changed JS/JSX modules)
- git diff --check
- NEXT_DIST_DIR=.next-trace-check npm run build (isolated)
- Verify authentication denial and run authorized requests in a non-production environment.
- Test OpenAI Chat Completions JSON, Claude Messages, OpenAI Responses, Gemini, and streaming and forced-streaming adapters.
- Verify trace IDs, streaming completion, non-SSE error branches, rate-limit fallback and token scrubbing.


## P0 operational completion — 2026-10-08

- Production `20128` was upgraded on 2026-10-08 using PM2_HOME=/home/sirobo/.pm2 (pm2-sirobo.service). The previous `.next` build remains intact for rollback. The initial ownership ambiguity was resolved: the RDC1 profile used a separate PM2_HOME.
- An isolated release-candidate build is in `.next-p0-check/` (excluded from Git).
- Localhost-only preview was exercised on port 20129 and later stopped to avoid duplicate background services after the production rollout.
- An instrumented Express preview was verified on 3031 and stopped after cutover. Production uses frontend `20128` and Express backend `3030` with request tracing enabled; the production-compatible build in `.next-p0-prod/` was created with BACKEND_PORT=3030 so routes preserve the existing service split.
- Start preview (after release-candidate build): `pm2 start deploy/p0-preview/ecosystem.config.cjs && pm2 save`.
- Stop preview safely: `pm2 delete toprouter-p0-preview toprouter-p0-backend && pm2 save`.
- Both active production PM2 processes have been verified online with `ENABLE_TRACE_INSPECTION=true`; 20128 health=200, /v1/models=200 via 3030, private request-details API without a session=401.
- The old `.next` directory was NOT overwritten. PM2 frontend now runs `.next-p0-prod/standalone/custom-server.js`; `scripts/deploy-p0-production.cjs` retains a rollback path to `.next/standalone/custom-server.js`.
- `ecosystem.config.cjs` now reads credentials from `.env` instead of using source-controlled defaults. The actual production cutover deliberately preserved all LIVE PM2 JWT/API secrets without changing any existing sessions. Rotating legacy credentials should be planned as a separate maintenance operation.
- Failed diagnostic database transactions are requeued with bounded exponential retries; queued payloads are sanitized/truncated before buffering. A capacity ceiling avoids unbounded RAM usage, with dropped-log count warnings if the database remains unreachable.
- Request IDs use random UUIDs, and streaming terminal outcomes cannot regress to pending after success/error.

### Tests executed

- `node --no-warnings --test tests/unit/request-trace-node.test.mjs` — 5/5 passed, including actual SQLite UPSERT status precedence and metadata-only leakage tests.
- `NEXT_DIST_DIR=.next-p0-check npm run build` — passed (isolated output).
- `node --experimental-default-type=module --import ./src/backend/register.mjs tests/e2e/request-trace-isolated.mjs` — 8/8 passed in a temporary SQLite database, including 401 anonymous, 403 non-allowlisted SSO and 200 authenticated full-detail traces.
- Preview dashboard `/api/health` returned 200, trace detail without login returned 401; preview backend `/v1/models` returned 200; production frontend `/api/health` remained 200.
- ESLint checks passed on modified P0 runtime modules; Git whitespace check passed.

### Completion boundaries

P0 is now deployed on the production 20128/3030 runtime. Production health and routing were verified after restart. An actual paid provider completion and an interactive browser inspection using the real operator login were intentionally NOT performed, so those remain manual acceptance checks. Synthetic end-to-end payload access is covered by isolated tests.


### Production cutover and rollback

- Active PM2_HOME: `/home/sirobo/.pm2`, managed by `pm2-sirobo.service`.
- Production apps: `toprouter` (frontend port 20128, dist `.next-p0-prod`) and `toprouter-backend` (Express port 3030).
- Read-only deployment check: `node scripts/deploy-p0-production.cjs --check`.
- Controlled cutover: `node scripts/deploy-p0-production.cjs --deploy` (backs up PM2 dump and preserves all runtime secrets; rolls the frontend back to old `.next` if health or access checks fail).
- The backup PM2 dump is private (mode 0600) under `/home/sirobo/.pm2/backup-before-p0-*.json`. Do not commit or email it: it contains environment values.
- Never run `pm2` for TopRouter production without setting `PM2_HOME=/home/sirobo/.pm2`; the RDC1 remote shell also uses a separate PM2 profile.
- Verified after deployment: `/api/health`=200, `/v1/models`=200 via backend, `/api/usage/request-details`=401 anonymously; the production PM2 processes are both online and carry ENABLE_TRACE_INSPECTION=true.
- The temporary 20129/3031 preview PM2 apps have been removed after successful production validation.
- Permissions hardened: `.env`, both PM2 dumps and TopRouter diagnostic logs are restricted to the owning account (files mode 0600, log directories 0700). The deployment script enforces mode 0600 on the production PM2 dump after saves.

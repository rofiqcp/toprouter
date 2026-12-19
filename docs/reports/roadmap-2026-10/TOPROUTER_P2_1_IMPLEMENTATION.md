# TopRouter P2.1 - Intelligent Routing, Shadow-First

Date: 2026-10-08. Production path: /home/sirobo/toprouter.

## Delivered
- Parent-request retry budget for provider dispatches across multiple accounts and fallback combo models. Budget includes max attempt count, request deadline and shadow-exceeded state. Default up to 8 attempts / 90 seconds in shadow-observe mode; config keys TOPROUTER_MAX_PROVIDER_ATTEMPTS (1..64), TOPROUTER_REQUEST_DEADLINE_MS (5000..600000), TOPROUTER_RETRY_BUDGET_ENFORCE=true (opt-in).
- Model/credential circuit breaker in process RAM: three consecutive health failures (HTTP 408,429,502,503,504) opens a 30 second cooldown; after timeout, only one half-open probe may proceed for each model/account within a 15 second lease; successful completion closes the circuit; subsequent failed probe reopens. HTTP 400/401/403/499 do not add health strikes. Existing provider-account error lock remains unchanged.
- Account ranking using P95 duration, P95 time-to-first-token, observed error ratio, account priority, and sample-confidence threshold. Minimum five recent observations before active scoring. Old fill-first or round-robin account strategy remains default.
- Model ranking for sequential fallback combos based on measured account score. Preserves capability suitability as highest priority; does NOT reorder round-robin or fusion panels.
- Historical warmup from a bounded set of recent retained requestDetails and live observations, without copying prompt/response payloads into routing state. In-process RAM state is not distributed or persisted on restart; this release does not claim multi-node coordination.
- HTTP 200 on response headers is not counted as successful health until SSE completion. A stalled/aborted stream updates breaker health without automatically replaying provider calls or doubling tool side-effects. Non-streaming successful responses record completion immediately.
- Route decision and shared budget metadata are captured in P1 six-stage trace (protected inspector), displaying baseline, suggested, actually selected, strategy and scoring measurements.

## Safe production mode
- TOPROUTER_SMART_ROUTING_MODE=shadow: compute shadow rankings, do not change actual account/model selections.
- TOPROUTER_RETRY_BUDGET_ENFORCE=false: count/shadow excessive attempts but do not cut existing fallback and fusion behavior.
- BOTH options are explicitly configured on production backend PM2 on deployment; future "active" mode requires an operator-approved test-and-release, not automatic upgrade.
- Active mode options: TOPROUTER_SMART_ROUTING_MODE=active; TOPROUTER_RETRY_BUDGET_ENFORCE=true. The circuit breaker in this version affects only local account scoring. Since mode active isn't production-tested, do NOT switch with a blind restart without a rollback plan.

## Scope and limitations
- Existing model cooldown and account quota filters run BEFORE P2.1 ranking. Upstream 429 failures contribute to health; no paid probe is automatically sent.
- Feedback is gathered from live responses and a bounded persisted sample. Due to locally cached data, samples may lag; no claims about precise global provider availability, throughput, cost or uptime are made.
- Circuit breaker exists only per backend Node process and must be moved into shared storage before scaling to multiple gateway instances.
- Shadow comparisons are accessible in new trace metadata only after a route actually processes provider attempts. Because the frontend handles dashboard auth, routing payloads remain protected by P0 role checks.
- Retry budgets apply at dispatch, not before credential lookup. A fusion panel's already-running asynchronous subcalls cannot be canceled by a new budget rule; it is deliberately unenforced in production.
- Endpoint P2.1 scope is chat and combo routing; multimodal endpoints (image/audio/video/embedding) remain as P2.2 work.
- No paid inference requests, external provider health probing, or authenticated live browser UI QA was performed. Integration tests use synthetic cases and safe model-listing HTTP calls.

## Verification & rollback
- Node P2.1 unit tests cover shared budgets, deadlines, circuit state and probes, P95/TTFT scoring, shadow/active/pinned choices.
- Vitest combo tests cover bounded fallback across 3 candidates, unknown model fallback and old round-robin behavior.
- Production Next.js isolated build uses .next-p21-prod with rewrite to Express 3030 and isolated temporary SQLite during compile.
- Existing full PostgreSQL pre-P2 backup remains under .p2-backups/, ignored by Git.
- P21 release script scripts/deploy-p21-production.cjs performs --check/--deploy, backups all PM2 app state, preserves live secrets and old .next-p2-prod frontend for rollback; backs up last-committed backend source modules before restarting backend.
- Health: frontend /api/health, proxied /v1/models, native /v1/models. Private trace/API-key/performance routes must still return 401 without session.

## Confirmed deployment outcome (2026-10-08)
- Backend and frontend successfully cut over with P21_PRODUCTION_ACTIVE, retaining JWT/API secrets and PM2 state backup under /home/sirobo/.pm2/backup-before-p21-*.json (private 0600).
- Backend PM2 environment verified: TOPROUTER_SMART_ROUTING_MODE=shadow, TOPROUTER_RETRY_BUDGET_ENFORCE=false, ENABLE_TRACE_INSPECTION=true.
- Frontend PM2 points to .next-p21-prod/standalone/custom-server.js. Rollback P2 artifact .next-p2-prod remains available.
- Smoke tests: 6/6 localhost (200 for health, proxy/native models; 401 for keys, trace, performance without login). Public domain: health 200, login redirect 307, keys anonymous 401.
- 17/17 Node tests, 11/11 Vitest combo/fallback tests, 18/18 isolated authenticated API checks all passed; ESLint and next build succeeded.
- The provider health routing process is running in shadow. This alone does not demonstrate improved P95 or success ratio: allow live traffic and inspect protected new traces before enabling active route changes.
- Do not change shadow flags directly without a separate canary release plan. Historical payloads remain subject to P0 privacy limitations.

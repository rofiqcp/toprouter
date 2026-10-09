# TopRouter P1 Request Trace Release — 2026-10-09

Repository: /home/sirobo/toprouter. P1 production build target: .next-p1-prod.

## Implemented
1. Capture outbound SSE after provider-to-client translation (separately from P0 raw upstream SSE).
2. Passive one-reader capture with 16,000-character preview; raw byte/chunk counts, first and last byte latency, SSE event names, tool-call markers, truncation/completion.
3. Preserve outbound byte identity; defer final success record until outgoing stream finishes.
4. Parent UUID lookup returns retained fallback/retry attempts in order, with metadata only.
5. Request Trace Explorer includes sibling attempts, outcomes, provider/model, latency, HTTP and click-to-inspect.
6. New private API: /api/usage/request-group/<parentTraceId>; requires approved dashboard operator session.
7. New isolated streaming and SQLite repository regression tests.

## Existing P1 features retained
- Six-stage trace, parent/child routeGroup, retry budget and routing decisions.
- Provider/model/account P50/P95/P99, token/cache/reasoning totals, estimated model costs, CSV export.
- Dashboard: /dashboard/usage?tab=details and /dashboard/usage?tab=performance.

## Limits
- Downstream SSE bytes count is application-level, not TLS/TCP packet capture.
- Only the first 16,000 text characters are shown; detailed text is subject to trace retention, per-stage truncation and redaction.
- Refresh retries within one provider attempt are recorded as structured events; they do not yet have separate child span IDs.
- Six-stage trace applies to chat core, not every image/audio/video endpoint.
- Partial or prematurely cancelled streams may have incomplete usage. Cost is an estimate.
- No paid provider inference was initiated by these regression tests.

## Verification and rollout
- Production build: NEXT_DIST_DIR=.next-p1-prod BACKEND_PORT=3030 BACKEND_HOST=127.0.0.1 npm run build
- Streaming unit: node --no-warnings --test tests/unit/client-stream-trace-p1.test.mjs tests/unit/request-trace-node.test.mjs tests/unit/observability-performance-p1.test.mjs
- Repository unit: node --experimental-default-type=module --import ./src/backend/register.mjs --test tests/unit/request-group-repository-p1.test.mjs
- API E2E: NEXT_DIST_DIR=.next-p1-prod node --experimental-default-type=module --import ./src/backend/register.mjs tests/e2e/request-trace-isolated.mjs
- Dry-run: node scripts/deploy-p1-trace-production.cjs --check
- Controlled cutover: node scripts/deploy-p1-trace-production.cjs --deploy

Guardrails: PM2_HOME=/home/sirobo/.pm2, frontend port 20128, backend port 3030. Deployment backs up PM2 dump with file mode 0600, keeps current credentials, and returns to prior frontend executable on failed verification. No unrelated PM2 app is stopped.

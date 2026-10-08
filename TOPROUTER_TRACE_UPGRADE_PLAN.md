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

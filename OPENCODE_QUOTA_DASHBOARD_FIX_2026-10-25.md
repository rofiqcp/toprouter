# OpenCode Free V2 — Dashboard Quota Sync and Test Guard
Release date: 2026-10-25 (Asia/Jakarta).
Production: https://ai.otomasi.app/dashboard/providers/opencode
Repository: /home/sirobo/toprouter

## Problem
TopRouter provider diagnostic POST /api/models/test still used the legacy process-local 15-minute OpenCode cooldown even when the authenticated native OpenCode V2 bridge was active. This made the dashboard report 0/7 tested and repeatedly label every model as locally paused. Its local guard was independent of the actual persisted upstream Free quota.

## Changes
- New server helper: open-sse/services/opencodeNativeStatus.js, strictly loopback http://127.0.0.1 provider health, 2.2-second timeout, quota deadline derived from native bridge state.
- Protected route: GET /api/providers/opencode/status requiring dashboard login; no-cache headers; 401 for unauthenticated visitors.
- Updated POST /api/models/test to use authenticated native-bridge health and quota information when OPENCODE_LOCAL_BRIDGE_URL is configured. For upstream quota blocked, returns source=toprouter_guard, classification=LOCAL_COOLDOWN, status=null, accessed=false, with retryAfterMs and retryAt. No inference request is sent. The old 15-minute guard is retained only for legacy direct provider transport.
- Dashboard quota banner: shows Connected/Unavailable/Free quota exhausted and approximate Asia/Jakarta reset date with a user-initiated Refresh quota status action; polls every 60 seconds.
- Dashboard Test All and individual model tests do not send requests while the bridge is down or quota is exhausted. The batch handler refreshes quota from the server immediately before starting a set. Historical saved 0/7 paused batch summary suppressed but test history preserved.
- ModelRow hides duplicate red error messages and duplicate note for already-paused historical tests. The neutral NOT TESTED status remains accurate.

## Tested
- Native official OpenCode service is authenticated: opencode auth list -> OpenCode Console Personal stored.
- Native bridge /healthz: HTTP200, officialOpenCodeReady=true, freeQuotaLimited=true.
- Direct current module check: getOpenCodeNativeStatus() returned connected=true, ready=true, freeQuotaLimited=true and an approximate retry timestamp of 2026-10-26 06:54:51 WIB.
- Native bridge already achieved real HTTP200 assistant text and executor SSE during the earlier release; it subsequently returned official provider.free-limit / HTTP429 with quota exhausted. This release DOES NOT claim new inference was successful while limited.
- 16/16 Node tests passed: 6 new native-quota tests + 10 prior OpenCode catalog/cooldown tests.
- Next.js 16.3.5 production build succeeded at .next-opencode-native-quota-prod, standalone assets copied.
- Dry-run deployment OPENCODE_QUOTA_PRECHECK_OK; actual OPENCODE_QUOTA_PRODUCTION_ACTIVE. PM2 toprouter, toprouter-backend, opencode-native-bridge online. Frontend + backend OPENCODE_LOCAL_BRIDGE_URL=http://127.0.0.1:24191.
- Public /api/health HTTP200, local /v1/models HTTP200. New OpenCode quota status endpoint HTTP401 without login. Catalog endpoint HTTP401 without login.
- Playwright on sirobo, graphical Chrome headless=False: dashboard redirects unauthenticated to /login, zero page JS errors, protected quota endpoint 401.
- Could not perform logged-in dashboard browser E2E because sirobo Chrome profiles did not contain a logged-in TopRouter dashboard session. Do not claim authenticated screenshot was verified.

## Current genuine provider limit
Upstream OpenCode Free account quota is exhausted (provider.free-limit, HTTP429). Current native bridge uses a persisted conservative cooldown rather than repeatedly requesting upstream. Approximate reset: 2026-10-26 06:55 Asia/Jakarta, subject to the provider's enforcement. A model is CALLABLE only when a real post-cooldown inference succeeds. Don't rotate accounts or spoof provider headers.

## Safety and recovery
- No secrets are committed or exposed publicly. Quota/bridge status route authenticated and private.
- All native network calls restricted to 127.0.0.1. Paid models excluded by bridge allowlist. Existing VIOLA fallback settings unchanged.
- Prior dirty git files, test history and original artifacts preserved.
- Pre-build snapshot: /home/sirobo/backups/toprouter-opencode-native-quota-20261025
- New deployment/rollback helper: scripts/deploy-opencode-native-quota.cjs
- No Git push executed.

# OpenCode Free — Admin dashboard Native V2 UI fix
Date: 2026-10-25 (Asia/Jakarta)
Service: https://ai.otomasi.app/dashboard/providers/opencode
Main code: /home/sirobo/toprouter
Isolated UI build worktree: /home/sirobo/toprouter-opencode-ui-20261025

## Problem
- OpenCode Free page showed "0 connections" and "No authentication required" because it reused the API-key/provider proxy card.
- This was not an actual CLI connection failure: the native OpenCode V2 bridge is online and CLI auth list shows OpenCode Console Personal stored.
- The proxy pool and rotation panel was irrelevant and misleading for a loopback-only official OpenCode V2 local bridge.
- As of this release, OpenCode's official account-level free quota remains exhausted and model inference cannot be responsibly retested before upstream quota reset.

## Fix
- OpenCode provider heading now says "Official OpenCode V2 native service connected" (or offline/checking from live status).
- OpenCode page uses a dedicated "Official OpenCode V2 local connection" section instead of generic NoAuthProxyCard.
- The new section distinguishes CLI authentication from TopRouter database API key connections and states that proxy pools are unnecessary.
- Existing per-model quota banner, refresh button, 7 live model catalog, model test history and global proxy options for other providers remain unchanged.
- No credential, session, database, or provider-side quota was changed.

## Deployment
- The isolated worktree was created from main commit ae497eaf, with the OpenCode page diff applied.
- To avoid losing concurrently-active uncommitted work in other modules, their current source overlay was included in the release build without committing them.
- The isolated build initially failed due to an ignored source dependency 'src/sse/services/comboConcurrency.js'; the active source version was copied into the worktree and the re-build passed.
- Production Next.js build and standalone asset-copy succeeded.
- Frontend-only deployment script: /home/sirobo/toprouter-opencode-ui-20261025/scripts/deploy-opencode-ui.cjs
- Production artifact: /home/sirobo/toprouter-opencode-ui-20261025/.next-opencode-ui-prod
- Dry-run passed. Production cutover output: OPENCODE_UI_PRODUCTION_ACTIVE health=200 models=200 private_trace=401 production_pm2_online=true.
- PM2 backend was preserved and not restarted. User's unrelated source modifications in the main project were not overwritten.
- Rollback snapshot of PM2 is in ~/.pm2/backup-before-opencode-ui-*.json.

## Verification
- PM2 toprouter, toprouter-backend, opencode-native-bridge online.
- Frontend health HTTPS200; backend /v1/models HTTP200; localhost V2 bridge /healthz HTTP200.
- Protected /api/providers/opencode/status HTTP401 without login.
- Production UI bundle contains the string "Official OpenCode V2 local connection".
- Unit tests: 16 passed, 0 failed.
- Playwright graphical browser headless=False on sirobo: provider route redirects unauthenticated to /login, HTTP200 login page, 0 JS page errors, protected endpoint HTTP401.
- Login form was identified and only requests a password, but authenticated Playwright dashboard E2E could NOT be completed in this run. Do not claim this was performed.
- Current native bridge health reports officialOpenCodeReady=true, freeQuotaLimited=true, retryAfterMs>0. Approximate reset is 2026-10-26 around 06:55 WIB based on provider's earlier 429. Availability then not guaranteed.
- Real model 'glm-5.3-flash-free' previously returned HTTP200 text "OK" through the native official bridge, and executor returned "EXECUTOR-OK" before the upstream quota ran out. No new successful inference was claimed in this release.

## Safety
- No attempt to bypass quota, rotate IPs/accounts, or change OpenCode Console subscription.
- The dashboard password should be rotated if it was shared beyond trusted parties.
- Preserve worktree and its .next artifact while PM2 uses that path; do not delete it until a replacement production release has been deployed.

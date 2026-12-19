# TopRouter frontend performance audit — 2026-12-11

## Release
Production frontend :20128 moved to `.next-frontend-perf-20261211b`; PM2 PID 663624. Admin :3031 remains `.next-native-pg-opt-20261207` PID 2679; gateway :3030 PID 2374; worker PID 3021, bridge PID 2566, MITM PID 2663 unchanged. PM2 state saved. PostgreSQL, provider credentials and configuration not changed. Existing immutable static assets retained for old browser tabs.

## Implemented
- `src/app/layout.js`, `src/app/fonts/`, `scripts/optimize-ui-font.py`: pin unused Material Symbols axes at current CSS values, preserve 6,587 glyphs, cmap, ligature lookups and FILL. 3,962,536 → 456,332 bytes. Keep exact existing Inter font subsets locally, eliminate Google font download during build.
- `src/shared/components/layouts/DashboardLayout.js`: remove four automatic background chart imports.
- `src/shared/components/Sidebar.js`, `src/shared/utils/fetchDashboardSettings.js`, `src/app/(dashboard)/dashboard/endpoint/EndpointPageClient.js`: stop blanket sidebar prefetch, defer version lookup 5 seconds, coalesce concurrent settings GETs without persisting settings, render settings independently of tunnel status.
- `src/i18n/runtime.js`, `src/i18n/RuntimeI18nProvider.js`: avoid English DOM processing, single runtime init, retain explicit locale switch reload and mutation observer for other languages.
- `src/app/(dashboard)/dashboard/all-models/page.js`: idle polling 15s, active jobs 3.5s, existing visibility/abort controls retained.
- `custom-server.js`: distinct admin (64) and inference (128) upstream socket pools; preserve existing auth and forwarding semantics.
- `ecosystem.config.cjs`, `.env` (single new dist selector): independently deploy frontend build; keep backend untouched.

## Measured browser results (single runs, fresh contexts, same-origin assets, external analytics blocked)
| Test | Before | After |
|---|---:|---:|
| Local login resource encoded bytes | 4,415,938 | 909,078 |
| Local 10 Mbps/80ms font readiness | 4933ms | 1234ms |
| Public ai.otomasi.app login resource encoded bytes | 4,415,172 | 908,365 |
| Public 10 Mbps/80ms font readiness | 4496ms | 1254ms |
| Public throttled login form visible | 1310ms | 1190ms |
| Public unthrottled font readiness | 973ms | 1211ms |
The unthrottled public run was slower; no general latency guarantee. Browser logs show zero page exceptions. Actual authenticated production dashboard performance not measured because no valid dashboard session/password was supplied.

## Quality gates
- Production build compiled; static generation 157/157; postbuild assets copied.
- 28/28 existing unit tests pass. Shared settings test pass. Synthetic 64 concurrent held streams: admin HTTP 200 in 41ms; private guard 404.
- Isolated dashboard fixture: endpoint content ready 843ms, exactly one settings request, navigation to Providers succeeds, zero page exceptions. Fixture uses synthetic data, not production auth.
- Staging and production HTTP: login/health/auth status 200, dashboard unauthenticated 307, settings 401, private guard 404. Public browser test passed. No paid inference requests issued by tests.

## Remaining work / plan
P9: `/v1/models` three concurrent read-only tests returned ~2.04MB and ~12.94–12.96s; Basic Chat startup waits for provider data and bounded catalog fetch. Profile database and live provider stages; design stale-while-revalidate catalog cache with per-key policy applied per request, explicit invalidation, bounded payload/search, and background refresh. Test auth isolation and catalog consistency before gateway changes. Do not bypass dashboard guard or change production provider routes solely for speed. P10: authenticated Playwright runs across all dashboard routes, median/p95 navigation and API timings, multilingual and active-job regression; production login credentials/session needed. No claim of all bugs eliminated.

## Rollback
Previous build retained. Source backups: `/home/sirobo/backups/toprouter-frontend-perf-20261211/`. Secure previous .env snapshot stored there. Remove only `TOPROUTER_FRONTEND_DIST_DIR` override or restore prior value, then `pm2 startOrReload ecosystem.config.cjs --only toprouter --update-env`, verify prior build/health/auth gates, and `pm2 save`. Do not overwrite unrelated later .env edits. Evidence: browser-*.jsonl, stage-results.log, deploy-results.log, guard-tests.log, settings-test.log, proxy-pool-test.json, dashboard-fixture.log, build-final.log.

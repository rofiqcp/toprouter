# TopRouter P2.1 — Playwright audit and robustness follow-up

Date: 2026-10-08. Host: sirobo-rdc1. App: /home/sirobo/toprouter. Public: https://ai.otomasi.app.

## Actual production behavior and release

A P2.1 QA release was deployed in staged, rollback-protected cutovers, ending in **frontend-only QA v3** at `.next-p21-qa-v3/standalone/custom-server.js`. The backend remains on port 3030 with `TOPROUTER_SMART_ROUTING_MODE=shadow`, `TOPROUTER_RETRY_BUDGET_ENFORCE=false` and tracing enabled. The previous `.next-p21-qa-v2/`, `.next-p21-qa-final/`, `.next-p21-qa-prod/`, and `.next-p21-prod/` builds are retained for rollback. The PM2 runtime credentials and production database were preserved.

## Bugs discovered and fixed

1. **Basic Chat "No model" with many upstream catalog failures.** Root cause: requesting /api/providers/{connection}/models simultaneously for every connection before rendering the model picker. Now render static models promptly, then load one bounded local `/v1/models` catalog and cap models per owner; optionally use per-provider **Refresh** to fetch upstream models on demand (8s timeout). On final QA v3 Playwright, Basic Chat displays a model, picker displays 326 selectable entries, and eager upstream `/models` requests are **0**. The gateway catalog still loads when the provider list temporarily returns empty or 503; both conditions passed separate injected browser tests.
2. **Quota Tracker request cancellation/concurrency.** Abort pending per-account fetches on page unmount and superseding requests; cap concurrent fetches at 4; avoid logging complete potentially sensitive quotas. The initial 15 asynchronous browser fetch errors on navigation did not recur in the production retest.
3. **Mobile API key actions overlapping Rotate and toggle.** Converted action region to responsive stacked layout and wrapped masked key text. Confirmed with 390×844 screenshot.
4. **Routing active candidate without sufficient measurements.** A fresh account with unknown latency could be promoted. Now require at least five samples **on the selected candidate** in addition to mature ranking. The added synthetic regression test passes. This does not activate smart routing.
5. **Translator editor never finishes Monaco loading.** Replaced CDN-dependent Monaco editor on the Translator debug screen with a local monospaced JSON/text textarea; retain Edit, Load, Format, Copy and workflow actions. Debounce metadata parsing (500ms). Trade-off: no Monaco syntax highlighting; native text editor loads immediately. Playwright verified JSON input and Format rendered indented valid JSON.
6. **Flaky isolated E2E runner port collision.** Use an ephemeral OS-assigned port rather than random range 21800–22799.

## Playwright coverage and evidence

- Authenticated Playwright against real production frontend using a short-lived cookie created in the QA process. The JWT secret and cookie were **never printed or saved**.
- 20 main desktop views (1440×900), 6 mobile views (390×844). Each of the **26 main views returned HTTP 200**, no page-wide horizontal overflow, and no JavaScript page exception or HTTP 500 on the final run.
- **33 PNG screenshots** include 26 main views, 5 interaction states (Performance period/search, Basic Chat loaded model/picker, Translator formatted JSON), and 2 simulated provider failure scenarios.
- Performance period 1h and search pass; Basic Chat model readiness and picker pass; Translator editable JSON + Format pass.
- The final **QA v3 full run** captured no page exceptions, HTTP 500 responses or browser console errors. An **earlier** full run captured one transient `net::ERR_SOCKET_NOT_CONNECTED` browser resource warning; three isolated Dashboard revisits did not reproduce it. Closing pages may abort unfinished telemetry/client requests (`ERR_ABORTED`).
- During a prior full production run, 26 main views were HTTP 200 with **zero** browser console errors. Do not interpret this as proof that every possible UI interaction is bug-free.

Private screenshot artifacts (intentionally ignored by Git):
- `.qa-p21/index.html` — navigable screenshot gallery.
- `.qa-p21/CONTACT_SHEET.jpg` — all screenshots together.
- `.qa-p21/playwright/*.png` — each individual screenshot.
- `.qa-p21/AUDIT_REPORT.md` — tabular index.
- `.qa-p21/TopRouter_P21_Playwright_QA_20261008.zip` — complete private archive; ZIP integrity verified.

Open the gallery **on the authorized sirobo host**:
```bash
xdg-open /home/sirobo/toprouter/.qa-p21/index.html
```

## Tests and resource observations

- Latest final build: success, 145 pages, built using isolated temp SQLite, rather than the live PostgreSQL database.
- P2.1/P0/P1/rate-limit Node regression suite: 22/22 passed.
- Vitest combo/fallback: 11/11 passed.
- Isolated protected E2E API: 18/18 passed after ephemeral-port fix.
- Isolated key lifecycle: 2/2 passed.
- Frontend and backend health, model listing and unauthorized API protection verified.
- One production PM2 observation during Playwright: backend 112–114 MB RAM, frontend 176–235 MB RAM. These are **point-in-time samples, not benchmarks or load-test SLA**.
- 0 eager per-connection model-discovery requests on opening Basic Chat, a concrete reduction in upstream request amplification.

## Deferred / limitations

- **No automatic active smart routing rollout yet.** In Performance sample, retry/fallback groups were insufficient to demonstrate a statistical improvement over baseline. Shadow remains in place. Activate gradually only after collecting enough independent, successful model/account observations and doing canary with rollback.
- No live paid inference performed. Provider streaming completeness and success under actual provider outages not established by these Playwright screenshots.
- No load test under hundreds of concurrent users, network chaos, long-duration memory-soak or exhaustive RBAC/permissions performed; avoid declaring the application universally bug-free or infinitely robust.
- The in-process P2.1 circuit breaker is not distributed across several backend replicas.
- Intermittent SQLite lock messages have occurred during an earlier isolated concurrent Next build; the final QA v3 build completed. Use a single build worker/migrations isolation if this recurs.
- Old API keys are deliberately retained for CLI backward compatibility until rotated. Screenshots have sensitive UI metadata and masked suffixes; keep private.

## Reproduction and rollback

```bash
cd /home/sirobo/toprouter
NODE_PATH=$(npm root -g) node scripts/p21-playwright-audit.cjs
node --no-warnings --test tests/unit/p21-intelligent-routing.test.mjs tests/unit/request-trace-node.test.mjs tests/unit/observability-performance-p1.test.mjs tests/unit/p2-rate-limit.test.mjs
NODE_PATH=$(npm root -g) node scripts/p21-basic-chat-race-test.cjs
```

Playwright reruns browse the production UI and fetch quota API data (non-inference); synthetic provider failures are intercepted locally by the test browser. **Do not reuse the one-shot deployment cutover scripts after their initial success** because it intentionally requires the preceding release to be active. For a rollback, use the existing backup PM2 dump and previous release script, preserving the current backend shadow settings, and verify 20128/3030 health.

The installed global Playwright and local Google Chrome on sirobo-rdc1 are used; Playwright browser installer/network download is not required.

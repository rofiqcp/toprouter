# TopRouter OpenCode V2 Free — Native local connector release
Date: 2026-10-25; timezone: Asia/Jakarta. Server: sirobo. Production: https://ai.otomasi.app.

## Verified working
1. OpenCode CLI V2.1.4 installed at /home/sirobo/.local/bin/opencode (npm @opencode/cli@2.1.4). Legacy V1 distribution in /home/sirobo/tools/opencode-official removed; v1 symlink removed.
2. OpenCode Console Personal OAuth authenticated: opencode auth list => OpenCode Console Personal stored.
3. Previous incompatible ~/.config/opencode/opencode.jsonc backed up under /home/sirobo/backups/opencode-clean-v2-20261025. Replaced global V2 config with minimal default model glm-5.3-flash-free. OAuth credentials not deleted.
4. Official OpenCode V2 localhost HTTP API: created session, set free model opencode/glm-5.3-flash-free, submitted prompt, observed assistant text 'OK', finish stop, cost 0.
5. Node bridge /home/sirobo/toprouter/scripts/opencode-native-bridge.cjs binds 127.0.0.1:24191 with internal bearer auth, operates official local OpenCode server 127.0.0.1:24190 with Basic auth. Does not impersonate a desktop client.
6. TopRouter native executor bridge live probe returned HTTP200 and SSE [DONE], text EXECUTOR-OK. Bridge direct live probe HTTP200, text BRIDGE-OK. The bridge accepts text-only chat and an allowlist of free models; paid models prohibited. Tool actions are denied at session scope.
7. PM2 opencode-native-bridge ONLINE, toprouter-backend ONLINE, toprouter frontend ONLINE. Backend and frontend env OPENCODE_LOCAL_BRIDGE_URL=http://127.0.0.1:24191. Production Next.js artifact .next-opencode-native-prod successfully compiled.
8. Protected model dashboard continues to require login. Playwright on sirobo non-headless reached /login with HTTP200 and 0 JS page errors; authenticated dashboard E2E not run.
9. 10/10 prior OpenCode catalog/cooldown Node tests passed. Production public frontend and backend health HTTP200.
10. Production release source changes were isolated; unrelated VIOLA and usage modifications preserved.

## Important limitation / provider quota
Official upstream returned provider.free-limit (HTTP429) after successful no-cost samples. Response FreeUsageLimitError stated account free quota reached and retryAfterMs=53926000 (~15 h). This is the PROVIDER'S quota, not a TopRouter bug. Do not bypass with spoofing, account rotation, or repeated probes.
Bridge now persists an approximately timed cooldown to ~/.config/opencode/toprouter-native-bridge-quota.json (mode 600) and returns meaningful HTTP429 without re-sending upstream. Approximate next window 2026-10-26 06:55 Asia/Jakarta. Availability at that time cannot be guaranteed.
No model is guaranteed CALLABLE during the upstream cooldown; the native local transport itself has been proven via actual prior HTTP200 responses. The dashboard can test models individually after quota reset.

## Security boundaries
- Ports 24190 and 24191 are loopback-only.
- Private auth file ~/.config/opencode/toprouter-native-bridge-secret.json mode 600, never committed.
- Native model chat sessions use V2 permission restrictions for shell, read, edit, glob, grep, subagents, skills, web search/fetch, external directories, execution and resources.
- Only text chat is supported; required external tool-call protocols are not supported in the adapter. Existing providers/VIOLA are unchanged.

## Files and commands
Source: /home/sirobo/toprouter/open-sse/executors/opencode.js
Bridge: /home/sirobo/toprouter/scripts/opencode-native-bridge.cjs
Deploy: /home/sirobo/toprouter/scripts/deploy-opencode-native.cjs
QA: /home/sirobo/toprouter/scripts/qa-opencode-native-bridge.cjs
Global CLI config: /home/sirobo/.config/opencode/opencode.jsonc
Backup: /home/sirobo/backups/opencode-clean-v2-20261025
Backup production: /home/sirobo/backups/toprouter-opencode-native-20261025
Verify login: opencode auth list
Verify bridge: curl http://127.0.0.1:24191/healthz
Verify status: pm2 status
No git push performed; prior dirty project files preserved.

Docs: https://dev.opencode.ai/v2/docs/api and https://opencode.ai/v2/docs/permissions

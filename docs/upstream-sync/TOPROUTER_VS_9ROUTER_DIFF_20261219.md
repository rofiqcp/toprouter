# TopRouter vs 9Router v0.6.3 — daftar perbedaan (19 Des 2026)

Upstream: decolua/9router tag v0.6.3 (44e0aa4f). TopRouter: 3f0cbed7, versi "version":"0.6.3".
Perbandingan isi file (tanpa referensi/ dan benchmark/): TopRouter 2475 file, upstream 2124 file.

| Kategori | Jumlah |
|---|---|
| Hanya ada di upstream | 19 |
| Hanya ada di TopRouter | 370 |
| Ada di keduanya, isi berbeda | 543 |
| Ada di keduanya, identik | 1562 |

## 1. Hanya ada di upstream (tidak diadopsi)

```
.github/dependabot.yml
.github/issue-assets/combo-defaults/cursor-model-list.png
.github/issue-assets/combo-defaults/override-openai-base-url.png
.github/workflows/docker-publish.yml
.github/workflows/gitbook-pages.yml
.github/workflows/tray-binaries.yml
.nvmrc
.vscode/settings.json
cli/hooks/sqliteRuntime.js
docs/CODEX_STT.md
docs/screenshots/api-keys-ux/key-editor-dark.png
docs/screenshots/api-keys-ux/key-editor-narrow.png
docs/screenshots/api-keys-ux/key-list-light.png
open-sse/services/claudeTlsClient.js
src/lib/db/adapters/betterSqliteAdapter.js
src/lib/db/adapters/bunSqliteAdapter.js
src/lib/db/adapters/nodeSqliteAdapter.js
src/lib/db/adapters/sqljsAdapter.js
tests/unit/oauth-reconnect-connection.test.js
```

Alasan: claudeTlsClient.js dan oauth-reconnect-connection.test.js dicatat 'not-adopted' di TOPROUTER_UPSTREAM_SYNC_v0.6.3_20261219.md (TR-13; tes SQLite). Empat adapter SQLite dan cli/hooks/sqliteRuntime.js tidak dipakai karena TopRouter memakai PostgreSQL. Workflow CI/GitBook/Docker upstream, .nvmrc, .vscode dan docs/CODEX_STT.md khusus repo upstream. Tiga screenshot docs/ di-ignore.

## 2. Hanya ada di TopRouter (fitur TopRouter, dipertahankan) — per folder

```
     60 src/app
     58 tests/unit
     52 scripts
     51 src/lib
     32 (root)
     29 public
     27 open-sse/providers
     10 src/shared
      8 tests/e2e
      8 skills
      7 src/sse
      6 open-sse/services
      5 src/backend
      5 open-sse/executors
      4 open-sse/handlers
      1 tests/helpers
      1 tests/aliases-loader.mjs
      1 tester
      1 src/mitm
      1 open-sse/utils
      1 nginx
      1 deploy
      1 cli/hooks
```

Daftar lengkap: lihat /tmp/only_tr.txt saat laporan dibuat; ringkas per folder di atas.

## 3. Berbeda isi — per folder

```
    125 src/app
    105 gitbook
     81 tests/unit
     37 src/lib
     37 public
     27 src/shared
     14 src/sse
     10 skills
     10 open-sse/providers
     10 open-sse/handlers
     10 (root)
      9 open-sse/services
      8 open-sse/translator
      8 open-sse/executors
      8 cli/src
      7 src/mitm
      5 open-sse/utils
      4 i18n
      3 tests/translator
      3 src/i18n
      3 open-sse/config
      2 tests/__baseline__
      2 open-sse/shared
      2 cli/scripts
      2 cli/hooks
      1 tests/vitest.config.js
      1 tests/package.json
      1 src/proxy.js
      1 src/dashboardGuard.js
      1 scripts
      1 open-sse/AGENTS.md
      1 docs
      1 cli/package.json
      1 cli/cli.js
      1 cli/README.md
      1 cli/LICENSE
```

Perbedaan ini adalah modifikasi TopRouter (PostgreSQL, kebijakan API key, trace timeline, All Models, Basic Chat, dsb.) di atas kode upstream. Matriks per file perubahan upstream: TOPROUTER_UPSTREAM_SYNC_v0.6.3_matrix.tsv.

## 4. Daftar file berbeda isi

```
.env.example
.gitignore
CLAUDE.md
DOCKER.md
Dockerfile
README.md
cli/LICENSE
cli/README.md
cli/cli.js
cli/hooks/postinstall.js
cli/hooks/trayRuntime.js
cli/package.json
cli/scripts/build-cli.js
cli/scripts/buildMitm.js
cli/src/cli/api/client.js
cli/src/cli/menus/cliTools.js
cli/src/cli/menus/providers.js
cli/src/cli/terminalUI.js
cli/src/cli/tray/autostart.js
cli/src/cli/tray/tray.js
cli/src/cli/tray/tray.ps1
cli/src/cli/utils/modelSelector.js
custom-server.js
docker-compose.yml
docs/ARCHITECTURE.md
gitbook/app/[lang]/page.js
gitbook/components/DocsHeader.js
gitbook/constants/docsConfig.js
gitbook/content/en/deployment/cloud.md
gitbook/content/en/deployment/localhost.md
gitbook/content/en/faq.md
gitbook/content/en/features/combos.md
gitbook/content/en/features/quota-tracking.md
gitbook/content/en/features/smart-routing.md
gitbook/content/en/getting-started/installation.md
gitbook/content/en/getting-started/quick-start.md
gitbook/content/en/index.md
gitbook/content/en/integration/claude-code.md
gitbook/content/en/integration/cline.md
gitbook/content/en/integration/codex.md
gitbook/content/en/integration/continue.md
gitbook/content/en/integration/cursor.md
gitbook/content/en/integration/other-tools.md
gitbook/content/en/integration/roo.md
gitbook/content/en/providers/cheap.md
gitbook/content/en/providers/free.md
gitbook/content/en/providers/subscription.md
gitbook/content/en/troubleshooting.md
gitbook/content/es/deployment/cloud.md
gitbook/content/es/deployment/localhost.md
gitbook/content/es/faq.md
gitbook/content/es/features/combos.md
gitbook/content/es/features/quota-tracking.md
gitbook/content/es/features/smart-routing.md
gitbook/content/es/getting-started/installation.md
gitbook/content/es/getting-started/quick-start.md
gitbook/content/es/index.md
gitbook/content/es/integration/claude-code.md
gitbook/content/es/integration/cline.md
gitbook/content/es/integration/codex.md
gitbook/content/es/integration/continue.md
gitbook/content/es/integration/cursor.md
gitbook/content/es/integration/other-tools.md
gitbook/content/es/integration/roo.md
gitbook/content/es/providers/cheap.md
gitbook/content/es/providers/free.md
gitbook/content/es/providers/subscription.md
gitbook/content/es/troubleshooting.md
gitbook/content/ja/deployment/cloud.md
gitbook/content/ja/deployment/localhost.md
gitbook/content/ja/faq.md
gitbook/content/ja/features/combos.md
gitbook/content/ja/features/quota-tracking.md
gitbook/content/ja/features/smart-routing.md
gitbook/content/ja/getting-started/installation.md
gitbook/content/ja/getting-started/quick-start.md
gitbook/content/ja/index.md
gitbook/content/ja/integration/claude-code.md
gitbook/content/ja/integration/cline.md
gitbook/content/ja/integration/codex.md
gitbook/content/ja/integration/continue.md
gitbook/content/ja/integration/cursor.md
gitbook/content/ja/integration/other-tools.md
gitbook/content/ja/integration/roo.md
gitbook/content/ja/providers/cheap.md
gitbook/content/ja/providers/free.md
gitbook/content/ja/providers/subscription.md
gitbook/content/ja/troubleshooting.md
gitbook/content/vi/deployment/cloud.md
gitbook/content/vi/deployment/localhost.md
gitbook/content/vi/faq.md
gitbook/content/vi/features/combos.md
gitbook/content/vi/features/quota-tracking.md
gitbook/content/vi/features/smart-routing.md
gitbook/content/vi/getting-started/installation.md
gitbook/content/vi/getting-started/quick-start.md
gitbook/content/vi/index.md
gitbook/content/vi/integration/claude-code.md
gitbook/content/vi/integration/cline.md
gitbook/content/vi/integration/codex.md
gitbook/content/vi/integration/continue.md
gitbook/content/vi/integration/cursor.md
gitbook/content/vi/integration/other-tools.md
gitbook/content/vi/integration/roo.md
gitbook/content/vi/providers/cheap.md
gitbook/content/vi/providers/free.md
gitbook/content/vi/providers/subscription.md
gitbook/content/vi/troubleshooting.md
gitbook/content/zh-CN/deployment/cloud.md
gitbook/content/zh-CN/deployment/localhost.md
gitbook/content/zh-CN/faq.md
gitbook/content/zh-CN/features/combos.md
gitbook/content/zh-CN/features/quota-tracking.md
gitbook/content/zh-CN/features/smart-routing.md
gitbook/content/zh-CN/getting-started/installation.md
gitbook/content/zh-CN/getting-started/quick-start.md
gitbook/content/zh-CN/index.md
gitbook/content/zh-CN/integration/claude-code.md
gitbook/content/zh-CN/integration/cline.md
gitbook/content/zh-CN/integration/codex.md
gitbook/content/zh-CN/integration/continue.md
gitbook/content/zh-CN/integration/cursor.md
gitbook/content/zh-CN/integration/other-tools.md
gitbook/content/zh-CN/integration/roo.md
gitbook/content/zh-CN/providers/cheap.md
gitbook/content/zh-CN/providers/free.md
gitbook/content/zh-CN/providers/subscription.md
gitbook/content/zh-CN/troubleshooting.md
gitbook/package.json
gitbook/utils/markdown.js
i18n/README.ja-JP.md
i18n/README.ru.md
i18n/README.vi.md
i18n/README.zh-CN.md
next.config.mjs
open-sse/AGENTS.md
open-sse/config/appConstants.js
open-sse/config/providerModels.js
open-sse/config/runtimeConfig.js
open-sse/executors/antigravity.js
open-sse/executors/base.js
open-sse/executors/default.js
open-sse/executors/index.js
open-sse/executors/kiro.js
open-sse/executors/opencode-zen.js
open-sse/executors/opencode.js
open-sse/executors/qoder.js
open-sse/handlers/chatCore.js
open-sse/handlers/chatCore/nonStreamingHandler.js
open-sse/handlers/chatCore/requestDetail.js
open-sse/handlers/chatCore/sseToJsonHandler.js
open-sse/handlers/chatCore/streamingHandler.js
open-sse/handlers/imageProviders/index.js
open-sse/handlers/search/index.js
open-sse/handlers/sttCore.js
open-sse/handlers/systemoneCore.js
open-sse/handlers/videoProviders/vertex.js
open-sse/providers/capabilities.js
open-sse/providers/catalogOverride.js
open-sse/providers/customCapsOverride.js
open-sse/providers/pricing.js
open-sse/providers/registry/alims-intl.js
open-sse/providers/registry/index.js
open-sse/providers/registry/kiro.js
open-sse/providers/registry/opencode-zen.js
open-sse/providers/registry/opencode.js
open-sse/providers/shared.js
open-sse/services/accountFallback.js
open-sse/services/combo.js
open-sse/services/lazyRuntime.js
open-sse/services/model.js
open-sse/services/projectId.js
open-sse/services/systemoneRouter.js
open-sse/services/usage.js
open-sse/services/usage/codebuddy-cn.js
open-sse/services/usage/google.js
open-sse/shared/clineAuth.js
open-sse/shared/machineId.js
open-sse/translator/concerns/message.js
open-sse/translator/concerns/paramSupport.js
open-sse/translator/formats/gemini.js
open-sse/translator/formats/openai.js
open-sse/translator/index.js
open-sse/translator/request/antigravity-to-openai.js
open-sse/translator/request/gemini-to-openai.js
open-sse/translator/response/openai-to-antigravity.js
open-sse/utils/proxyFetch.js
open-sse/utils/requestLogger.js
open-sse/utils/sessionManager.js
open-sse/utils/streamHandler.js
open-sse/utils/streamHelpers.js
package.json
public/favicon.svg
public/i18n/literals/ar.json
public/i18n/literals/bn.json
public/i18n/literals/cs.json
public/i18n/literals/da.json
public/i18n/literals/de.json
public/i18n/literals/el.json
public/i18n/literals/es.json
public/i18n/literals/fa.json
public/i18n/literals/fi.json
public/i18n/literals/fr.json
public/i18n/literals/he.json
public/i18n/literals/hi.json
public/i18n/literals/hu.json
public/i18n/literals/id.json
public/i18n/literals/it.json
public/i18n/literals/ja.json
public/i18n/literals/km.json
public/i18n/literals/ko.json
public/i18n/literals/nl.json
public/i18n/literals/no.json
public/i18n/literals/pl.json
public/i18n/literals/pt-BR.json
public/i18n/literals/pt-PT.json
public/i18n/literals/ro.json
public/i18n/literals/ru.json
public/i18n/literals/sv.json
public/i18n/literals/th.json
public/i18n/literals/tl.json
public/i18n/literals/tr.json
public/i18n/literals/uk.json
public/i18n/literals/ur.json
public/i18n/literals/vi.json
public/i18n/literals/zh-CN.json
public/i18n/literals/zh-TW.json
public/icons/icon-192.svg
public/icons/icon-512.svg
scripts/test-combo-autoswitch.mjs
skills/9router-chat/SKILL.md
skills/9router-embeddings/SKILL.md
skills/9router-image/SKILL.md
skills/9router-stt/SKILL.md
skills/9router-tts/SKILL.md
skills/9router-video/SKILL.md
skills/9router-web-fetch/SKILL.md
skills/9router-web-search/SKILL.md
skills/9router/SKILL.md
skills/README.md
src/app/(dashboard)/dashboard/basic-chat/BasicChatPageClient.js
src/app/(dashboard)/dashboard/cli-tools/CLIToolsPageClient.js
src/app/(dashboard)/dashboard/cli-tools/[toolId]/ToolDetailClient.js
src/app/(dashboard)/dashboard/cli-tools/components/AntigravityToolCard.js
src/app/(dashboard)/dashboard/cli-tools/components/ApiKeySelect.js
src/app/(dashboard)/dashboard/cli-tools/components/ClaudeToolCard.js
src/app/(dashboard)/dashboard/cli-tools/components/ClineToolCard.js
src/app/(dashboard)/dashboard/cli-tools/components/CodexToolCard.js
src/app/(dashboard)/dashboard/cli-tools/components/CopilotToolCard.js
src/app/(dashboard)/dashboard/cli-tools/components/CoworkToolCard.js
src/app/(dashboard)/dashboard/cli-tools/components/DeepSeekTuiToolCard.js
src/app/(dashboard)/dashboard/cli-tools/components/DefaultToolCard.js
src/app/(dashboard)/dashboard/cli-tools/components/DroidToolCard.js
src/app/(dashboard)/dashboard/cli-tools/components/GenericCliToolCard.js
src/app/(dashboard)/dashboard/cli-tools/components/GrokBuildToolCard.js
src/app/(dashboard)/dashboard/cli-tools/components/HermesToolCard.js
src/app/(dashboard)/dashboard/cli-tools/components/JcodeToolCard.js
src/app/(dashboard)/dashboard/cli-tools/components/KiloToolCard.js
src/app/(dashboard)/dashboard/cli-tools/components/MitmServerCard.js
src/app/(dashboard)/dashboard/cli-tools/components/MitmToolCard.js
src/app/(dashboard)/dashboard/cli-tools/components/OpenClawToolCard.js
src/app/(dashboard)/dashboard/cli-tools/components/OpenCodeToolCard.js
src/app/(dashboard)/dashboard/cli-tools/components/ToolSummaryCard.js
src/app/(dashboard)/dashboard/cli-tools/components/codexConfig.js
src/app/(dashboard)/dashboard/combos/page.js
src/app/(dashboard)/dashboard/endpoint/EndpointPageClient.js
src/app/(dashboard)/dashboard/mitm/MitmPageClient.js
src/app/(dashboard)/dashboard/profile/page.js
src/app/(dashboard)/dashboard/providers/[id]/AddApiKeyModal.js
src/app/(dashboard)/dashboard/providers/[id]/AddCustomModelModal.js
src/app/(dashboard)/dashboard/providers/[id]/CompatibleModelsSection.js
src/app/(dashboard)/dashboard/providers/[id]/ConnectionRow.js
src/app/(dashboard)/dashboard/providers/[id]/CustomConfigCard.js
src/app/(dashboard)/dashboard/providers/[id]/ModelRow.js
src/app/(dashboard)/dashboard/providers/[id]/page.js
src/app/(dashboard)/dashboard/providers/components/ConnectionsCard.js
src/app/(dashboard)/dashboard/providers/page.js
src/app/(dashboard)/dashboard/providers/utils.js
src/app/(dashboard)/dashboard/proxy-pools/page.js
src/app/(dashboard)/dashboard/skills/page.js
src/app/(dashboard)/dashboard/token-saver/TokenSaverClient.js
src/app/(dashboard)/dashboard/translator/page.js
src/app/(dashboard)/dashboard/usage/components/ProviderLimits/index.js
src/app/(dashboard)/dashboard/usage/components/ProviderLimits/utils.js
src/app/(dashboard)/dashboard/usage/components/ProviderTopology.js
src/app/(dashboard)/dashboard/usage/components/RequestDetailsTab.js
src/app/(dashboard)/dashboard/usage/components/UsageChart.js
src/app/(dashboard)/dashboard/usage/page.js
src/app/api/auth/login/route.js
src/app/api/auth/saml/test/route.js
src/app/api/cli-tools/antigravity-mitm/route.js
src/app/api/cli-tools/claude-settings/route.js
src/app/api/cli-tools/cline-settings/route.js
src/app/api/cli-tools/codewhale-settings/route.js
src/app/api/cli-tools/codex-profiles/route.js
src/app/api/cli-tools/codex-settings/route.js
src/app/api/cli-tools/copilot-settings/route.js
src/app/api/cli-tools/cowork-mcp-tools/route.js
src/app/api/cli-tools/cowork-settings/route.js
src/app/api/cli-tools/crush-settings/route.js
src/app/api/cli-tools/deepseek-tui-settings/route.js
src/app/api/cli-tools/droid-settings/route.js
src/app/api/cli-tools/forge-settings/route.js
src/app/api/cli-tools/grok-build-settings/route.js
src/app/api/cli-tools/hermes-settings/hermesYaml.js
src/app/api/cli-tools/hermes-settings/route.js
src/app/api/cli-tools/jcode-settings/route.js
src/app/api/cli-tools/kilo-settings/route.js
src/app/api/cli-tools/omp-settings/route.js
src/app/api/cli-tools/openclaw-settings/route.js
src/app/api/cli-tools/opencode-settings/route.js
src/app/api/cli-tools/pi-settings/route.js
src/app/api/cli-tools/resolveApiKey.js
src/app/api/cli-tools/smelt-settings/route.js
src/app/api/combos/[id]/route.js
src/app/api/combos/presets/route.js
src/app/api/combos/route.js
src/app/api/headroom/restart/route.js
src/app/api/headroom/start/route.js
src/app/api/init/route.js
src/app/api/keys/[id]/route.js
src/app/api/keys/route.js
src/app/api/models/alias/route.js
src/app/api/models/custom/route.js
src/app/api/models/route.js
src/app/api/models/test/ping.js
src/app/api/models/test/route.js
src/app/api/oauth/[provider]/[action]/route.js
src/app/api/oauth/cursor/auto-import/route.js
src/app/api/oauth/xiaomi-mimo/api-key/route.js
src/app/api/providers/[id]/models/route.js
src/app/api/providers/[id]/overrides/route.js
src/app/api/providers/[id]/route.js
src/app/api/providers/[id]/test-models/route.js
src/app/api/providers/[id]/test/route.js
src/app/api/providers/[id]/test/testUtils.js
src/app/api/providers/route.js
src/app/api/providers/suggested-models/filters.js
src/app/api/providers/test-batch/route.js
src/app/api/providers/validate/route.js
src/app/api/proxy-pools/deno-deploy/route.js
src/app/api/settings/route.js
src/app/api/usage/[connectionId]/route.js
src/app/api/usage/chart/route.js
src/app/api/usage/request-details/route.js
src/app/api/usage/stats/route.js
src/app/api/usage/stream/route.js
src/app/api/v1/models/[...model]/route.js
src/app/api/v1/models/info/route.js
src/app/api/v1/models/route.js
src/app/api/v1/responses/compact/route.js
src/app/api/v1beta/models/[...path]/route.js
src/app/api/version/route.js
src/app/api/version/update/route.js
src/app/globals.css
src/app/landing/components/FlowAnimation.js
src/app/landing/components/Footer.js
src/app/landing/components/GetStarted.js
src/app/landing/components/HeroSection.js
src/app/landing/components/HowItWorks.js
src/app/landing/components/Navigation.js
src/app/landing/page.js
src/app/layout.js
src/app/login/page.js
src/app/manifest.js
src/dashboardGuard.js
src/i18n/RuntimeI18nProvider.js
src/i18n/preference.js
src/i18n/runtime.js
src/lib/auth/saml.js
src/lib/dataDir.js
src/lib/db/backup.js
src/lib/db/driver.js
src/lib/db/helpers/kvStore.js
src/lib/db/helpers/metaStore.js
src/lib/db/helpers/nullBytes.js
src/lib/db/index.js
src/lib/db/migrate.js
src/lib/db/migrations/001-initial.js
src/lib/db/migrations/index.js
src/lib/db/paths.js
src/lib/db/repos/aliasRepo.js
src/lib/db/repos/apiKeysRepo.js
src/lib/db/repos/combosRepo.js
src/lib/db/repos/connectionsRepo.js
src/lib/db/repos/disabledModelsRepo.js
src/lib/db/repos/nodesRepo.js
src/lib/db/repos/pricingRepo.js
src/lib/db/repos/proxyPoolsRepo.js
src/lib/db/repos/requestDetailsRepo.js
src/lib/db/repos/settingsRepo.js
src/lib/db/repos/usageRepo.js
src/lib/db/schema.js
src/lib/grokBuildConfig.js
src/lib/localDb.js
src/lib/mcp/stdioSseBridge.js
src/lib/modelCatalog/sync.js
src/lib/network/connectionProxy.js
src/lib/network/initOutboundProxy.js
src/lib/network/proxyTest.js
src/lib/oauth/providers/xiaomi-mimo.js
src/lib/oauth/services/kimchi.js
src/lib/oauth/utils/server.js
src/lib/requestDetailsDb.js
src/lib/tunnel/tailscale/tailscale.js
src/lib/updater/updater.js
src/mitm/cert/install.js
src/mitm/cert/rootCA.js
src/mitm/handlers/antigravity.js
src/mitm/handlers/base.js
src/mitm/handlers/copilot.js
src/mitm/manager.js
src/mitm/server.js
src/proxy.js
src/shared/components/ComboFormModal.js
src/shared/components/CursorAuthModal.js
src/shared/components/DonateModal.js
src/shared/components/EditConnectionModal.js
src/shared/components/Header.js
src/shared/components/Input.js
src/shared/components/Modal.js
src/shared/components/ModelSelectModal.js
src/shared/components/OAuthModal.js
src/shared/components/Sidebar.js
src/shared/components/UsageStats.js
src/shared/components/index.js
src/shared/components/layouts/DashboardLayout.js
src/shared/constants/cliTools.js
src/shared/constants/config.js
src/shared/constants/models.js
src/shared/constants/providers.js
src/shared/constants/skills.js
src/shared/hooks/useModelCaps.js
src/shared/services/bootstrap.js
src/shared/services/initializeApp.js
src/shared/utils/bulkAdd.js
src/shared/utils/machineId.js
src/shared/utils/providerIcon.js
src/shared/utils/selectableModels.js
src/shared/utils/ssrfGuard.js
src/shared/utils/usageGrouping.js
src/sse/handlers/chat.js
src/sse/handlers/embeddings.js
src/sse/handlers/fetch.js
src/sse/handlers/imageGeneration.js
src/sse/handlers/search.js
src/sse/handlers/stt.js
src/sse/handlers/systemone.js
src/sse/handlers/tts.js
src/sse/handlers/videoGeneration.js
src/sse/services/auth.js
src/sse/services/backgroundTokenRefresh.js
src/sse/services/keyAccess.js
src/sse/services/systemoneRouter.js
src/sse/services/tokenRefresh.js
tests/__baseline__/alias-baseline.json
tests/__baseline__/providers-baseline.json
tests/package.json
tests/translator/__snapshots__/golden-url-header.test.js.snap
tests/translator/antigravity-inline-text.test.js
tests/translator/golden-url-header.test.js
tests/unit/aggregator-providers-batch.test.js
tests/unit/antigravity-cache.test.js
tests/unit/antigravity-inline-data-chat.test.js
tests/unit/antigravity-quota-routing.test.js
tests/unit/api-key-visibility-guidance.test.js
tests/unit/bedrock-provider-api-secrets.test.js
tests/unit/cached-token-e2e.test.js
tests/unit/cached-token-usage.test.js
tests/unit/claude-header-forwarding.test.js
tests/unit/claude-quota-recovery.test.js
tests/unit/cli-build-artifacts.test.js
tests/unit/cloudflare-systemone.test.js
tests/unit/codebuddy-intl-test-config.test.js
tests/unit/codex-profiles.test.js
tests/unit/codex-quota-recovery.test.js
tests/unit/codex-refresh-token.test.js
tests/unit/codex-registry-model-routing.test.js
tests/unit/codex-settings-refresh.test.js
tests/unit/codex-stt-persisted-refresh.test.js
tests/unit/combo-capabilities.test.js
tests/unit/combo-caps-resolver.test.js
tests/unit/combo-credit-fallback.test.js
tests/unit/combo-fusion.test.js
tests/unit/commandcode-executor.test.js
tests/unit/commandcode-live-models.test.js
tests/unit/compatible-provider-connections.test.js
tests/unit/db-benchmark.test.js
tests/unit/db-concurrent.test.js
tests/unit/db-driver-chain.test.js
tests/unit/db-migration-chain.test.js
tests/unit/db-null-byte-params.test.js
tests/unit/db-sqlite-vs-lowdb.test.js
tests/unit/embeddings.cloud.test.js
tests/unit/gemini-live-stt.test.js
tests/unit/gemini-native-endpoint.test.js
tests/unit/gemini-request-tool-results.test.js
tests/unit/grok-build-config.test.js
tests/unit/headroom-responses-format.test.js
tests/unit/hermes-yaml.test.js
tests/unit/kenari-deepseek-vision-zed-modal.test.js
tests/unit/key-access-handlers.test.js
tests/unit/key-access-migration.test.js
tests/unit/kimi-usage.test.js
tests/unit/kiro-external-idp.test.js
tests/unit/kiro-image-forwarding.test.js
tests/unit/minimax-live-models.test.js
tests/unit/model-catalog-scope.test.js
tests/unit/model-routing.test.js
tests/unit/model-select-deactivated-provider.test.js
tests/unit/model-test-routing.test.js
tests/unit/monaco-version.test.js
tests/unit/nace-systemone-provider.test.js
tests/unit/nvidia-params.test.js
tests/unit/oauth-cursor-auto-import.test.js
tests/unit/ollama-local-embeddings.test.js
tests/unit/ollama-systemone.test.js
tests/unit/openai-to-claude.test.js
tests/unit/opencode-executor-proxy-forwarding.test.js
tests/unit/opencode-free-tool-choice.test.js
tests/unit/opencode-muse-spark-thinking.test.js
tests/unit/opencode-overload-retry.test.js
tests/unit/opencode-session.test.js
tests/unit/opencode-settings-effort-variants.test.js
tests/unit/opencode-wreq-proxy-routing.test.js
tests/unit/opencode-zen-free-tier.test.js
tests/unit/opencode-zen-models.test.js
tests/unit/provider-test-models-routing.test.js
tests/unit/qoder-proxy-replay.test.js
tests/unit/quota-tracker-url-param.test.js
tests/unit/request-details-tab.test.js
tests/unit/runtime-install-scope.test.js
tests/unit/saml.test.js
tests/unit/security-audit.test.js
tests/unit/ssrf-guard-hardening.test.js
tests/unit/strict-proxy-enforcement.test.js
tests/unit/token-refresh-generic.test.js
tests/unit/usage-api-key-attribution.test.js
tests/unit/usage-release-rate-limit.test.js
tests/unit/usage-route-lease.test.js
tests/unit/v1-models-combo-context.test.js
tests/unit/xai-oauth-service.test.js
tests/vitest.config.js
```

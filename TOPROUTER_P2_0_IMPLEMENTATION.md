# TopRouter P2.0 Security and Admission Implementation

Date: 8 October 2026. Host: sirobo-rdc1. Path: /home/sirobo/toprouter.

## Completed
1. Fixed backend rate limiter: the previous check could never reject because remaining quota was clamped to zero before checking for a negative count.
2. Added per-peer-IP and per-credential RPM enforcement on backend V1 and V1beta. Defaults: IP 1000/minute, API key 600/minute; override with RATE_LIMIT_MAX, RATE_LIMIT_KEY_MAX, RATE_LIMIT_WINDOW_MS.
3. Added Redis Lua atomic increment-plus-expiry; bounded process-local fallback if Redis is unavailable. A successful production Redis PONG was verified. Fallback mode is local, not distributed.
4. Backend takes IP from TCP socket or the sanitized x-9r-real-ip stamp of the local Next proxy. Arbitrary X-Forwarded-For is not trusted. Redis labels are SHA-256 fingerprints rather than raw keys or IPs.
5. Responses exceeding the limit now include HTTP 429 and Retry-After.
6. Added database migration version 5: keyHash and keyLast4 with unique index. Old API keys backfilled with fingerprints and remain valid; no automatic revocation.
7. New keys use a cryptographically secure 32-byte secret and are stored as SHA-256 fingerprints plus a non-secret placeholder for the legacy nonnullable key column. The raw key is returned only once, upon creation or rotation.
8. Explicit operator rotation endpoint: authenticated POST /api/keys/{id}?action=rotate. Existing key stops authenticating after rotation.
9. Updated Endpoint dashboard for one-time copy, masked key display, legacy compatibility and explicit rotation confirmation. First-install automatic key generation now shows the one-time value.
10. CLI selectors that expect raw secrets skip hashed-only entries instead of installing placeholder strings. New keys must be pasted manually into these tools when first generated. Old CLI settings remain valid until deliberately rotated.

## Local reference sources
- Higress: rate-limit diagnostics.
- OctaFuse: key admission and staged migration.
- GPT-Load: access key lifecycle and safe retries.
- AxonHub: safe logging of credential-bearing requests.
- New API: access-token control design.

## Verification
- Private PostgreSQL custom-format backup created under .p2-backups/toprouter-before-p2-*.dump, mode 600; pg_restore --list verified 24 tables.
- Production schema version 5; nine historic keys remain active and all nine have fingerprint backfills. No key values were printed.
- Redis ping PONG confirmed.
- Real HTTP staging (backend 3031) with limit 2: 200, 200, 429, 429; Retry-After returned.
- Four rate limit unit tests, two isolated key lifecycle tests, thirteen P0/P1 Node tests and eight existing combo/fallback Vitest tests passed.
- Next production build successful; 18/18 isolated authenticated API integration checks passed.
- Live smoke: /api/health 200, /v1/models 200 via frontend and backend, anonymous /api/keys 401, trace 401, performance 401.
- ai.otomasi.app health 200, dashboard redirect 307 and anonymous keys 401.
- PM2 production frontend 20128 and backend 3030 online, tracing enabled.
- New release at .next-p2-prod/standalone/custom-server.js; prior P1 preserved at .next-p1-prod/standalone/custom-server.js.

## Boundaries and unfinished work
- Legacy keys STILL exist in plaintext until individually rotated. Do not call current storage universal hash-at-rest.
- CLI cards cannot retrieve a new hashed secret after its one-time display. Copy and save the key when presented.
- Model-specific TPM limits, durable per-user dollar budgets, multi-tenant RBAC and cross-instance limits during Redis downtime are not implemented by P2.0.
- Next middleware rateLimiter utility is separate; backend admission covers direct /v1 and /v1beta paths.
- Existing operator-enabled payload trace can include private prompt content; P0 redaction is heuristic. Metadata-default retention and operator audit are still recommended.
- Live paid provider inference and full operator-authenticated browser visual QA were not performed. No production keys were deliberately rotated.

## Rollback
- Production PM2_HOME is /home/sirobo/.pm2.
- Script scripts/deploy-p2-production.cjs performs guarded cutover from a recognized P1 runtime, saves PM2 dump and can restore prior frontend plus P1 backend source modules on deployment failure.
- Additive migration version 5 does not drop legacy columns or invalidate P1 backend. Restoring PostgreSQL from its private pre-release backup is a separate, privileged operation.
- Do not run the cutover script again on an already-upgraded P2 runtime; its precondition rejects that state.
- The .p2-backups directory and release builds are excluded from Git.

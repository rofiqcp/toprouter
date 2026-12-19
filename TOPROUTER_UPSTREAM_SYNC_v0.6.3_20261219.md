# Sinkronisasi penuh 9Router v0.6.3 → TopRouter 0.6.3 (19 Desember 2026)

## Ringkasan

- Upstream terbaru `decolua/9router` per 19 Des 2026 15:31 WIB: **v0.6.3** (`44e0aa4f`, 15 Des 2026). Tidak ada commit lebih baru di `master`.
- Baseline: 9Router v0.5.123 (`5ae63d22`). Rentang yang diintegrasikan: 120 commit (rilis v0.5.131, v0.6.1, v0.6.2, v0.6.3).
- Sinkronisasi 18 Des hanya membawa 121 dari 439 file upstream yang berubah. Sinkronisasi ini menuntaskan sisanya.
- Versi TopRouter: **0.5.123 → 0.6.3** (`package.json`, `package-lock.json`, `cli/package.json`, fallback `APP_VERSION` di `src/backend/server.js`).
- Titik rollback git: tag `rollback/pre-9router-v0.6.3-full-20261219` (= commit `1be6338f`, sumber yang sama dengan rilis produksi `toprouter-releases/20261218-residual`).
- Matriks per file: `TOPROUTER_UPSTREAM_SYNC_v0.6.3_matrix.tsv`.

## Status 439 file upstream (v0.5.123 → v0.6.3)

| Status | Jumlah |
|---|---|
| Sudah identik dengan upstream sebelum sinkronisasi ini | 121 |
| Diadopsi utuh (TopRouter belum mengubah file / file baru upstream) | 144 |
| Merge 3-arah otomatis tanpa konflik | 52 |
| Merge manual (konflik diselesaikan, 315 bagian) | 117 |
| Tidak diadopsi (alasan tercatat) | 5 |

Tidak diadopsi:
- `open-sse/services/claudeTlsClient.js` dan pemakaiannya di `open-sse/executors/default.js`: meniru sidik jari TLS Claude Code agar lalu lintas pihak ketiga tidak terbedakan. Bertentangan dengan TR-13 (tidak memalsukan client atau menghindari pembatasan layanan). Claude OAuth tetap memakai jalur fetch native.
- `tests/unit/oauth-reconnect-connection.test.js`: tes upstream berbasis SQLite tanpa admin auth; perilaku yang sama diuji di `tests/unit/toprouter-oauth-reconnect.test.js` (PostgreSQL, same-account check).
- 3 screenshot `docs/screenshots/api-keys-ux/*` (folder `docs/*` di-ignore).

## Keputusan merge penting (fitur TopRouter dipertahankan)

- **PostgreSQL (TR-01):** fitur API key upstream (note, limit periode, expiry) diport ke PostgreSQL. Migrasi baru `011-api-key-limits` menambah kolom `note`, `limitType`, `limitValue`, `limitReset`, `expiresAt` (nullable, `IF NOT EXISTS`) dan indeks `idx_uh_key_ts`. `getApiKeyPeriodUsage` mencocokkan fingerprint key (`fp:` + sha256) sehingga limit berlaku juga untuk key yang disimpan sebagai hash. Kebijakan key TopRouter (`policy`, rotasi, hash-only) tetap.
- **Key access:** pemeriksa upstream `isRestrictedKeyModelAllowed` dipakai gateway; helper TopRouter untuk tes model dashboard diganti nama menjadi `isKeyAllowListModelAllowed` (sebelumnya bentrok nama dan terdeklarasi dua kali).
- **Pending/live tracker:** memakai handle per request dari upstream (`finish`/`touch`, idle 15 menit) dengan identitas `direct:<provider>` dan snapshot pending TopRouter tetap ada.
- **Gateway (TR-08/TR-09):** fallback request-scoped, cooldown bersama, trace timeline, stream capture tetap; ditambah perbaikan upstream (custom prompt Codex, `classifyClaudeError`, veto retry 429 Antigravity, penutupan pending setelah respons selesai).
- **SSRF/keamanan:** aturan yang lebih ketat dipertahankan (searxng saja yang boleh origin terkonfigurasi; redirect lintas origin membuang header/body).
- **Katalog:** `CATALOG_VERSION` tetap 4 (upstream 3); harga varian `:free` tidak bisa mewarisi harga model berbayar.
- **OAuth reconnect:** tetap dibatasi allow-list TopRouter (`github`, `gemini-cli`) dengan same-account check; reconnect ChatGPT/Google AI Ultra upstream belum diaktifkan.
- **UI:** desain glass upstream diambil; item TopRouter (All Models, Basic Chat, Import/Test/Delete All, kebijakan key, pagination combo, `prefetch={false}`, warm-up link) dipertahankan. `ModelSelectModal` tetap versi ringan TopRouter.
- **Provider baru upstream** (ChatGPT plan, Google AI Ultra, OpenCode Console OAuth, OpenDesign OAuth, Mistral executor, Cursor session, dsb.) tersedia tetapi tidak aktif sampai pengguna menghubungkan akunnya. Catatan: Google AI Ultra masuk lewat login Google milik OpenCode (diungkap di notice provider) — tinjau terhadap TR-13 sebelum dipakai.
- **Dependency:** `wreq-js` ^3.3.0 (sudah terpasang). `subset-font` (dev, hanya untuk skrip `icons:subset`) belum dipasang.

## Hasil uji

- Build produksi `next build --webpack`: berhasil (157 halaman).
- Vitest penuh (DB `toprouter_test`): 5.537 lulus. Kegagalan yang tersisa sama dengan versi sebelum sinkronisasi atau tes live jaringan (`mimo-free.live`). Kegagalan akibat merge diperbaiki: mock `AI_PROVIDERS` di 3 tes upstream baru, 2 tes verifikasi sumber disesuaikan dengan UI v0.6.3, tes pending diperbarui ke API handle.
- Tes node (`*.test.mjs`): 16 dari 20 file lulus; 4 file gagal identik dengan versi sebelum sinkronisasi (p2-catalog-maintenance, p1-model-jobs, request-group-repository-p1, p2-api-keys-isolated).
- ESLint: tidak ada parsing error; temuan react-hooks lama tetap.

## Deploy dan rollback

Lihat bagian deploy di laporan thread. Rollback cepat: `git checkout rollback/pre-9router-v0.6.3-full-20261219`, `npm run build`, lalu restart proses pm2 `toprouter`, `toprouter-admin-backend`, `toprouter-backend`, `toprouter-model-worker`. Backup database sebelum migrasi 011: `backup-toprouter-db-pre-v0.6.3-20261219.dump` (pg_dump format custom; pulihkan dengan `pg_restore --clean -d toprouter`). Migrasi 011 hanya menambah kolom nullable sehingga versi lama tetap berjalan di skema baru.

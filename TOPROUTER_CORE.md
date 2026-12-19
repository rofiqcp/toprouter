# TopRouter — Kontrak Fitur Inti dan Sinkronisasi Upstream

## 1. Prinsip pengembangan

TopRouter adalah pengembangan 9Router yang tetap mengikuti rilis upstream resmi `https://github.com/decolua/9router`. Gunakan upstream terbaru sebagai referensi utama untuk provider, protokol, model, fitur, performa, UI, perbaikan bug, dan keamanan. Fitur inti TopRouter di bawah merupakan kontrak perilaku yang wajib dipertahankan, bukan pembekuan desain atau implementasi. Kode, desain, struktur modul, dependency, dan algoritma boleh diganti jika kompatibilitas, fungsi, keamanan, serta data pengguna tetap terjaga atau meningkat. Jika upstream menyediakan solusi yang lebih baik, adopsi dan sesuaikan; hindari duplikasi dua implementasi.

## 2. Kontrak fitur wajib

| ID | Fitur inti | Ketentuan yang harus dipertahankan | Lokasi acuan saat ini |
|---|---|---|---|
| TR-01 | PostgreSQL native | PostgreSQL merupakan sumber data utama. Tanpa fallback SQLite, sql.js atau db.json untuk state produksi. Migrasi incremental, transaksi, pooling, integritas referensi, persistensi dan kompatibilitas data lama. | `src/lib/db/driver.js`, `pool.js`, `schema.js`, `migrations/`, `repos/` |
| TR-02 | Arsitektur terpisah | Frontend, admin API, inference SSE, model-job worker terisolasi; streaming tidak boleh memblokir dashboard. Pertahankan reverse proxy, pembatasan akses internal, health check dan kompatibilitas endpoint publik. | `custom-server.js`, `src/backend/`, `scripts/model-worker.mjs` |
| TR-03 | Cache dan performa | Pertahankan Redis cache/koordinasi yang ada, invalidasi yang tepat, concurrency dan efisiensi query; jangan gunakan cache sebagai pengganti data PostgreSQL. | `src/lib/cache.js`, `src/lib/db/`, routing engine |
| TR-04 | Import All | Tersedia pada halaman provider dan katalog All Models. Discovery katalog live, deduplikasi, status aktif, metadata/capability/token limit, restorasi model yang sengaja diimpor kembali. Jangan mengarang ketersediaan atau mengaktifkan model berbayar otomatis. | `src/app/(dashboard)/dashboard/providers/[id]/page.js`, `all-models/page.js`, `src/app/api/models/`, `src/lib/models/modelJobs.js` |
| TR-05 | Delete All | Tersedia per provider dan katalog global; hapus/nonaktifkan model sesuai scope, pertahankan kredensial provider, konfigurasi di luar scope, serta data historis. Konfirmasi operasi destruktif; impor ulang harus dimungkinkan. | provider page, All Models, `src/app/api/models/custom/`, `disabled/`, `model-jobs/` |
| TR-06 | Test All | Uji inference riil per model; status akses, reply, HTTP/error, latency dan hasil tersimpan. Model listing bukan bukti callable. Pekerjaan global dapat berjalan terpisah dari halaman; checkpoint, pembatalan dan kelanjutan sesuai kemampuan job. Hormati kuota dan batas biaya, jangan mengirim paid inference tanpa persetujuan yang berlaku. | provider page, All Models, `src/app/api/models/test/`, `test-state/`, `src/lib/models/modelJobs.js` |
| TR-07 | Pengelolaan model lengkap | Custom model, alias, activate/deactivate, filter jenis model, model capability, thinking levels, input/output/context limit, harga, token limits override, katalog dinamis dan pemilihan model pada Combo/CLI. | `open-sse/providers/`, `src/app/api/v1/models/`, `src/lib/models/`, `src/lib/db/repos/aliasRepo.js` |
| TR-08 | Combo dan Smart Routing | Pertahankan nested combo, model/account fallback, strategi routing, sticky/rotation, batas token, health/cooldown, request-scoped errors, failover tanpa duplikasi jawaban. Nama combo dan konfigurasi pengguna (termasuk plan/agent/round bila ada) tetap valid. | `open-sse/services/combo.js`, `src/sse/`, `src/lib/comboPresets.js`, `src/lib/db/repos/combosRepo.js` |
| TR-09 | Gateway dan protokol | Pertahankan Chat Completions, Responses, Messages, Gemini, streaming/non-streaming, tool calls/results, reasoning, multimodal dan endpoint kompatibel sesuai kemampuan provider. Tidak boleh menghapus tools untuk memalsukan kompatibilitas. | `src/app/api/v1/`, `v1beta/`, `open-sse/handlers/`, `executors/`, `translator/` |
| TR-10 | Benchmark | Quick diagnostics, benchmark akademik/intelligence/coding, stability, native protocol, conformance, preflight, canary, leaderboard, histori hasil, metrik terukur dan job worker. Pisahkan hasil nyata dari estimasi atau data katalog. | `src/app/api/benchmark/`, `src/lib/models/benchmark*`, `academic*`, All Models |
| TR-11 | Observability | Usage, biaya, token/cached token, throughput, latency/TTFT jika tersedia, request group/attempt trace, log, performance, live pending, statistik provider/model/key, quota tracker dan auto-ping. Redaksi rahasia serta isolasi akses wajib. | `src/app/api/usage/`, `src/lib/db/repos/usageRepo.js`, dashboard usage, `open-sse/services/usage/` |
| TR-12 | API key dan keamanan | Model access allowlist, kebijakan key, admission, fingerprint/hash, expiry/kuota sesuai fitur, rate limit, login, sesi, credential vault, OAuth, proxy dan SSRF guard. Pertahankan identitas serta akses key lama sampai rotasi sah. | `src/lib/auth/`, `src/lib/db/credentialVault.js`, `src/lib/db/repos/admissionRepo.js`, `src/app/api/keys/` |
| TR-13 | Provider dan kredensial | Semua provider TopRouter yang masih didukung dipertahankan; discovery live, multi-account, refresh token, quota status, enabled state, koneksi API-key/OAuth, custom compatible nodes dan proxy pool. Provider yang resmi dihentikan diberi status yang jujur; tidak memalsukan client atau menghindari pembatasan layanan. | `open-sse/providers/registry/`, `src/lib/oauth/`, `src/app/api/providers/` |
| TR-14 | OpenCode | Pertahankan katalog CLI dinamis untuk model free yang resmi terdeteksi, filter paid/foreign model, status stale dan pemeriksaan inference. Jalur native bridge yang sah tidak mengklaim function calling eksternal bila hanya text chat; gunakan jalur API/provider yang mendukung tools dan sesuai ketentuan layanan. | `open-sse/services/opencodeFreeCatalog.js`, `open-sse/executors/opencode.js`, `scripts/opencode-native-bridge.cjs` |
| TR-15 | Integrasi CLI/agent | Pertahankan konfigurasi Hermes (profiles, model, endpoint, key, token limits), OpenCode, Codex, Claude Code serta CLI lain yang sudah terdaftar. Jangan mengubah konfigurasi pengguna tanpa kebutuhan migrasi. | `src/app/api/cli-tools/`, dashboard CLI Tools, `cli/` |
| TR-16 | Media dan tool pendukung | Pertahankan STT, TTS, embedding, image, video, web search/fetch, System One dan media combo yang tersedia; routing berdasarkan jenis model serta capability nyata. | `open-sse/handlers/`, `src/app/api/v1/`, dashboard media providers |
| TR-17 | Token Saver | Pertahankan RTK, Headroom, Caveman, Ponytail dan custom prompt. Fail-open, jangan merusak isi file yang diperlukan Edit atau output kegagalan pengujian. Jangan menonaktifkan kontrol keamanan provider. | `open-sse/rtk/`, dashboard token-saver |
| TR-18 | UX dashboard | Pertahankan halaman dan aksi TopRouter yang berguna, pilihan model, preferensi pengguna, pagination/filter, status nyata, responsivitas dan kinerja. Desain visual upstream yang lebih baik boleh menggantikan desain lokal jika fungsi tetap tersedia. | `src/app/(dashboard)/`, `src/shared/` |

## 3. Aturan sinkronisasi 9Router

1. Fetch `origin` dan `upstream` sebelum integrasi; identifikasi rilis/commit terbaru, baseline upstream terakhir, serta checkpoint lokal. Jangan menganggap angka versi package sebagai bukti semua fitur upstream sudah terintegrasi.
2. Simpan diff upstream, diff custom TopRouter, dan matriks file/commit. Jika tidak ada common ancestor, pakai baseline resmi yang eksplisit. File yang sama dengan baseline lokal dapat diadopsi setelah review; file divergen wajib port perubahan secara semantik. File baru dan dependency terkait diperiksa sebagai satu unit.
3. Kerjakan per domain dalam commit kecil yang dapat di-revert. Hindari merge unrelated histories, reset hard, penggantian total direktori, atau menyalin schema SQLite ke PostgreSQL. Jangan menyalin kredensial, database runtime, hasil benchmark sensitif, cache atau build output ke Git.
4. Setiap fitur baru upstream harus berstatus diadopsi, diadaptasi, sudah ekuivalen, ditunda karena dependency, atau tidak relevan karena alasan teknis yang tercatat. Klasifikasi file bukan bukti fitur berjalan. Integrasikan peningkatan keamanan segera setelah kompatibilitas tervalidasi.
5. Prioritas: keamanan/dependency dan transport; gateway/failover/streaming; provider & catalog; model jobs/benchmark/usage; API key & PostgreSQL; token saver/media; dashboard UX. Urutan dapat berubah untuk memenuhi dependency dan mengurangi risiko.
6. Sebelum deployment: backup yang relevan, uji migrasi pada PostgreSQL khusus test, build terisolasi, uji kontrak inti, smoke test staging, lalu rollout bertahap dan rollback plan. Jangan mengganti layanan aktif bila build atau gate gagal.
7. Setelah deployment: cek health frontend/admin/backend, worker, bridge, API model list, streaming/tool call, bulk actions pada data test, quota/usage dan log. Pastikan tidak ada regresi atau biaya inference yang tidak diotorisasi. Catat commit upstream yang sudah terintegrasi, hasil uji dan status deployment. Jangan menaikkan versi klaim penuh sebelum audit fitur selesai.

## 4. Gate pengujian minimum

- PostgreSQL: `db-postgres-required.test.js`, migration chain, `token-limits.test.js`, key access/policy; gunakan DB test terpisah berakhiran `_test`.
- Model: catalog concurrency/scope, model jobs, disabled/custom model, OpenCode live catalog, native executor dan v1 catalog. Uji Import All → Test All → Delete All → restore pada fixture, tidak pada model produksi.
- Gateway: combo request-scoped fallback, smart routing, strict combo, streaming, Responses, tool round-trip, concurrency dan cancellation.
- Benchmark/usage: model benchmark, native protocol, maintenance, request trace, live pending dan key attribution.
- Integrasi: Hermes profiles/YAML, CLI configs, provider registry/capability, RTK/Headroom dan media protocol sesuai perubahan.
- Build dan smoke test wajib menggunakan konfigurasi staging; full test dibandingkan baseline aktual. Test gagal, test tidak dijalankan, dan hasil parsial harus dibedakan.

## 5. Baseline integrasi

- Checkpoint fitur TopRouter: `2f45d413b3527ee57e37af4019fe895cf5c6f21b` (18 Desember 2026).
- Upstream terintegrasi penuh: 9Router v0.6.3 (`44e0aa4ffabc1ea8665b12a5de2a5bfb127a9cfd`), 19 Desember 2026; TopRouter versi 0.6.3. Baseline sebelumnya: v0.5.123 (`5ae63d22847e07042e235b40e1d926b65e509013`).
- Laporan dan matriks file: `TOPROUTER_UPSTREAM_SYNC_v0.6.3_20261219.md`, `TOPROUTER_UPSTREAM_SYNC_v0.6.3_matrix.tsv`. Diff dapat dibuat ulang dari tag `v0.5.123`, `v0.6.3` (remote `upstream`) dan `rollback/pre-9router-v0.6.3-full-20261219`.
- Sinkronisasi berikutnya memakai v0.6.3 sebagai baseline upstream.
- Rilis upstream berikutnya tetap harus diikuti; referensi di atas adalah titik awal, bukan batas versi.

Kontrak ini merupakan acuan utama TopRouter. Instruksi atau dokumentasi upstream lama yang bertentangan dengan kontrak ini harus disesuaikan sebelum perubahan diterapkan.

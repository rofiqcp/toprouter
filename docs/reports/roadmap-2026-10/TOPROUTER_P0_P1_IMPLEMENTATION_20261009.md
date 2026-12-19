# TopRouter — P0 Safety Deployment + P1 Reliability Upgrade

Tanggal: 9 Oktober 2026
Host: sirobo | Source: /home/sirobo/toprouter
Produksi: https://ai.otomasi.app/dashboard/all-models
Build: .next-p0-safe-prod | Rollback: .next-p1-persistence-prod
Roadmap basis: TOPROUTER_AUDIT_UPGRADE_PLAN_20261009.md

## Status: DIIMPLEMENTASIKAN dan DIPASANG KE PRODUKSI

### P0 — Global job exclusivity
- Database index mj_one_active_global menjamin paling banyak satu job mutasi aktif dalam state queued/running/pausing/paused/cancelling, lintas SEMUA jenis pekerjaan.
- Berlaku pada SQLite dan PostgreSQL; constraint menutup race createJob(import-all) dan createJob(deactivate-all) yang sebelumnya terkonfirmasi.
- createJob menangani benturan job sebagai conflict 409; idempotent hanya untuk job berjenis dan beropsi identik.
- jobAction kini menolak invalid state dengan HTTP 409, id tidak dikenal 404.

### P0 — Test All paid safety
- Test All memerlukan pilihan explicit maxRequests (1–10000), maxEstimatedUsd (>0, maksimal USD 100), maxOutputTokens (16–1024), allowPaid=true, allowUnknownPrice opt-in.
- Backend menolak konfigurasi maxModels > maxRequests.
- Worker menyimpan pre-dispatch reservations secara atomik dalam modeljobdispatches. Database transaksi dan penguncian row mencegah overspend terhadap batas request atau estimator jika ada dua pemanggil paralel.
- Sebelum tiap test, worker membaca tarif input/output terkonfigurasi dan membuat perkiraan dari 512 input token + batas output; jika tak ada tarif dan allowUnknownPrice=false, tidak ada request dikirim.
- Model yang tidak dikirim karena biaya/harga atau batas request dicatat Skipped, tidak disimpan sebagai Failed pada modelcatalog. Timestamp hasil uji sebelumnya tetap dipertahankan.
- Test All tidak auto-retry request in-flight setelah crash. Job ledger tercatat di PostgreSQL.
- Endpoint ping menerima batas maxOutputTokens dari job, default penggunaan endpoint manual tetap 1024.
- UI menampilkan batas jumlah request, output token, estimasi USD, dan checkbox terpisah untuk mengizinkan model tanpa tarif.

PENTING: USD berdasarkan tarif konfigurasi dan asumsi input token, tidak identik dengan invoice provider. Jika opsi allowUnknownPrice diaktifkan, USD biaya nyata tidak dibatasi dengan pasti. Max request tetap dibatasi.

### P1 — User experience / schedule
- All Models: preflight benchmark stale diinvalidate menggunakan fingerprint semua parameter; saat parameter berubah estimasi lama tidak muncul dan harus di-review ulang.
- Polling katalog dan job menggunakan AbortController untuk membatalkan request lama dan menghindari tampilan hasil pencarian yang datang terlambat. Polling tidak dilakukan saat dokumen hidden, melanjutkan ketika tab kembali aktif.
- Scheduled catalog refresh yang berhasil diklaim tetapi gagal membuat job tidak lagi ditunda satu interval penuh; compare-and-swap menunda ulang 60 detik tanpa menimpa edit operator.
- Tidak mengubah Combo/Smart Routing. Routing tetap shadow; benchmark canary 0%.

## Bukti pengujian
- Node regression **64/64 PASS** (P0 race, state 409/404, pre-dispatch ledger, no unknown rate dispatch, scheduler retry).
- Combo Vitest **11/11 PASS**.
- Import All + Test All isolated E2E: dua akun, 12 model unik, restart tengah impor, hasil uji 11 model (8 success/3 expected failure), persisted across new Node process. Extra fail-closed test: 11 unpriced model Skipped, zero new network dispatch.
- Worker test isolated: pause, restart and resume, 3 model tests, max parallel 1.
- Playwright NEW standalone build: Test All button disabled if max models > requests, benchmark 5-request estimate hidden after parameter changed, then refreshed to 10; persistence 2 isolated browser sessions PASS.
- Production PM2 deployment cutover precheck PASS and deploy PASS with previous standalone artifact and PM2 snapshot for rollback.
- Database PostgreSQL check AFTER deploy: model count 2347, globalIndex=1, activeJobs=0, dispatches=0. No production paid inference triggered.
- Production 2 fresh authenticated browser sessions: 2347 models, Import All historical job 68 accounts/50 success/18 provider-list failures, 2943 provider-advertised entries, 68 per-account saved details unchanged.
- Full production dashboard Playwright: **28/28 screens 200, zero page errors/overflow, zero failed UI assertions**.
- Private screenshots and test JSON: .qa-p0-safe/TopRouter_P0_Safety_QA_20261009.zip.
- PG dump before cutover verified: .p2-backups/toprouter-before-p2-2026-10-09T02-30-55-181Z.dump.
- Public health after deployment: HTTP 200; toprouter frontend/backend/model-worker online.

## Belum selesai — jangan dianggap sudah diterapkan
1. P1: migrasi dua jalur Test All dalam halaman detail provider dari loop browser ke worker, sinkronisasi per-provider model test state.
2. P1: perbaikan 18 akun provider bermasalah HTTP 400/401/404/katalog kosong, detail job pagination >200, Delete All snapshot/undo, React hooks lint lintas semua halaman.
3. P2: distributed half-open across all provider instances dan active canary terukur, authoritative billed cost ledger, multimodal trace/benchmark, tenant RPM/TPM/budget.
4. P3: visual routing policy builder, safe cache, model playground, RBAC, HA workers, guardrails.
5. P0: walaupun estimator dan request cap sekarang ditegakkan, invoice-real cap tidak dapat dijanjikan untuk unknown pricing, cache, reasoning, atau media units. Perlindungan tambahan per-tenant spending perlu pipeline billing resmi.

Untuk tahap berikutnya: lanjutkan P1 migrasi per-provider Test All, lalu failure-provider diagnostics, kemudian P2/P3 dengan pengujian terukur. Jangan otomatis mengaktifkan model-routing canary atau menjalankan inferensi berbayar skala besar.

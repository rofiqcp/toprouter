# TopRouter OpenCode Live-Catalog Fix — Release Audit

**Tanggal:** 25 Oktober 2026 (Asia/Jakarta)
**Server:** sirobo — /home/sirobo/toprouter
**Aplikasi:** https://ai.otomasi.app/dashboard/providers/opencode
**Artefak PM2:** /home/sirobo/toprouter/.next-opencode-fix-prod/standalone/custom-server.js

## Status yang terverifikasi

- Database PostgreSQL dibackup dalam format pg_dump custom (137 MB) di /home/sirobo/backups/toprouter-opencode-20261025-1408/toprouter.pgcustom. Arsip dapat dibaca pg_restore -l.
- Perubahan lokal tracked sebelum patch disimpan di /home/sirobo/backups/toprouter-opencode-20261025-1408/worktree-tracked.patch beserta snapshot file dirty. Tidak dilakukan reset/clean.
- Branch perbaikan terisolasi: fix/opencode-free-20261025, commit 05ac9578.
- Patch 13 file: katalog publik hanya model free terkini; static registry menghapus model retired; Jev diklasifikasi systemone; tes inference memvalidasi katalog + melarang pengulangan saat 429; error test tersimpan dalam kategori; UI menyaring custom model retired tanpa menghapus history.
- Thinking format GLM 5.3 Flash Free memakai format OpenAI; DeepSeek V4.1 Flash Free membatasi selectable effort low/high/max.
- Unit node:test: 5/5 lulus.
- Build terisolasi staging: sukses. Staging /api/health=200 dan private catalog tanpa login=401.
- Build produksi berisi semua perubahan lokal TopRouter existing + patch baru, EXIT=0. Rewrite /v1 diarahkan ke http://127.0.0.1:3030/v1.
- Deployment pertama gagal akibat PM2 daemon memakai path lama /home/sirobo/rdc1/node_modules/pm2/lib/ProcessContainerFork.js yang hilang; fallback juga sempat gagal. Pemulihan dilakukan dengan menautkan path PM2 lama tersebut ke modul global PM2 v7 yang sudah terpasang, kemudian frontend lama pulih HTTP 200.
- Deployment kedua sukses melalui scripts/deploy-opencode-live.cjs --deploy (cek prasyarat dan rollback).
- Post-deploy: PM2 toprouter dan toprouter-backend ONLINE; HTTP 200 untuk frontend health, backend /v1/models, dan ai.otomasi.app/api/health.
- Direct catalog read ONLY, tanpa inference: 8 model OpenCode Free terdaftar, 7 model chat + 1 systemone, status katalog live (bukan stale). ID yang terlihat: beam-free, flint-40b-free, mimo-v2.6-flash-free, nemotron-3.5-super-vl-free, nemotron-3.5-lightning-free, jev-1.13-free, deepseek-v4.1-flash-free, glm-5.3-flash-free.
- Playwright setelah deploy: URL privat tanpa login dialihkan ke /login; API model catalog privat mengembalikan HTTP 401; tidak ada pageerror JavaScript; script menghasilkan screenshot auth-smoke.png hanya pada folder backup remote.

## Batas verifikasi / pekerjaan yang belum dikerjakan

- Tidak dilakukan pengujian inferensi OpenCode Free live karena upstream sudah mengembalikan FreeUsageLimitError (429) dan tes berulang bisa memperpanjang pembatasan; perbaikan tidak menjamin kuota upstream.
- E2E halaman model yang sudah login tidak dijalankan, karena tidak menggunakan kredensial pengguna pada audit headless.
- Tes vitest lama tidak dapat dijalankan dari instalasi node_modules server ini karena package vitest tidak tersedia. Node:test baru berhasil.
- Full cherry-pick 9Router v0.5.109 belum dilakukan; hanya patch kompatibilitas OpenCode dan reasoning tertentu yang diadopsi. Smart Router/System One penuh, streaming patch tambahan, serta OmniRoute semantic-cache/MCP-A2A/policy belum dipasang; membutuhkan PR/benchmark dan uji VIOLA khusus.
- Tidak ada klaim bahwa semua model free kini bisa menjawab. UI LISTED berarti terlihat di upstream /models; CALLABLE memerlukan tes inference yang benar-benar sukses.

## Fallback dan keamanan

- Artefak sebelumnya dipertahankan: /home/sirobo/toprouter/.next-usage-live-v2-prod/standalone/custom-server.js.
- Snapshot env dan dump PM2 disimpan oleh deployment script dengan permission 0600 dan backup-* timestamp di /home/sirobo/.pm2.
- Jangan mencetak credential, sesi, header Authorization, atau nilai DATABASE_URL di laporan.
- VIOLA-CHAT/VIOLA-GENERATE tidak diedit oleh patch ini; tidak ada fallback Grok baru.

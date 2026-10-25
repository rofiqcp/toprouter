# TopRouter OpenCode Free — Diagnostik Asal 429
Tanggal: 25 Oktober 2026 (Asia/Jakarta)
Layanan: https://ai.otomasi.app
Server: sirobo

## Temuan
- Official OpenCode Free dan third-party TopRouter API bukan jalur akses yang sama. OpenCode menyatakan free-tier chat models require OpenCode; gunakan paid/Go dari klien lain.
- TopRouter lama memberi synthetic HTTP429 dari local cooldown, sehingga tujuh model tampak gagal meski enam di antaranya tidak pernah dipanggil saat cooldown.
- Perbaikan: local cooldown sekarang berstatus LOCAL_COOLDOWN (status null, source toprouter_guard), bukan upstream HTTP429.
- UI memperlihatkan NOT TESTED pada local cooldown; ringkasan lama dibaca ulang tanpa merusak data historis.
- Tombol Test All dan Test Model OpenCode Free dinonaktifkan agar tidak terus memicu pembatasan.
- Banner OpenCode merujuk ketentuan resmi.
- CLI OpenCode resmi 1.19.4 telah dipasang di /home/sirobo/.local/bin/opencode, namun hasil auth list adalah 0 credentials: login pengguna sendiri tetap diperlukan.

## QA/Deployment
- 10/10 Node unit tests lulus.
- Next.js build produksi berhasil.
- PM2 frontend dan backend online memakai .next-opencode-origin-prod.
- HTTP200 untuk frontend health, backend /v1/models, dan ai.otomasi.app/api/health.
- Playwright smoke unauthenticated: redirect /login, private catalog HTTP401, 0 JS pageerror.
- Tidak menguji model free lewat third-party API berulang; inferensi resmi belum dapat diuji sebelum pengguna login di OpenCode.
- Tidak melakukan global merge 9Router/OmniRoute atau mengubah fallback VIOLA.

## Login resmi (tindakan pengguna)
Jalankan di terminal sirobo:
/home/sirobo/.local/bin/opencode auth login
Ikuti proses login OpenCode. Jangan membagikan token/password. OpenCode Free dapat digunakan lewat aplikasi OpenCode sesuai hak dan kuota yang berlaku, bukan otomatis melalui TopRouter.

## Backup/rollback
/home/sirobo/backups/toprouter-opencode-origin-20261025-1500/
Artefak sebelumnya: /home/sirobo/toprouter/.next-opencode-fix-prod
Artefak produksi saat ini: /home/sirobo/toprouter/.next-opencode-origin-prod
Deploy script: /home/sirobo/toprouter/scripts/deploy-opencode-origin.cjs

Referensi: https://opencode.ai/v2/docs/console/models/ dan https://dev.opencode.ai/docs/server/

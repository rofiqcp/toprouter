# Implementation Plan: TopRouter vs OmniRoute & 9Router — OpenCode Reliability

Tanggal audit: 25 Oktober 2026 (Asia/Jakarta)
Host: sirobo
Layanan: https://ai.otomasi.app
**Status implementasi (25 Oktober 2026):** P0–P1 inti selesai dan sudah deploy di produksi (artefak .next-opencode-fix-prod). Katalog OpenCode disinkronkan, model lama disembunyikan dari daftar aktif, pengujian berhenti pada HTTP 429, dan reasoning GLM/DeepSeek diperbaiki. Fitur 9Router/OmniRoute tambahan pada P2–P5 tetap menjadi pekerjaan lanjutan, bukan dianggap telah diterapkan.
**Hasil QA:** node:test 5/5, build produksi berhasil, health frontend/backend 200, Playwright smoke akses tanpa login lolos. Tes inference 429 dan E2E login lengkap belum terverifikasi.
**Laporan rilis:** OPENCODE_RELEASE_AUDIT_2026-10-25.md.


## A. Bukti terverifikasi dan keputusan arsitektur

- TopRouter: /home/sirobo/toprouter; branch main; HEAD e56c576f; package version 0.5.81; 130 commit di depan origin/main; working tree memiliki banyak perubahan dan file baru. JANGAN lakukan git pull/merge/rebase/reset pada checkout kotor.
- Referensi lokal 9Router: /home/sirobo/toprouter/referensi/decolua--9router pada v0.5.95 (1 Oktober 2026). Upstream decolua/9router master HEAD f39d8f0748... adalah v0.5.109 (23 Oktober 2026).
- ChrisCompton/omniroute: default branch main, release tercatat 3.6.1 (10 April 2026). Repo ini dipakai sebagai sumber desain fitur, bukan basis penggantian TopRouter.
- Endpoint OpenCode /zen/v1/models dipanggil dari sirobo memakai public header, HTTP 200, 85 model total dan delapan ID free (suffix -free): beam-free; flint-40b-free; mimo-v2.6-flash-free; nemotron-3.5-super-vl-free; nemotron-3.5-lightning-free; jev-1.13-free; deepseek-v4.1-flash-free; glm-5.3-flash-free. Ini membuktikan katalog terjangkau, BUKAN inferensi berhasil.
- Audit PostgreSQL toprouter.public.requestdetails: 39 error OpenCode pada 25 Oktober 2026, meliputi HTTP 429 sebanyak 18, HTTP 410 sebanyak 12, HTTP 400 sebanyak 9, di 12 model yang diuji.
- HTTP 429: FreeUsageLimitError dari OpenCode. Jangan disamakan dengan bug API internal atau dicoba diakali dengan mengganti IP/cookie/identitas.
- HTTP 410: ModelDeprecated pada mimo-v2.5-free (penggantinya mimo-v2.6-flash-free), muse-spark-1.2-contributor-free, muse-spark-1.3-contributor-free.
- HTTP 400: 'Model is unavailable' untuk ling-3.0-flash-fin-free, space-bunny-free, union-alpha; tidak ada bukti bahwa perubahan reasoning menyembuhkan ketiganya.
- Tombol dashboard Test Connection saat ini hanya GET /zen/v1/models, sehingga 'valid' tidak berarti model benar-benar bisa inferensi. Test All Available Models saat ini menguji model built-in/custom aktif tanpa rekonsiliasi ketat terhadap katalog free terkini.
- Beberapa kode OpenCode Free masih hardcoded (muse spark, union-alpha, big-pickle). Perbarui status, jangan hapus histori penggunaan atau menyunting data pengguna tanpa migrasi.
- Kebijakan penting: VIOLA-CHAT hanya melalui jalur VIOLA-CHAT dan VIOLA-GENERATE hanya melalui jalur VIOLA-GENERATE; jangan menambah fallback Grok atau fallback berbayar tanpa konfigurasi/izin.

Keputusan: TopRouter adalah produk utama; gunakan 9Router sebagai upstream patch source, OmniRoute sebagai feature-reference. Hindari wholesale merge, mengganti DB, mengganti identitas layanan, maupun memperbarui seluruh dependensi sekaligus.

## B. Prioritas P0 — Freeze, baseline, observability

1. Catat keadaan checkout dan runtime: git status --porcelain=v1, git log, process/port, node/npm version, runtime config tanpa menyalin secrets ke laporan.
2. Snapshot kode termasuk perubahan belum di-commit (backup terenkripsi atau git diff + arsip terkontrol); backup PostgreSQL dan state SQLite legacy bila memang terpakai; cek prosedur restore dari backup.
3. Buat isolated worktree/branch feature/opencode-reliability-20261025 dari HEAD; tempat kerja bersih, jangan menjalankan merger upstream ke main yang kotor.
4. Bekukan Test All OpenCode atau tampilkan warning bila quota-limited; nonaktifkan otomatisasi retest pada 429 sampai jendela kuota sah dibuka. Jangan mengirim ulang 39 probe ketika status masih 429.
5. Audit semua jalur test: Test Connection, test per model, Test All, model-import, background canary dan scheduled health; petakan berapa request inferensi yang dikirim tiap aksi.
6. Pasang status terpisah CATALOG_OK / INFERENCE_OK / RATE_LIMITED / DEPRECATED / UNAVAILABLE / INVALID_PAYLOAD / NETWORK_ERROR; simpan status upstream + request-id internal redacted.

Kriteria keluar P0: snapshot diverifikasi; baseline 39 kesalahan dikategorikan; satu-satunya jalur untuk tes OpenCode memiliki rate guard dan permintaan tidak berulang tak terkendali.

## C. P1 — Rekonsiliasi OpenCode Free dan validasi per model

1. Implementasikan katalog dinamis GET /zen/v1/models dengan timeout, conditional cache TTL 10–30 menit, dedup, pencatatan fetched_at dan sumber; jangan ikuti fallback katalog ke model berbayar.
2. Filter model dengan atribut resmi katalog bila ada; suffix -free hanya kandidat, dan model khusus non-LLM (Jev System One) harus dipisahkan menurut kind/capability. Jangan tampilkan model gratis yang tidak terdaftar sebagai READY.
3. Persist status tombstone untuk ModelDeprecated dan ModelUnavailable; prioritas data terbaru dari upstream, dengan grace period bila API katalog sementara gagal. Tampilkan pengganti jika upstream menyediakannya.
4. Pisahkan model LISTED dari CALLABLE. LISTED berasal dari GET /models; CALLABLE hanya setelah satu smoke test yang benar-benar menerima respons bermanfaat. Status 429 = RATE_LIMITED, bukan BAD_CONFIG.
5. Perbarui registry open-sse/providers/registry/opencode.js dan filter src/app/api/providers/suggested-models/filters.js; hindari pinned array yang tidak dikonfirmasi upstream.
6. Audit model targetFormat dan capabilities per model: chat/completions vs responses vs messages vs systemone; agar Jev tidak diuji sebagai chat biasa.
7. Patch format reasoning secara spesifik untuk glm-5.3-flash-free agar mengirim reasoning_effort, bukan thinking object. Deepseek V4.1 free: low/high/max harus diteruskan sesuai dukungan; MiMo V2.6 free: normalisasi reasoning, SSE alias, dan penghapusan nilai unsupported sesuai upstream.
8. Pisahkan Health (GET katalog, tanpa menghabiskan kuota) dari Probe Inference (manual, kuota-terbatas, sah). Test All harus melewati model DEPRECATED/UNAVAILABLE dan berhenti pada 429 yang menunjukkan batas akun/IP.
9. Perbaiki teks UI agar jelas: daftar model berhasil dimuat tidak berarti gratis bisa dipakai; error menjelaskan sumber/HTTP status, reset jika diketahui dari header, dan opsi resmi paket OpenCode Go.
10. Jika keadaan upstream mengembalikan FreeUsageLimitError, jangan coba menghindari limit lewat IP switching/proxy/fingerprint spoof. Tawarkan penggunaan paket resmi atau model lain yang sah dan telah diizinkan.

File sasaran minimal: open-sse/providers/registry/opencode.js; open-sse/executors/opencode.js; open-sse/providers/capabilities.js; src/app/api/providers/suggested-models/filters.js; src/app/api/providers/[id]/test/testUtils.js; src/app/api/models/test/ping.js; src/app/(dashboard)/dashboard/providers/[id]/page.js; modelcatalog/modelhealth repo dan tes.

Kriteria keluar P1: setiap ID diuji hanya pada endpoint yang cocok; model 410/400 hilang dari opsi ready; katalog delapan free tercatat dengan jenisnya; 429 ditampilkan benar dan tidak menghasilkan test loop; tidak ada klaim bahwa free tier selalu tersedia.

## D. P2 — Adopsi selektif 9Router v0.5.109

Urutkan sebagai patch kecil dengan unit test tersendiri; jangan cherry-pick semua commit sekaligus:

- 32c5f30: open-sse/providers/capabilities.js reasoning_effort glm-5.3-flash-free; tes opencode-free-glm-thinking-format.
- 313559f: DeepSeek V4.1 free effort mapping low/high/max.
- b833128 (lihat CHANGELOG): MiMo V2.6 free reasoning fields, SSE output / translators. Identifikasi SHA utuh sebelum patch.
- 95c9d03: synthesize missing tool-call IDs dan restore names pada OpenAI passthrough. Uji antarmuka Claude/OpenAI/Responses termasuk streaming tool call.
- 5cdcddf: request-scoped 4xx fallback untuk combo. Terapkan dengan klasifikasi ketat: jangan fall through pada auth/safety violation atau restricted combo; uji preserving upstream error jika seluruh anggota gagal.
- Fix combo 200 + 0 SSE content frames (referensi v0.5.109, #ca7b540). Deteksi stream kosong tanpa mengeksekusi tindakan eksternal dua kali.
- f3f86fd: Smart Router/System One + cache-aware session stickiness. Fase awal feature flag OFF; jangan pilih model yang tidak masuk allowlist VIOLA.
- Retensi quota/usage, log trim, NUL byte normalization, dan privacy/security patches hanya setelah test kompatibilitas PostgreSQL, bukan migrasi otomatis dari asumsi SQLite upstream.

Kriteria keluar P2: unit regression pass; tools/responses SSE valid; failover tidak melanggar kebijakan router; perubahan bebas dead-code setelah review.

## E. P3 — Modul desain OmniRoute yang layak diadopsi

1. Circuit breaker / quarantine per provider+model+credential, CLOSED/OPEN/HALF_OPEN dengan adaptive cooldown. TopRouter sudah punya modelhealth: perlu audit dan perluas, BUKAN membuat sistem breaker kedua.
2. Quota-aware routing dan constrained budget. Batas per provider, model, API key, tenant, RPM, concurrency, max cost. Jangan auto-upgrade free ke berbayar.
3. Observability terpadu: satu trace untuk request->adapter->provider->combo->response, status upstream, TTFT, p50/p95/p99, cache read/write, retry/fallback count; redaksi tokens/kredensial dan data pengguna.
4. Request idempotency untuk retries yang aman, hanya pada operasi yang bisa dideduplikasi; streaming/tool side effects tidak boleh diulang otomatis.
5. Prompt/context cache (signature + semantic) sebagai opt-in dengan tenant isolation, TTL, metadata permissions; jangan cache tugas akademik pribadi atau kredensial antar pengguna.
6. Quota/cost dashboard dan biaya per model/tenant/key serta key-scoped permissions. Periksa fitur setara yang sudah ada agar tidak membuat UI dan DB duplikat.
7. MCP/A2A/memory/skills OmniRoute hanya studi lanjut; arsitektur TopRouter tidak boleh menggabungkan API gateway dan agen berizin luas tanpa proses audit ancaman, scoped auth, dan isolasi tenant.
8. Evaluasi context relay/handoff ketika pergantian model yang legal; preserve prompt cache dan kemampuan tool tanpa merusak arahan domain VIOLA.

Kriteria keluar P3: ada benchmark latency/memory/cost dan threat model, bukan hanya daftar fitur. Lisensi MIT beserta notice proyek asal harus dipertahankan bila mengambil kode.

## F. QA dan validation gate

- Unit: katalog, model-kind, tombstone, fallback 400/410/429, format thinking, translator, tool-call ID, streaming zero-frame, auth guard, cancellation, TTL, retry-after.
- Integration dengan mocked upstream: status 200 catalogue + 429 inference; 410 deprecated; 400 unavailable; responses-only dan systemone; 200 empty SSE; 401/403 token; malformed JSON/HTML/timeout.
- Contract tests pada /v1/chat/completions, /v1/responses, /v1/models, /api/providers/*, /api/models/test; test stream dan non-stream tanpa mengganti kontrak.
- E2E Playwright staging: sidebar OpenCode, import catalog, Test Connection versus Test Model, Test All rate guard, alert reason/429, pagination/model sorting, status setelah reload. Tidak mengandalkan screenshot produksi sebagai satu-satunya bukti.
- Live smoke: hanya setelah quota sah tersedia; pilih SATU model yang masih ada di katalog, minta respons pendek, tidak mengulang saat 429. Jangan mengetes semua delapan berkali-kali.
- VIOLA regression: VIOLA-CHAT di model/allowlist yang ditetapkan; VIOLA-GENERATE dipertahankan; Grok tidak pernah menjadi fallback; response-stream RAG/tools tetap kompatibel.
- Performance: baseline vs patch p50/p95, TTFT, memory, failed requests, fallback count; jangan menerima regresi besar tanpa analisis sebab.
- Security: rate limit, SSRF/proxy policy, credentials redacted, RBAC UI, model access permissions dan input validation; jangan menyimpan raw prompts dalam log default.

## G. Deployment aman dan rollback

1. PR terpisah untuk P0, P1 (OpenCode), P2 (upstream patches), P3 (enhancements); rebase dari snapshot TopRouter yang terkendali, bukan dari upstream langsung.
2. Buat staging dengan env dan database terisolasi, jalankan CI serta Playwright. Pastikan staging tidak mengirim traffic inferensi tidak sengaja ke akun produksi.
3. Canary terkontrol melalui feature flag pada provider opencode saja, bukan seluruh router. Perhatikan status 429/4xx/5xx, SSE errors, token budget dan kemampuan tool.
4. Deployment dengan build terisolasi; backup versi sebelumnya dan rollback berbasis artifact/commit + reversible DB migrations. Jangan menghapus banyak folder .next atau reset working tree secara membabi buta.
5. Verifikasi halaman dashboard, /v1/models, probe health tanpa inference, dan satu smoke bila kuota memungkinkan. Post-deploy audit data modelcatalog/modelhealth.
6. Rollback otomatis/manual bila ada kebocoran lintas tenant, pergeseran kebijakan VIOLA, 5xx meningkat tajam, atau error SSE sistemik.

## H. Task board (urutan dependensi)

T01 | P0 | Snapshot code/DB + inventaris proses, audit key-safe
T02 | P0 | Error taxonomy dan guard Test All saat 429
T03 | P1 | Dynamic catalog + reconciliation/tombstone
T04 | P1 | Reasoning formats, endpoint-kind dan model matrix
T05 | P1 | Refactor Connection Test vs Inference Test dan UI status
T06 | P1 | Unit, integration mock, Playwright staging, VIOLA regression
T07 | P2 | Selective upstream fixes: OpenCode, streaming, tool IDs
T08 | P2 | Combo smart routing (OFF by default) dan policy preservation
T09 | P3 | Adaptive per-model health + cost/quota observability
T10 | P3 | Idempotency, optional cache, MCP/A2A feasibility and security review
T11 | Final | Canary, rollback verification, metrics report + clean PRs

## I. Kriteria akhir keseluruhan

- Tidak ada laporan keliru 'OpenCode seluruh model down' hanya karena quota free 429; UI mengklasifikasi penyebab dengan tepat.
- Model deprecated/unavailable tidak dipasarkan sebagai model READY dan tidak dites otomatis.
- Model yang live dibedakan LISTED vs CALLABLE, dan penggunaan API menghormati pembatasan resmi.
- Seluruh test 400/410/429 dan SSE mock melewati regresi; test dashboard tidak menambah kuota terpakai secara tak terduga.
- TopRouter VIOLA tetap menjalankan konfigurasi routing khusus; tidak ada fallback Grok yang tidak diminta.
- Semua patch tercatat dalam PR reviewable, perubahan lokal dilindungi, smoke staging berhasil, artifact rollback siap.

## J. Referensi utama

- https://github.com/decolua/9router (v0.5.109, master f39d8f0748..., 23 Oktober 2026)
- https://github.com/decolua/9router/commit/32c5f30a0a2074269d7d4cb269d93e7db59d9877
- https://github.com/decolua/9router/commit/f3f86fdd52f9e9e9538847dddf233293224733d2
- https://github.com/decolua/9router/commit/95c9d03ed2fced1e01a1d0c6ba510f9b33c65f85
- https://github.com/decolua/9router/issues/5149
- https://github.com/decolua/9router/issues/5138
- https://github.com/ChrisCompton/omniroute (v3.6.1, 10 April 2026)

Catatan: audit ini menggunakan metadata repositori terkini, kode TopRouter sirobo, dan agregat database; belum menjalankan pengujian inferensi tambahan agar tidak memperburuk FreeUsageLimitError.
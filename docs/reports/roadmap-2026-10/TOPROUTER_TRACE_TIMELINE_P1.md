# TopRouter P1 — Request Timeline / Latency Diagnostics

Date: 2026-10-09. Project: `/home/sirobo/toprouter`.

## Fitur yang ditambahkan

- Timeline hanya berisi **metadata per milestone**, bukan prompt, token autentikasi, headers, body JSON, atau SSE.
- Setiap milestone memiliki `kind`, `at` (timestamp ISO-8601), `afterMs` (elapsed sejak request diterima), dan `sincePreviousMs` (selisih terhadap milestone sebelumnya).
- HTTP status hanya dicatat jika relevan; jumlah maksimal 80 milestone per percobaan.
- Telemetri mengikuti flag `ENABLE_TRACE_INSPECTION=true`. Kegagalan pembuatan timeline tidak menghentikan respons AI.
- Urutan pada jalur normal: `received → normalized → translated → outbound_ready → upstream_dispatch → upstream_headers → json_response_start → provider_body_parsed → client_json_ready`.
- Jalur streaming: `stream_open → client_first_byte → client_stream_complete` (atau `stream_aborted / client_stream_cancelled`).
- Saat OAuth expired: `refresh_start → refreshed / refresh_failed → refresh_retry_dispatch → refresh_retry_headers`.
- Durasi segmen mengukur **waktu dinding** di antara dua milestone; durasi dapat meliputi I/O, antrian, konversi dan CPU. Ini bukan tracing CPU eksklusif.
- Timeline disimpan pada `trace.metadata.timeline`; trace lama tetap bisa menampilkan upstream attempt timeline sebelumnya.
- UI berada pada **Dashboard → Usage → Request Trace → Inspect → P1 Request timeline dan durasi**.

## Sumber utama

- `src/lib/observability/timeline.js` — timestamp dan durasi, pembatasan/validasi event.
- `open-sse/handlers/chatCore.js` — milestone request, format translation, dispatch, refresh/retry.
- `open-sse/handlers/chatCore/nonStreamingHandler.js` — JSON provider parsing dan respons klien.
- `open-sse/handlers/chatCore/sseToJsonHandler.js` — konversi SSE→JSON.
- `open-sse/handlers/chatCore/streamingHandler.js` + `src/lib/observability/clientStream.js` — waktu byte pertama, selesai, batal dan error.
- `src/app/(dashboard)/dashboard/usage/components/TraceInspector.js` — timeline per attempt.
- `tests/unit/trace-timeline-p1.test.mjs` — perhitungan, clock rollback, batas memori, akurasi SSE.

## QA

```bash
cd /home/sirobo/toprouter
node --no-warnings --experimental-default-type=module --import ./src/backend/register.mjs --test tests/unit/trace-timeline-p1.test.mjs tests/unit/request-trace-node.test.mjs tests/unit/observability-performance-p1.test.mjs tests/unit/client-stream-trace-p1.test.mjs tests/unit/request-group-repository-p1.test.mjs
NEXT_DIST_DIR=.next-p1-timeline-prod BACKEND_PORT=3030 NEXT_TELEMETRY_DISABLED=1 npm run build
node scripts/deploy-p1-timeline.cjs --check
node scripts/deploy-p1-timeline.cjs --deploy
```

Build dibuat terpisah. Deployment memeriksa route /v1→3030, backup PM2 env dengan mode 0600, memeriksa endpoint dan mengembalikan frontend lama bila cutover gagal. Tidak perlu mengubah model/provider settings, tidak menjalankan provider berbayar. Login dashboard tetap diperlukan untuk melihat payload trace.

## Batasan tersisa

- Mengukur fase aktual pada awal/akhir tahap, bukan instrumentasi internal tiap executor. Durasi TLS handshake, DNS, TCP connect dan inference upstream belum dipisah jika executor tidak memaparkan sub-timing.
- Trace awal (bypass/invalid model) dan endpoint non-chat belum punya enam-stage universal.
- Snapshot streaming hanya bounded preview; byte total direkam tetapi tidak menyimpan seluruh stream. Instrumen tidak boleh mengubah backpressure.
- Beberapa response parse-failure yang keluar sebelum penyimpanan detail belum mempunyai terminal trace lengkap dan perlu pengujian lanjutan.
- Simulasi provider dan smoke test autentikasi tidak sama dengan validasi request berbayar live.

# TopRouter — Audit Import All dan Test All Persisten

Tanggal: 9 Oktober 2026
Host: sirobo
Project: /home/sirobo/toprouter
Produksi: https://ai.otomasi.app/dashboard/all-models

## Perbaikan yang telah diterapkan

1. **Import All** memproses seluruh akun provider aktif, tidak lagi dibatasi oleh nilai default Test All. Metadata model tersimpan melalui UPSERT SQL; impor ulang tidak menduplikasi ID provider/model atau menghapus status tes serta pilihan aktif/nonaktif model.
2. Import metadata pada HTTP 408/429/500/502/503/504 diulang secara terbatas. Kegagalan HTTP 400/401/403/404 dan respons kosong tetap dicatat sebagai gagal, tidak diklaim berhasil.
3. Worker yang mati saat mengambil daftar model dapat melanjutkan impor metadata karena UPSERT bersifat idempoten. **Test All berbayar tidak diulang otomatis** setelah panggilan tidak pasti, untuk menghindari pembayaran ganda.
4. Model yang menghasilkan HTTP error/timeout pada Test All sekarang tetap mendapatkan status gagal, timestamp, latensi bila tersedia, dan pesan error singkat di database. Informasi bertahan lintas refresh browser dan restart Node. Pesan error disamarkan jika mengandung bentuk token Bearer atau sk-proj.
5. Label tombol sekarang memperlihatkan batas jumlah model: **Test All (up to N)**, bukan mengklaim semua ribuan model diuji ketika default cap hanya 100. UI juga memperlihatkan Last Tested dan Error.
6. Detail pekerjaan Import All dan Test All dapat dibuka kembali melalui **View saved details**, termasuk status tiap akun, total entri daftar model per akun, dan informasi fallback.
7. Deduplikasi job paralel mensyaratkan opsi yang identik. Permintaan tes berbayar dengan konfigurasi berbeda tidak memakai job lama secara diam-diam.

## Uji Import All nyata pada produksi

Job dibuat melalui tombol Import All dashboard; tab browser ditutup ketika worker berjalan; browser baru dibuka dan job tetap berjalan. Seusai semua akun diproses, data diperiksa kembali lewat **dua sesi browser baru** dengan hasil identik.

| Parameter | Hasil |
|---|---:|
| Akun provider diproses | 68/68 |
| Berhasil mengambil daftar model | 50 |
| Gagal / hasil kosong | 18 |
| Total entri daftar model per akun sukses | 2.943 |
| Model unik sebelum impor | 2.340 |
| Model unik sesudah impor | 2.347 |
| Model unik baru | 7 |
| Duplikasi primary key | 0 |
| Detail item job tersimpan | 68 |
| Test All/Benchmark berbayar dipicu | 0 |

Job secara benar berstatus completed_with_errors, bukan completed. Kategori 18 kegagalan: HTTP 400 sebanyak 4 akun, HTTP 401 sebanyak 2 akun, HTTP 404 sebanyak 8 akun, dan daftar model kosong sebanyak 4 akun. Rincian tersedia pada tombol View saved details. Kegagalan autentikasi dan endpoint upstream bukan kerusakan penyimpanan; tidak dapat diklaim berhasil tanpa memperbaiki akses atau layanan provider tersebut.

**2.943 adalah jumlah entri yang dilaporkan seluruh akun berhasil, bukan jumlah model unik**; akun berbeda boleh mengiklankan model yang sama. Angka model unik berasal dari tabel database.

## Uji Test All tanpa biaya provider nyata

Pengujian end-to-end dengan provider HTTP sintetis dan database SQLite terisolasi membuktikan:

- Dua akun masing-masing mengembalikan 8 entri model, dengan overlap; tabel hanya menyimpan 12 model unik.
- Worker dimatikan ketika impor sedang berjalan, lalu dimulai ulang; seluruh akun berhasil diselesaikan.
- Re-import tidak menghapus pilihan nonaktif, tes sebelumnya atau latensi.
- 11 model aktif diuji satu per satu: **8 berhasil, 2 gagal dari respons model, 1 gagal HTTP 503**. Ketiganya tercatat sebagai gagal dan memiliki informasi waktu tes; satu model nonaktif tetap Not tested.
- Data dan riwayat job kemudian dibaca ulang dari proses Node baru, bukan cache sebelumnya.
- Exit code pengujian 0. Tidak ada inferensi provider berbayar.

## Playwright saat menutup dan membuka ulang browser

Instance TopRouter terisolasi berisi model Passed (88 ms), Failed (HTTP 503), serta Disabled/Not tested. Browser sesi pertama ditutup total, browser sesi kedua dibuka dengan auth session baru. **Dua-duanya** memperlihatkan baris dan detail riwayat yang konsisten, tanpa error JavaScript.

Produksi: dua sesi browser baru memverifikasi total 2.347 model, job 68 akun (50 berhasil / 18 gagal), 2.943 entri provider, dan detail 68 item yang tersimpan.

Audit lintas dashboard pascadeployment: **28/28 halaman**, **23/23 interaksi**, tidak ada browser error dan tidak ada overflow horizontal.

Regresi akhir: **60/60 tes Node**, tes tambahan P1 error redaction **12/12**, Combo **11/11**, Request Trace **14/14**.

## Keselamatan dan batasan yang tersisa

**Test All terhadap semua model provider nyata belum dijalankan**. Katalog kini memuat 2.347 model unik; menjalankan inferensi ke seluruhnya dapat menimbulkan biaya tanpa batas pasti, blokir rate-limit, serta waktu tunggu panjang. Pengujian sintetis menunjukkan mekanisme antrean dan penyimpanan bekerja, bukan bahwa seluruh model nyata tersedia.

Untuk validasi berbayar menyeluruh perlu ditetapkan plafon biaya, batas token/request, dan kebijakan provider. Delapan belas akun yang gagal metadata juga memerlukan pemeriksaan autentikasi, resolver model, atau layanan upstream. Jangan mengubah 400/401/404 menjadi status sukses palsu.

Produksi tetap shadow mode, benchmark canary 0%, refresh katalog terjadwal OFF. Frontend, backend, dan worker online; public health HTTP 200 setelah restart. Backup PostgreSQL sebelum dan sesudah perubahan berada di .p2-backups dengan mode privat.

## Bukti dan screenshot

- Arsip screenshot, galeri HTML, dan JSON: .qa-p1-persistence/TopRouter_AllModels_Persistence_QA_20261009.zip
- Browser terisolasi dua sesi: .qa-p1-persistence/isolated-browser
- Import nyata setelah tab ditutup: .qa-p1-persistence/live-import
- Screenshot seluruh dashboard dan hasil tes: .qa-p1-persistence/full-browser
- Unit/E2E: tests/e2e/p1-import-test-all-persistence.mjs dan tests/e2e/p1-browser-reopen-persistence.cjs
- Git commit lokal, belum di-push ke remote.

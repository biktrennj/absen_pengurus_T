# Aplikasi Absensi Pengurus (Google Sheets + GitHub Pages)

Aplikasi absensi harian pengurus berbasis web statis yang langsung dapat di-deploy ke **GitHub Pages** dengan **Google Sheets** sebagai database (baca & tulis melalui Google Apps Script).

## Daftar Kegiatan & Jadwal

| Kegiatan | Jadwal Absen | Hari Libur |
|---|---|---|
| Pembacaan Munjiat | 04:00 - 05:30 | Setiap hari (tidak ada libur) |
| Pengajian Kitab Sore | 15:00 - 17:00 | Selasa & Jumat |
| Pembinaan Al-Qur'an | 17:00 - 20:00 | Senin & Kamis |
| Pembacaan Rotibul Haddat | 20:00 - 21:00 | Setiap hari (tidak ada libur) |

## Fitur Utama

1. **Dashboard**: Ringkasan statistik kehadiran hari ini dan status real-time 4 kegiatan (`Buka Sekarang`, `Belum Mulai`, `Sudah Tutup`, `Libur`).
2. **Absensi**:
   - Pola **tabel seluruh pengurus** dengan kolom **H, S, I, A**, tombol **Tandai Hadir**, dan tombol **Kuas (Hadir, S, I, A)**.
   - Otomatis terkunci di luar jam absen atau hari libur; tersedia **Mode Admin / Override** (dilindungi password).
   - Pop-up konfirmasi saat ada perubahan yang belum disimpan (**Simpan**, **Lanjutkan Tanpa Simpan**, **Batal**).
   - Batch save efisien & anti-bentrok untuk input bersamaan oleh lebih dari 1 operator.
3. **Rekapitulasi**: Filter rentang tanggal & kegiatan, persentase kehadiran per pengurus, riwayat input, serta **Export CSV**.

---

## Cara Setup Google Sheets (1x Langkah)

1. Buka Google Sheet Anda: [Google Sheet Pengurus](https://docs.google.com/spreadsheets/d/1yyeLUf-j72R0chww2HY8FqXTrqNMg0mp8RDfM_8ukzM/edit)
2. Klik menu **Extensions** → **Apps Script**.
3. Hapus kode bawaan, lalu salin seluruh isi file [`gas/Code.gs`](gas/Code.gs) ke editor Apps Script dan simpan (`Ctrl+S`).
4. Klik **Deploy** → **New deployment**.
   - Pilih tipe: **Web app**
   - **Execute as**: `Me`
   - **Who has access**: `Anyone`
5. Klik **Deploy** (izinkan akses jika diminta), lalu salin **Web app URL** (`https://script.google.com/macros/s/.../exec`).
6. Tempel URL tersebut ke dalam file [`js/config.js`](js/config.js) pada bagian `APPS_SCRIPT_URL`:
   ```js
   APPS_SCRIPT_URL: 'https://script.google.com/macros/s/URL_ANDA/exec',
   ```

> **Catatan:** Tab `Absensi` di Google Sheet akan otomatis dibuat oleh Apps Script saat pertama kali aplikasi diakses atau saat absensi pertama disimpan.

---

## Cara Deploy ke GitHub Pages

1. Inisialisasi git & push seluruh file repository ini ke GitHub:
   ```bash
   git init
   git add .
   git commit -m "Initial commit: Aplikasi Absensi Pengurus"
   git branch -M main
   git remote add origin https://github.com/<username>/<nama-repo>.git
   git push -u origin main
   ```
2. Buka repository di GitHub → **Settings** → **Pages**.
3. Pada **Source**, pilih **Deploy from a branch** → Branch `main` / `/ (root)` → **Save**.
4. Tunggu 1-2 menit, lalu buka link `https://<username>.github.io/<nama-repo>/`.

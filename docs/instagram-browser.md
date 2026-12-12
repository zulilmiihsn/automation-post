# Instagram Browser Channel

Kanal Instagram memakai Playwright + profil Chrome persisten, seperti Facebook dan
Threads. Tidak memakai Instagram Graph API, sehingga akun personal dan business
bisa dipakai dengan jalur yang sama.

## Akun dan login

Buka **AI Agent → Instagram**:

1. Isi nama akun, pilih **Personal** atau **Business**, lalu **Tambah akun**.
2. Klik **Login** pada chip akun.
3. Browser lokal terbuka. Login manual, selesaikan 2FA, tunggu sampai halaman
   Instagram terbuka.
4. Status akun berubah menjadi terhubung dan username tersimpan.

Profil per akun: `profiles/instagram_accounts/<account_id>`. Cookie tidak
dibagikan antar akun. Menghapus akun menghapus profile-nya.

Login hanya dianggap berhasil kalau `https://www.instagram.com/accounts/edit/`
bisa diakses dan bukan redirect ke halaman login/challenge.

## Posting dan jadwal

- Caption dan gambar berasal dari listing aktif. Instagram feed memerlukan gambar;
  tidak ada mode text-only.
- **Muat preview** menampilkan caption, path gambar, dan fingerprint.
- **Posting sekarang** menjalankan `scripts/instagram.js` lewat queue `instagram`.
- **Jadwalkan** menyimpan jadwal sekali jalan (WITA). Scheduler memeriksa tiap
  10 detik dan menolak jadwal bila caption/gambar berubah sejak preview.

CLI:

```powershell
npm run instagram:login -- --account-id=instagram_1
npm run instagram:post -- --dry-run --listing-ids=271
npm run instagram:post -- --account-id=instagram_1 --limit=1
```

`--dry-run` hanya mencetak caption dan gambar, tidak membuka browser.

## Status dan verifikasi

Status posting: `posting`, `published`, `unverified`, `failed`, `skipped`.

Tombol Share hanya dianggap berhasil jika permalink baru muncul di profil akun
dan halaman posting menampilkan caption yang sesuai. Jika tidak ada bukti yang
cukup atau beberapa permalink baru memiliki caption sama, status menjadi `unverified`, batch
dihentikan, dan tidak ada retry otomatis. Jangan menganggap `submitted` sebagai
pengiriman/terbit yang terverifikasi.

Daftar permalink awal wajib terbaca sebelum Share. Kalau profil gagal dibaca,
posting dibatalkan sebelum submit; baseline kosong tidak dipakai sebagai tebakan.

`posted_at` hanya diisi untuk hasil `published` atau `unverified`. Kegagalan
sebelum Share berstatus `failed` dengan `posted_at` kosong; waktunya tercatat di
`attempted_at`.

## DM

Tab **DM** menyediakan:

- **Sinkron DM**: membuka baris inbox satu per satu (baris inbox bukan link),
  lalu menyimpan pesan. Arah pesan diambil hanya dari label aksi per pesan
  (`... message from <username>` / `pesan dari <username>`), jadi hanya
  terverifikasi kalau username pengirim terbaca persis tanpa fallback posisi bubble.
- **Message ID** disusun dari hash thread, arah, teks, dan urutan kemunculan.
  ID ini dipakai untuk dedupe antar-sync, bukan ID internal Instagram.
- **Kirim balasan**: hanya mengirim bila pesan terakhir adalah pembeli yang
  terverifikasi. Reservasi dibuat sebelum mengetik; satu Enter; hasil
  `submitted` tidak membuktikan pengiriman.
- **Jalankan follow-up**: hanya untuk thread dengan pesan terakhir keluar yang
  terverifikasi, maksimal 2 follow-up, jeda 2 hari.

Balasan AI memakai provider yang sama dengan Chat (`AI_PROVIDER`). Kegagalan AI
melewati thread, bukan mengirim template.

## Insight

Tab **Insight** menampilkan like/komentar yang terbaca dari halaman postingan.
Tombol **Ambil insight** menyimpan snapshot. Untuk akun business, angka publik
bisa berbeda dari Meta Insights; ini bukan angka resmi API.

## Batasan

- Selector Instagram berubah sewaktu-waktu. Hentikan otomasi bila ada elemen
  yang tidak ditemukan; jangan mengulang submit yang ambigu.
- Satu proses browser per profil. Queue global memastikan hanya satu otomasi
  berjalan pada satu waktu.
- Browser login harus headful. Mode `--headless` hanya untuk posting.
- Tidak ada jaminan delivery atau publish hanya dari klik Submit. Periksa manual
  sebelum menganggap hasil sebagai final.

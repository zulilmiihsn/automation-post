# Threads Browser Publisher

Posting listing ke Threads tanpa Threads API. Memakai Playwright + stealth browser
dan profile persisten, sama seperti otomasi Facebook.

## Tambah akun + login

Buka aplikasi, lalu **Akun → Akun Threads**:

1. Isi nama akun, klik **Tambah Akun Threads**.
2. Klik **Login Threads** pada kartu akun.
3. Browser Chrome terbuka. Login manual dengan akun Instagram/Threads,
   selesaikan 2FA, lalu tunggu sampai halaman Threads terbuka.
4. Status berubah menjadi **Terhubung** dan username Threads tersimpan.

Setiap akun punya profile Chrome sendiri di
`profiles/threads_accounts/<account_id>`. Cookie/session tidak dibagikan antar
akun. Hapus akun dari halaman Akun untuk menghapus profile-nya.

Login dianggap berhasil hanya kalau endpoint `/settings` bisa diakses. Halaman
publik Threads menampilkan tombol Create/Profile dan link profil orang lain
meskipun belum login, jadi link feed tidak dipakai sebagai bukti login atau
sumber username. Username diambil dari tombol Profile di sidebar setelah login.

CLI login tetap tersedia:

```powershell
npm run threads:login -- --account-id=threads_1
```

## Preview

```powershell
npm run threads:post -- --dry-run --limit=1
npm run threads:post -- --dry-run --listing-ids=271
```

Dry-run hanya mencetak teks dan path gambar. Tidak membuka browser dan tidak
memposting.

## Posting

```powershell
npm run threads:post -- --account-id=threads_1 --limit=1
npm run threads:post -- --account-id=threads_1 --listing-ids=271 --no-image
npm run threads:post -- --account-id=threads_1 --limit=3 --delay-ms=60000
```

- Akun dipilih lewat `--account-id`; UI memakai akun Threads pertama yang sudah login.
- Default 1 listing per run, maksimal 10.
- Default ambil listing aktif terbaru.
- Gambar diambil dari foto pertama yang valid di `assets/`.
- Jeda default 30 detik antar posting.
- `--force` untuk posting ulang listing yang sudah published dalam 7 hari.
- `--headless` opsional; login tetap harus headful.

## Verifikasi

Post hanya dianggap `published` kalau URL `/post/...` ditemukan. Kalau klik
Post berhasil dan dialog tertutup tetapi URL tidak ditemukan, statusnya
`unverified`, bukan sukses. Ini sengaja supaya tidak mengulang kesalahan klaim
sundul.

Riwayat disimpan di tabel `threads_posts`:

- `status`: `posting`, `published`, `unverified`, `failed`
- `post_url`
- `attempted_at`, `posted_at`
- `error`

## Dashboard

- **Akun → Akun Threads**: tambah akun, login manual, cek status, hapus profile.
- **Produk/Workspace → Lainnya → Post ke Threads**: posting 1 listing terpilih
  atau listing aktif terbaru memakai akun Threads pertama yang sudah login.

Log muncul di Konsol Global dengan mode `threads`.

## Batas

- Bukan Threads API resmi. DOM Threads bisa berubah.
- Risiko checkpoint/restrict akun. Jangan uji dengan akun utama.
- Satu akun satu profile Chrome; jangan jalankan dua posting paralel.
- Belum ada pemilihan akun di tombol posting Workspace (masih akun login pertama).
- Belum ada proxy per akun.
- Belum ada scheduler Threads.
- Worker Cloudflare/`push-threads.js` lama tetap ada sebagai jalur API terpisah.

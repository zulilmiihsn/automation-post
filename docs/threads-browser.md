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

### Balasan promosi listing otomatis

Publisher browser (dashboard, `scripts/threads.js`, dan jadwal) mengirim satu
balasan di bawah setiap listing yang baru berhasil diverifikasi:

> Lagi cari motor seken berkualitas? Cek pilihan motor di https://belimotorsah.vercel.app — siapa tahu ada yang cocok buat kamu!

Teks listing utama tidak diubah. Preview dashboard, konfirmasi posting/jadwal,
dan CLI `--dry-run` memperlihatkan adanya balasan otomatis. Tidak ada panggilan AI
untuk membuat promosi ini. Akun sesi diverifikasi sebelum posting, dan balasan
hanya boleh menargetkan permalink listing milik akun tersebut.

Status induk `published` disimpan **sebelum** membalas. Balasan menggunakan executor,
reservasi tahan-crash, baseline, serta bukti permalink reply yang sama dengan
agent. Status dan tautan balasan muncul di **AI Agent → Threads → Riwayat Threads**.
Induk `failed`/`unverified` tidak dibalas. Balasan yang gagal atau belum pasti
menghentikan batch dan tidak membuat listing induk diposting ulang. Hasil belum
pasti tetap bisa diperiksa baca-saja; tidak ada retry otomatis atau backfill pada
posting lama, termasuk posting yang baru diselesaikan melalui resolusi manual.

Fingerprint preview jadwal kini mencakup teks promosi. **Jadwal yang dibuat sebelum
perubahan ini perlu dibatalkan/dibuat ulang**: fingerprint lama ditolak sebelum
browser/posting berjalan, bukan diam-diam memublikasikan konten yang berbeda.
Restart backend saat antrean kosong dan refresh dashboard untuk memuat preview
baru. Satu listing kini menghasilkan dua aksi publik; proteksi ini tidak menjamin
akun bebas dari pembatasan Threads.

Fitur ini tidak mengubah Worker official API terpisah di
`workers/threads-publisher` atau helper `scripts/push-threads.js`.
Tes `threadsListingReply`, `threadsPublishRunner`, `threadsContent`, dan fixture
`threadsInteraction` membuktikan kontrak dan alur lokal; bukan pengiriman ke
Threads asli.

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

### Ruang kerja AI Agent

Buka **AI Agent → Threads** (pilihan awal). Facebook memiliki panel terpisah;
angka ringkasan Facebook tidak dipresentasikan sebagai statistik Threads. Panel
Facebook baru dimuat saat pertama dibuka. Kegagalan memuat data utama Facebook
tidak memblokir halaman agent Threads.

- Form tugas memakai textarea 500 karakter dan pemilihan akun/mesin AI yang jelas.
  Izin AI dan aksi publik tetap eksplisit per run. Contoh tujuan selalu baca-saja
  dan mengosongkan kedua persetujuan.
- Form, status run, dan hasil dipisahkan; bukti teknis serta langkah dibuka melalui
  disclosure. Desktop memakai dua kolom, tablet/ponsel satu kolom; status run aktif
  didahulukan di layar sempit. Tema terang/gelap dan reduced motion didukung.
- Status antrean seluruh otomasi diperiksa berurutan sekitar setiap 2,5 detik
  setelah request sebelumnya selesai, dengan batas waktu 10 detik. Antrean sibuk,
  respons invalid, kegagalan jaringan, dan status run yang belum jelas mengunci
  tombol mulai. Pemeriksaan backend tetap menjadi otoritas, bukan status UI.
- **Hentikan setelah langkah ini** meminta stop pada run tersebut, bukan kill
  browser atau mengirim ulang aksi. Identitas, langkah terakhir, temuan, dan bukti
  hasil tetap dapat diperiksa. Persetujuan dibersihkan setelah run berakhir.
- Draft dan hasil tetap ada saat berganti Threads/Facebook atau Agent/Riwayat
  selama halaman AI Agent terpasang. Ini bukan penyimpanan draft persisten setelah
  berpindah menu utama atau memuat ulang halaman.
- Refresh bersifat spesifik: **Perbarui status antrean**, **Perbarui hasil**,
  refresh riwayat, atau **Perbarui Facebook**; tombol refresh katalog global tidak
  ditampilkan pada halaman agent. Tautan **Kelola akun** dan **Posting & jadwal di
  Produk** menuju pengelolaan yang sudah ada, bukan publisher baru.

Bukti UI lokal ada di `scratch/threads-dashboard-ui-evidence/`: viewport 1440,
1280, 1000, dan 390 piksel, tema terang, serta run yang dihentikan. Lima tes pada
`tests/threadsHistoryUi.test.js` mencakup riwayat/pemeriksaan, retensi draft,
pemisahan platform, navigasi keyboard, antrean sibuk/gagal, pemulihan/stop run,
Facebook tidak tersedia, serta payload mulai dan pembersihan izin. Pengiriman
worker dimock; tidak ada aksi publik atau panggilan model asli dari tes ini.

## Interaksi AI agent

Di **AI Agent → Threads → Agent Threads**, pilih akun dan tujuan, setujui pengiriman konteks ke
penyedia AI, lalu aktifkan **Izinkan maksimal 3 aksi like, reply, atau repost**.
Tanpa izin ini agent tetap baca-saja. Izin tidak diingat untuk run baru dari
hasil yang sudah selesai. Contoh tujuan: "Baca posting [URL], lalu like jika
relevan dengan motor; jangan membalas atau repost."

- React di Threads menggunakan like, bukan pilihan emoji Facebook.
- AI hanya dapat berinteraksi dengan URL yang sudah terbaca pada run tersebut.
  Delapan langkah total tetap berlaku, dengan maksimal tiga interaksi gabungan.
- Sebelum planner berjalan, worker memverifikasi sesi browser dan membaca
  username dari navigasi profil. Identitas disimpan pada `account_username` run
  dan dicocokkan ulang sebelum submit. Perubahan akun tidak diikuti diam-diam.
- Untuk mendaftarkan profil lama yang belum punya entri akun, jalankan
  `node scripts/threads.js --login --account-id=threads --profile=profiles/threads`.
  Perintah menyimpan akun setelah username terverifikasi. Lokasi profil, cookie,
  ID akun, dan kunci riwayat tetap sama. Akun nonaktif tidak diaktifkan otomatis.
  Identitas yang berbeda dari akun tersimpan memerlukan login manual ulang.
- Like/repost yang sudah aktif tidak dibatalkan. Repost biasa tidak membuat quote.
- Reply maksimal 500 karakter; composer yang sudah berisi teks tidak ditimpa.
  Buka **Expand composer** dari kolom postingan yang terikat ke permalink target.
  Dialog harus menunjukkan penulis, waktu, isi postingan, dan label penerima yang cocok.
  Teks balasan dan ID interaksi dicatat di langkah agent.
- Reservasi di `threads_interactions` disimpan sebelum submit. Satu pasangan
  akun/URL/aksi dengan hasil `unverified` atau `verified` tidak dikirim ulang,
  termasuk reply dengan teks berbeda. URL alias yang berbeda belum tentu berbagi
  reservasi; catatan ini tidak mencakup aktivitas di luar aplikasi.
- `verified` untuk Like berarti kontrol aktif terlihat pada kartu target. Untuk
  Repost, menu kartu target harus menampilkan kontrol pembatalan repost.
  Reply mulai sebagai `unverified` sebelum klik;
  status baru menjadi `verified` setelah permalink baru terbaca dan akun, teks,
  waktu (mulai detik submit sampai maksimal dua menit sesudahnya), serta induk
  langsungnya cocok. URL disimpan di `reply_url` dan tersedia
  melalui tautan **Buka balasan terverifikasi** pada langkah agent.
- Verifikasi reply membandingkan URL sebelum submit, waktu `submitted_at`, teks
  utuh (normalisasi spasi), username, lalu membuka ulang permalink kandidat.
  Target harus posting bertimestamp tepat sebelum balasan pada rantai ancestor;
  sekadar muncul sebagai kutipan, saudara, atau grandparent tidak cukup. Rantai
  yang terlambat dimuat ditunggu secara terbatas. Balasan tersembunyi, DOM yang
  tidak dikenali, beberapa kandidat cocok, atau jam server yang berbeda dapat
  menghasilkan `unverified`, bukan percobaan submit ulang.
- Bukti ini berbasis UI, bukan jaminan delivery permanen dari API. Jangan lakukan
  aktivitas manual serentak pada akun yang sama, terutama balasan identik dalam
  jendela publikasi dua menit: aplikasi tidak mengunci tindakan di luar sistem.
- Timeout atau crash sesudah reservasi submit tetap ambigu dan tidak dicoba ulang.
  Gunakan **AI Agent → Riwayat Threads → Periksa tanpa kirim ulang** jika metadata
  lengkap. Pemeriksaan yang tidak menemukan bukti tetap `unverified`; tidak ada
  tombol untuk menghapus reservasi atau mengubahnya menjadi gagal agar bisa retry.
- Struktur kartu, target composer, atau menu yang tidak dapat dipastikan akan
  menghentikan aksi, bukan memakai tombol global atau menebak target.
- Posting baru tetap memakai publisher listing yang sudah ada, bukan aksi planner.

### Riwayat dan pemeriksaan ulang baca-saja

Tab **Riwayat Threads** pada halaman AI Agent menampilkan akun dan identitas saat
pengiriman, target, teks reply, waktu WITA, status, tautan hasil, dan pemeriksaan
terakhir. Filter akun/status serta pagination berbasis ID tersedia (20 baris per
halaman, maksimum API 50). Ringkasan jumlah mencakup semua status pada filter akun,
bukan hanya halaman/status yang sedang ditampilkan. Akun nonaktif tetap dapat
memiliki riwayat; akun yang dihapus masih terlihat melalui filter Semua akun.

- `GET /api/threads/interactions` menerima `accountId`, `status`, `beforeId`, `limit`.
- `POST /api/threads/interactions/:id/check` memerlukan `{ "accountId": "..." }`
  yang cocok dengan pemilik catatan. Target/teks/identitas tidak diambil dari body.
- Pemeriksaan memakai lock antrean Threads yang sama dengan agent, tanpa planner
  AI. Like diperiksa dari kartu target. Repost diperiksa dengan membuka menu
  kartu target dan membaca statusnya. Reply memakai verifier permalink yang sama.
- Identitas pengirim dibekukan pada interaksi baru. Catatan lama hanya bisa memakai
  identitas dari asosiasi run yang cocok dan tidak ambigu, bukan login akun saat
  ini. Reply juga memerlukan baseline asli dan waktu submit yang tersimpan.
  Metadata lama yang tidak lengkap menampilkan alasan dan harus dicek manual;
  aplikasi tidak membuat baseline baru seolah-olah baseline pengiriman lama.
- Status pemeriksaan (`check_status`, `check_message`, `checked_at`) terpisah dari
  status pengiriman. Hanya bukti positif menaikkan `unverified` ke `verified`.
  Bukti negatif, error, dan restart tidak menghapus proteksi duplikat.
- Setiap pemeriksaan memiliki token `check_attempt`: request ganda ditolak, dan
  worker atau callback lama tidak boleh menimpa hasil pemeriksaan yang lebih baru.
- Membuka halaman Threads dapat menandai percakapan dibaca. Jangan menjalankan
  profil yang sama lewat proses browser lain saat worker bekerja.

Tes UI `tests/threadsHistoryUi.test.js` membangun dashboard, memakai API/database
uji dan Chromium fixture. Yang dimock hanya peluncuran proses worker; service
pemeriksaan baca-saja benar-benar membaca DOM fixture. Tes mencakup filter,
pagination, promosi bukti positif, hasil tetap ambigu, tampilan desktop/mobile,
dan memastikan jumlah interaksi serta counter mutasi platform tidak bertambah.
Bukti visual: `scratch/threads-history-ui-evidence/desktop.png`, `mobile.png`,
`filtered.png`. Tes ini tidak memposting apa pun ke Threads asli.

Pengujian lokal (termasuk fixture Chromium yang tidak mengakses Threads asli):

```powershell
npx jest tests/threadsReplyProof.test.js tests/threadsInteraction.test.js tests/threadsAgent.test.js tests/threadsAgentProvider.test.js tests/threadsAgentIdentity.test.js tests/threadsSearchRunner.test.js tests/threadsInteractionStore.test.js tests/threadsSearchStore.test.js tests/threadsSearchApi.test.js --runInBand
```

Fixture bukan bukti kompatibilitas seluruh variasi DOM Threads. Tidak ada jaminan
akun terhindar dari pembatasan.

### Hasil uji langsung 16 November 2026

Eksekutor `performThreadsInteraction` diuji melalui `openThreadsSession` dan
profil aplikasi `profiles/threads`, sebagai `@larisbanar` (bukan Tabbit):

- Repost pada `https://www.threads.com/@calalica.id/post/Dfy1A5GiagN`
  tetap aktif setelah buka ulang; menu menampilkan `Remove Remove`.
- Balasan "Boleh kenalan, pada usaha apa aja nih?" terlihat setelah reload,
  dengan URL `https://www.threads.com/@larisbanar/post/DfzFqHKmqLk`.
- Like pada `https://www.threads.com/@charutea.id/post/Dfy8tnTozF0`
  tetap aktif setelah buka ulang (`Unlike 2`, ikon hati merah).
- Percobaan like pertama pada posting calalica timeout. Reservasi #1 tetap
  `unverified` dan tidak diulang. Reservasi #2, #3, dan #4 direkonsiliasi menjadi
  `verified` setelah pemeriksaan halaman langsung; bukan berdasarkan jumlah saja.

Bukti lokal: `scratch/threads-live-evidence/verification.json`,
`verification.png`, dan `like-verified.png`. Skrip inspeksi dan uji terbatas ada
pada `scratch/threads-live-*.js`; menjalankan ulang skrip aksi dapat mengubah akun
publik. Jangan jadikan tes live bagian suite otomatis.

Uji sebelumnya mencatat label dengan angka animasi, node React yang diganti saat
hidrasi, composer inline, dan label menu repost yang berulang. Jalur reply membuka
composer dari kolom target. Status repost dibaca dari menu kartu target. Jika
bukti repost setelah submit tidak tersedia, status tetap `unverified`.

Uji eksekutor di atas menggunakan balasan yang disusun manual, bukan keluaran
planner AI. Pengujian end-to-end terpisah dijelaskan berikut.

### Uji dashboard → model → antrean → Threads

Run **#14**, 16 November 2026, berhasil melalui UI modal Agent Threads:

1. UI mengirim tujuan, mesin API, persetujuan AI, dan izin interaksi ke endpoint
   aplikasi yang sebenarnya. Tidak ada respons model, antrean, atau aksi yang dimock.
2. Worker memverifikasi `@larisbanar`, mengadopsi profil lama tanpa memindahkan
   data, dan mengikat identitas pada run.
3. Model Groq (`openai/gpt-oss-120b`) memutuskan `conversation → like → finish`
   pada `https://www.threads.com/@teru.jkt/post/DfzC5ZXE8s3`.
4. Tepat satu interaksi (#5) dicatat sebagai `verified`. Dashboard menampilkan
   identitas, ketiga langkah, dan ringkasan. Tidak ada error JavaScript dashboard.
5. Verifikasi terpisah dengan membuka ulang profil dan posting masih menemukan
   `Unlike 1`. Tes tidak mengirim reply, repost, atau follow tambahan.

Run #13 sebelumnya dihentikan validator sebelum aksi apa pun karena model
meminta like pada URL yang belum dibaca. Prompt dan schema keputusan kini
memberikan `allowedActions`: aksi tulis baru tersedia setelah bukti terbaca;
validator tetap memeriksa URL, izin, batas aksi, dan duplikat secara independen.

Bukti lokal: `scratch/threads-agent-e2e-evidence/run-14.json`,
`dashboard-result.png`, dan `threads-like-verified.png`.
`scratch/threads-agent-dashboard-e2e.js` adalah skrip LIVE opt-in, bukan tes CI.
Ia menjalankan instance aplikasi localhost sementara tanpa scheduler pada port
acak, memakai build dashboard, database asli dan worker Playwright asli setelah
memastikan instance utama idle. Instance utama tidak dihentikan atau di-restart.
Jangan jalankan ulang tanpa memeriksa riwayat interaksi.

### Uji reply terverifikasi dan repost melalui planner

Run **#17** berhasil dari dashboard menggunakan model Groq asli:
`conversation → reply → repost → finish`. Akun: `@larisbanar`.

- Target: `https://www.threads.com/@erdaniaekaputri/post/Dfy2bsSofh5`, berisi
  permintaan informasi influencer Sangatta.
- Balasan yang diputuskan model: "Influencer untuk promosi bidang apa?"
- Interaksi #7 otomatis `verified`, dengan URL
  `https://www.threads.com/@larisbanar/post/Dfzicuemi_R`.
- Interaksi #8 adalah satu repost pada posting asli, juga `verified`.
- Dashboard menampilkan keempat langkah, identitas run, dan tautan permalink.
  Pemeriksaan independen setelah worker selesai masih menemukan isi balasan
  pada induk yang benar dan menu `Remove Remove` untuk repost.
- Skrip E2E awal melaporkan kegagalan pada pemeriksaan independen yang membaca
  parent sebelum selesai hydration, bukan kegagalan worker. Tidak ada job yang
  dikirim ulang: pemeriksaan baca-saja terpisah kemudian lulus. Penantian parent
  pada harness telah diperbaiki.

Bukti: `scratch/threads-reply-repost-e2e-evidence/run-17.json`,
`run-17-independent-verification.json`, `dashboard-result.png`,
`reply-permalink-verified.png`, dan `threads-repost-verified.png`.
Skrip LIVE: `scratch/threads-reply-repost-dashboard-e2e.js`; jangan masukkan ke CI
atau menjalankannya ulang tanpa memeriksa reservasi dan posting.

Run #15 berhenti sebelum browser berinteraksi karena keputusan finish tidak
memiliki ringkasan. Run #16 mengirim satu balasan sapaan pada posting lain, lalu
berhenti `unverified` karena ancestor belum selesai dimuat; tidak melanjutkan
repost. Pemeriksaan baca-saja setelah perbaikan hydration memverifikasi interaksi
#6 tanpa mengirim ulang. Bukti: `scratch/threads-reply-verification-evidence/reconcile-6.json`.

Like, reply, dan repost melalui mesin API kini masing-masing mempunyai bukti
langsung. Mesin Codex belum diuji live pada alur terbaru. Riwayat dan pemeriksaan
baca-saja kini tersedia; reset manual reservasi ambigu tidak disediakan. Restart
backend setelah pembaruan agar API
hasil run memuat relasi interaksi dan `reply_url`; build frontend perlu dimuat
ulang di browser.

## Batas

- Bukan Threads API resmi. DOM Threads bisa berubah.
- Risiko checkpoint/restrict akun. Jangan uji dengan akun utama.
- Satu akun satu profile Chrome; jangan jalankan dua posting paralel.
- Belum ada pemilihan akun di tombol posting Workspace (masih akun login pertama).
- Belum ada proxy per akun.
- Belum ada scheduler Threads.
- Worker Cloudflare/`push-threads.js` lama tetap ada sebagai jalur API terpisah.

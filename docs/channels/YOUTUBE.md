# Channel YouTube (Video & YouTube Shorts)

LarisPosting mendukung upload **YouTube Video** dan **YouTube Shorts** secara **100% gratis** lewat **YouTube Data API v3** resmi (OAuth 2.0) — tanpa Playwright, tanpa browser bot, dan mendukung jadwal native YouTube (`publishAt`).

## 1. Setup Gratis Google Cloud OAuth 2.0

1. Buka [Google Cloud Console](https://console.cloud.google.com/), buat project gratis, lalu aktifkan **YouTube Data API v3**.
2. Buka **APIs & Services -> OAuth consent screen**:
   - Pilih **External**, isi nama app (mis. `LarisPosting Local`), tambahkan email Google kamu di **Test users**.
3. Buka **APIs & Services -> Credentials -> Create Credentials -> OAuth client ID**:
   - Application type: **Web application**
   - Authorized redirect URI: `http://127.0.0.1:3000/api/youtube/oauth/callback`
4. Salin **Client ID** & **Client Secret**, lalu masukkan lewat **Pengaturan -> Integrasi & API -> YouTube Data API v3** (atau langsung ke `.env`):

```env
YOUTUBE_CLIENT_ID=xxxx.apps.googleusercontent.com
YOUTUBE_CLIENT_SECRET=GOCSPX-...
YOUTUBE_REDIRECT_URI=http://127.0.0.1:3000/api/youtube/oauth/callback
```

5. Buka **Akun -> YouTube -> Tambah channel -> Hubungkan Google**.

## 2. Catatan Aturan YouTube API (Unverified App)

- Kuota gratis: **10.000 unit/hari** (~6 upload video/hari per Google Cloud project).
- Selama app masih status *Testing / unverified*, YouTube otomatis mengunci video hasil upload API menjadi `private` sampai lolos audit gratis YouTube API (atau kamu ubah `Private -> Public` 1-klik di YouTube Studio).
- **Deteksi Shorts**: video vertikal (`9:16`) dengan format `shorts` otomatis diberi tag `#Shorts` di deskripsi bila belum ada.
- **Jadwal native**: bila `publishAt` / jadwal masa depan diisi, LarisPosting otomatis kirim `privacyStatus: "private"` + `publishAt` sesuai spesifikasi YouTube Data API v3.

## 3. REST Endpoints & CLI

- `GET /api/youtube/status`
- `GET /api/youtube/accounts` / `POST /api/youtube/accounts`
- `POST /api/youtube/accounts/:id/oauth/start`
- `GET /api/youtube/uploads`
- `POST /api/youtube/upload`
- `POST /api/upload-video` (`.mp4`, `.mov`, `.webm`, maks 256MB, validasi magic bytes)

```bash
node scripts/agent-cli.js youtube status
node scripts/agent-cli.js youtube accounts
node scripts/agent-cli.js youtube upload --account=yt_1 --video=/assets/demo.mp4 --title="Review Helm" --format=shorts --privacy=private
```

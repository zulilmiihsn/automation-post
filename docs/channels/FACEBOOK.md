# Facebook Agent Playbook — LarisPosting

Panduan lengkap untuk AI Agent terminal saat mengoperasikan kanal **Facebook** (Marketplace, Viral Share ke Grup, Sundul/Bump, Komentar, dan Messenger Chat) melalui `scripts/agent-cli.js` atau REST API lokal (`http://127.0.0.1:3000`).

---

## 1. Spesifikasi & Batasan Kanal

| Atribut | Nilai / Aturan |
| --- | --- |
| Executor | Playwright Stealth (`profiles/akun_*`) |
| Marketplace Listing | **Wajib foto lokal** (`/assets/...`), harga, judul, kategori, kondisi |
| Feed / Viral Share | Mendukung teks + foto; master post diverifikasi permalink dulu sebelum dibagikan ke grup |
| Bank Konten Auto-Publish | **Tidak didukung** (`CHANNEL_UNSUPPORTED` pada `/api/content-bank/targets/:id/publish`). Gunakan `fb run` atau posting katalog |
| Messenger Chat | Mendukung sinkron inbox, baca thread, draf AI, kirim manual, dan follow-up otomatis |
| Login / PIN / 2FA | **Manual headful browser saja.** Jangan pernah bypass CAPTCHA atau PIN E2EE Messenger |
| Kunci Browser | 1 browser aktif global (`GET /api/automation-status` harus `isAnyRunning: false`) |

---

## 2. Pre-Flight Check (Wajib Sebelum Aksi Browser)

```powershell
node scripts/agent-cli.js status
node scripts/agent-cli.js accounts facebook
node scripts/agent-cli.js stores
node scripts/agent-cli.js budget
```

Pastikan:
- `queue.isAnyRunning === false`
- Akun tujuan memiliki `linked: true` dan `isActive: true` (jika nonaktif, aktifkan via `accounts toggle facebook <id> --active=true`).

---

## 3. Referensi CLI Lengkap (`scripts/agent-cli.js`)

### Akun & Produk (Jualan)
```powershell
# Daftar & toggle akun Facebook
node scripts/agent-cli.js accounts facebook
node scripts/agent-cli.js accounts toggle facebook <accountId> --active=true

# Upload foto lokal -> dapat { imagePath: "/assets/<uuid>.jpg" }
node scripts/agent-cli.js upload "C:\path\foto-produk.jpg"

# Kelola produk (bisa filter per toko via --store=<groupId>)
node scripts/agent-cli.js products list --store=1
node scripts/agent-cli.js products get <listingId>
node scripts/agent-cli.js products create --title="Honda Beat 2021 Mulus" --price=14500000 --desc="Surat lengkap, pajak hidup" --photos='["/assets/uuid.jpg"]' --store=1
node scripts/agent-cli.js products update <listingId> --json='{"price":14000000}'
node scripts/agent-cli.js products delete <listingId>
```

### Otomasi Jualan & Promosi
```powershell
# Jalankan mode spesifik (CLI otomatis cek antrean idle)
node scripts/agent-cli.js fb run marketplace --account=<accountId>
node scripts/agent-cli.js fb run viral --account=<accountId>
node scripts/agent-cli.js fb run sundul --account=<accountId>
node scripts/agent-cli.js fb run comment --account=<accountId> --url="https://www.facebook.com/..."
node scripts/agent-cli.js fb run chat --account=<accountId>

# Hentikan semua proses otomasi yang berjalan
node scripts/agent-cli.js fb stop
```

### Messenger Inbox & Chat
```powershell
# Daftar percakapan & baca isi pesan (encoding base64url ditangani otomatis oleh CLI)
node scripts/agent-cli.js inbox facebook --account=<accountId>
node scripts/agent-cli.js messages facebook "<threadKey>"

# Sinkron inbox terbaru via browser
node scripts/agent-cli.js sync-inbox facebook --account=<accountId>

# Minta draf balasan AI, lalu kirim setelah dicek/disetujui
node scripts/agent-cli.js fb chat-draft --thread="<threadKey>" --text="Masih ready kak? Bisa nego?"
node scripts/agent-cli.js send-dm facebook --account=<accountId> --thread="<threadKey>" --text="Masih ready kak..."

# Follow-up otomatis & tandai sudah dibaca
node scripts/agent-cli.js followup-dm facebook --account=<accountId>
node scripts/agent-cli.js fb chat-read "<threadKey>"
```

### Monitoring & Laporan
```powershell
node scripts/agent-cli.js reports list
node scripts/agent-cli.js reports get 2026-12-15
node scripts/agent-cli.js reports activity
node scripts/agent-cli.js logs --limit=40 --level=ERROR
```

---

## 4. Endpoint REST API Facebook

| Method & Path | Payload / Query | Catatan |
| --- | --- | --- |
| `GET /api/accounts` | — | Daftar akun FB (`fbName`, `fbPic`, `linked`, `isActive`) |
| `POST /api/accounts` | `{ name? }` | Buat slot akun baru |
| `POST /api/accounts/:id/toggle` | `{ isActive: boolean }` | Aktif/nonaktif akun |
| `POST /api/accounts/:id/link` | — | Buka browser login manual |
| `POST /api/accounts/:id/logout` | — | Hapus sesi cookies/storage |
| `POST /api/run-automation` | `{ mode, accountId?, targetUrl? }` | `mode`: `marketplace`, `viral`, `comment`, `chat`, `all` |
| `POST /api/run-sundul` | `{ autoMode, ids?, accountId? }` | Auto-bump listing lama |
| `POST /api/stop-automation` | `{ mode: "all" }` | Stop proses berjalan |
| `GET /api/chat/threads` | `?accountId=` | Daftar thread Messenger |
| `GET /api/chat/threads/:base64urlKey/messages` | — | Pesan dalam 1 thread |
| `POST /api/chat/sync` | `{ accountId? }` | Sinkron inbox via Playwright |
| `POST /api/chat/reply/generate` | `{ key, buyerMessage, accountId? }` | Generate draf balasan AI |
| `POST /api/chat/send` | `{ accountId, key, text }` | Kirim balasan (reserve-before-submit) |
| `POST /api/chat/followup` | `{ accountId? }` | Follow-up buyer yang belum membalas |

---

## 5. Playbook Agent Standar

### A. Tambah & Tayangkan Produk Baru
1. Upload foto produk: `upload "C:\foto\item.jpg"` -> catat `imagePath`.
2. Buat produk di toko target: `products create --title=... --price=... --photos='["<imagePath>"]' --store=<id>`.
3. Cek antrean (`status`) dan jalankan: `fb run marketplace --account=<id>`.
4. Pantau hasil melalui `status` dan `logs --limit=20`.

### B. Balas Pembeli di Messenger
1. Jalankan `sync-inbox facebook --account=<id>`.
2. Ambil daftar thread: `inbox facebook --account=<id>`.
3. Baca konteks percakapan: `messages facebook "<threadKey>"`.
4. Siapkan draf (`fb chat-draft`), pastikan sesuai harga/stok di `products list`, lalu kirim dengan `send-dm facebook`.

---

## 6. Penanganan Error & Larangan Keras

- **`409 Conflict` (Queue Busy / Duplicate Guard)**: Jangan retry paksa. Tunggu proses selesai atau cek `logs`.
- **`unverified` pada Viral Master atau Chat Send**: Jangan pernah ulangi pengiriman otomatis. Minta rekonsiliasi manual (`scripts/resolve-viral-master.js` atau `scripts/resolve-chat-attempt.js`).
- **PIN E2EE / Checkpoint / Login Screen**: Berhenti dan laporkan ke user agar diselesaikan manual di browser headful.

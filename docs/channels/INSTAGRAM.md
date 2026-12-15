# Instagram Agent Playbook — LarisPosting

Panduan lengkap untuk AI Agent terminal saat mengoperasikan kanal **Instagram** (Feed Post, Penjadwalan, Insights/Metrics, dan DM Inbox) melalui `scripts/agent-cli.js` atau REST API lokal.

---

## 1. Spesifikasi & Batasan Kanal

| Atribut | Nilai / Aturan |
| --- | --- |
| Executor | Playwright Stealth (`profiles/instagram_accounts/*`), 100% API-free |
| Panjang Caption | **Maksimal 2.200 karakter** |
| Media (CRITICAL) | **WAJIB foto lokal di `/assets/...`** untuk semua Feed Post (baik Jualan maupun Bank Konten). Text-only ditolak fail-closed (`INSTAGRAM_IMAGE_REQUIRED`) |
| Bank Konten Auto-Publish | **Didukung** (`space=growth` & `space=affiliate`) selama `imagePath` valid di `/assets/...` |
| Jadwal Posting | Wajib **WITA**, minimal >30 detik di masa depan, wajib `previewHash` (`fingerprint` dari `ig preview`) |
| Insights / Metrics | Membaca `likes` dan `comments` live dari permalink post yang sudah tayang |
| DM Inbox | Sinkron inbox, baca pesan, kirim DM ke `threadUrl`, dan follow-up AI |

---

## 2. Pre-Flight Check

```powershell
node scripts/agent-cli.js status
node scripts/agent-cli.js accounts instagram
```

Pastikan `queue.isAnyRunning === false`, dan akun target memiliki `linked: true` serta `is_active: true`.

---

## 3. Referensi CLI Lengkap (`scripts/agent-cli.js`)

### Akun, Preview, & Posting Produk (Jualan)
```powershell
node scripts/agent-cli.js accounts instagram
node scripts/agent-cli.js accounts toggle instagram <accountId> --active=true

# Preview caption + imagePath + fingerprint (pastikan imagePath tidak null!)
node scripts/agent-cli.js ig preview <listingId>

# Posting 1 produk ke Feed Instagram
node scripts/agent-cli.js ig post --account=<accountId> --listing=<listingId>

# Riwayat posting Instagram
node scripts/agent-cli.js ig posts --account=<accountId>
```

### Penjadwalan Produk
```powershell
node scripts/agent-cli.js ig schedule list --account=<accountId>
node scripts/agent-cli.js ig schedule create --account=<accountId> --listing=<listingId> --at="2026-12-16T10:00" --preview-hash="<fingerprint>"
node scripts/agent-cli.js ig schedule cancel <scheduleId>
```

### Bank Post (Growth) & Affiliate
```powershell
# 1. Wajib upload foto lokal dulu -> ambil imagePath
node scripts/agent-cli.js upload "C:\path\konten-ig.jpg"

# 2. Buat post di Bank Konten dengan imagePath tersebut
node scripts/agent-cli.js posts create --title="Carousel Tips" --text="Caption lengkap..." --image="/assets/<uuid>.jpg" --targets='[{"channel":"instagram","accountId":"instagram_1","scheduledAt":null}]'

# 3. Publish target
node scripts/agent-cli.js posts publish <targetId>
```

### Insights & Analytics
```powershell
# Ringkasan analytics tersimpan (metrics, totals, posts, dm)
node scripts/agent-cli.js ig analytics --account=<accountId>

# Capture likes & comments terbaru dari browser untuk 1 postId yang punya post_url
node scripts/agent-cli.js ig metrics <postId> --account=<accountId>
```

### Instagram DM
```powershell
node scripts/agent-cli.js sync-inbox instagram
node scripts/agent-cli.js inbox instagram --account=<accountId>
node scripts/agent-cli.js messages instagram "<threadKey>"
node scripts/agent-cli.js send-dm instagram --account=<accountId> --thread="https://www.instagram.com/direct/t/..." --text="Halo kak..."
node scripts/agent-cli.js followup-dm instagram
```

---

## 4. Endpoint REST API Instagram

| Method & Path | Payload / Query | Catatan |
| --- | --- | --- |
| `GET /api/instagram/accounts` | — | Daftar akun (`username`, `avatar_url`, `account_type`, `linked`, `is_active`) |
| `POST /api/instagram/accounts` | `{ name, accountType?: "personal"\|"business" }` | Buat slot akun baru |
| `POST /api/instagram/accounts/:id/toggle` | `{ isActive }` | Aktif/nonaktif akun |
| `POST /api/instagram/accounts/:id/logout` | — | Hapus profil & avatar, set `linked=0` |
| `POST /api/instagram/login` | `{ accountId? }` | Buka browser login manual + unduh avatar |
| `GET /api/instagram/preview` | `?listingId=` | Return `caption`, `imagePath`, `fingerprint` |
| `POST /api/instagram/run` | `{ accountId, listingIds, limit, force? }` | Publish feed via Playwright |
| `GET /api/instagram/posts` | `?accountId=` | Riwayat post |
| `GET /api/instagram/schedules` | `?accountId=` | Daftar jadwal |
| `POST /api/instagram/schedules` | `{ accountId, listingId, scheduledAt, previewHash }` | Jadwal WITA |
| `POST /api/instagram/schedules/:id/cancel` | — | Batalkan jadwal |
| `GET /api/instagram/analytics` | `?accountId=` | Data analytics & DM |
| `POST /api/instagram/metrics/capture` | `{ accountId, postId }` | Ambil likes/comments live via browser |
| `GET /api/instagram/threads` | `?accountId=` | Daftar DM |
| `GET /api/instagram/threads/:key/messages` | — | Pesan dalam 1 thread |
| `POST /api/instagram/threads/sync` | — | Sinkron inbox DM |
| `POST /api/instagram/send` | `{ accountId, threadUrl, text }` | Kirim DM |
| `POST /api/instagram/followup` | — | Follow-up AI |

---

## 5. Penanganan Error & Larangan Keras

- **`INSTAGRAM_IMAGE_REQUIRED` (`400`)**: Jangan coba publish post Instagram tanpa foto lokal di `assets/`. Upload dulu lewat `upload <filePath>`.
- **`unverified` setelah publish/send**: Berhenti dan laporkan ke user. Verifikasi permalink di profil Instagram sebelum aksi lanjutan; jangan pernah retry membabi-buta.
- **Akun belum login / sesi kedaluwarsa**: Minta user klik **Login / Login Ulang** di tab Akun (browser headful).

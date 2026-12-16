# Threads Agent Playbook — LarisPosting

Panduan lengkap untuk AI Agent terminal saat mengoperasikan kanal **Threads** (Jualan, Bank Post Growth, Affiliate, Pencarian Publik, Balasan Komentar, dan DM Inbox/Requests) melalui `scripts/agent-cli.js` atau REST API lokal.

---

## 1. Spesifikasi & Batasan Kanal

| Atribut | Nilai / Aturan |
| --- | --- |
| Executor | Playwright Stealth (`profiles/threads_accounts/*` & legacy `profiles/threads`) + Cloudflare Worker opsional |
| Panjang Teks | **Maksimal 500 karakter** |
| Media | Mendukung **text-only** maupun **foto** (1 foto lokal di `/assets/...`) |
| Bank Konten Auto-Publish | **Didukung penuh** (`space=growth` & `space=affiliate` untuk post feed) |
| Jadwal Posting | Wajib **WITA (`YYYY-MM-DDTHH:mm`)**, minimal >30 detik di masa depan, wajib `previewHash` dari `threads preview` |
| DM Inbox + Requests | Mendukung baca inbox & message requests, kirim DM by `threadUrl` atau `username`, dan AI follow-up (fail-closed) |
| Keamanan Identitas | Sesi browser diverifikasi username-nya (`bindThreadsAccountSession`); mismatch menolak eksekusi (`409`/`400`) |

---

## 2. Pre-Flight Check

```powershell
node scripts/agent-cli.js status
node scripts/agent-cli.js accounts threads
```

Pastikan `queue.isAnyRunning === false`, dan akun target memiliki `linked: true` serta `is_active: true`.

---

## 3. Referensi CLI Lengkap (`scripts/agent-cli.js`)

### Akun, Preview, & Posting Produk (Jualan)
```powershell
node scripts/agent-cli.js accounts threads
node scripts/agent-cli.js accounts toggle threads <accountId> --active=true

# Preview teks + promo reply + previewHash (wajib dicek sebelum jadwal)
node scripts/agent-cli.js threads preview <listingId>

# Posting 1 produk sekarang
node scripts/agent-cli.js threads post --account=<accountId> --listing=<listingId> --topic="Otomotif"

# Riwayat posting Threads
node scripts/agent-cli.js threads posts --account=<accountId>
```

### Penjadwalan Produk
```powershell
node scripts/agent-cli.js threads schedule list --account=<accountId>
node scripts/agent-cli.js threads schedule create --account=<accountId> --listing=<listingId> --at="2026-12-16T09:00" --preview-hash="<hash>" --topic="Otomotif"
node scripts/agent-cli.js threads schedule cancel <scheduleId>
```

### Bank Post (Growth) & Affiliate
```powershell
# Buat post growth di Bank Konten (bisa tanpa gambar atau dengan /assets/...)
node scripts/agent-cli.js posts create --title="Tips Motor" --text="3 hal wajib dicek..." --targets='[{"channel":"threads","accountId":"threads","scheduledAt":null}]'
node scripts/agent-cli.js posts publish <targetId>

# Affiliate agentic loop
node scripts/agent-cli.js affiliate research "https://s.shopee.co.id/..." --create
node scripts/agent-cli.js affiliate today --limit=3 --channel=threads --playbook=post --queue --account=<accountId>
node scripts/agent-cli.js affiliate hunt <itemId> --channel=threads --account=<accountId> --playbook=comment --limit=3
```

### Pencarian Publik & Balasan Komentar
```powershell
# Pencarian berjalan async -> mengembalikan { success: true, id }
node scripts/agent-cli.js threads search --account=<accountId> --query="cari motor berau"

# Polling hasil tepat berdasarkan ID pencarian (hindari /latest saat multi-query)
node scripts/agent-cli.js threads search-get <searchId>

# Ambil pencarian terakhir
node scripts/agent-cli.js threads searches --account=<accountId> --source=search

# Komentar pada postingan sendiri
node scripts/agent-cli.js threads replies <postId>
node scripts/agent-cli.js threads sync-replies <postId>
node scripts/agent-cli.js threads mark-reply <replyId> --handled=true

# Riwayat interaksi (like/comment/repost)
node scripts/agent-cli.js threads interactions --account=<accountId>
```

### Threads DM (Inbox & Requests)
```powershell
node scripts/agent-cli.js sync-inbox threads --account=<accountId>
node scripts/agent-cli.js inbox threads --account=<accountId>
node scripts/agent-cli.js messages threads "<threadKey>"

# Balas thread yang sudah ada (--thread) ATAU mulai DM baru (--user)
node scripts/agent-cli.js send-dm threads --account=<accountId> --thread="https://www.threads.com/messages/..." --text="Halo kak, masih ready..."
node scripts/agent-cli.js send-dm threads --account=<accountId> --user="pembeli123" --text="Halo kak..."

# AI follow-up DM (fail-closed: cek scroll settle, arah pesan, & cooldown)
node scripts/agent-cli.js followup-dm threads --account=<accountId>
```

---

## 4. Endpoint REST API Threads

| Method & Path | Payload / Query | Catatan |
| --- | --- | --- |
| `GET /api/threads/accounts` | — | Daftar akun (`username`, `avatar_url`, `linked`, `is_active`) |
| `POST /api/threads/accounts/:id/toggle` | `{ isActive }` | Aktif/nonaktif akun |
| `POST /api/threads/accounts/:id/login` | — | Buka browser login + unduh avatar otomatis |
| `POST /api/threads/accounts/:id/logout` | — | Hapus profil & avatar, set `linked=0` |
| `GET /api/threads/preview` | `?listingId=` | Return `text`, `promoReply`, `imageUrl`, `previewHash` |
| `POST /api/threads/run` | `{ accountId, listingIds, limit, topic?, force? }` | Publish via browser |
| `GET /api/threads/posts` | `?accountId=` | Riwayat post |
| `GET /api/threads/schedules` | `?accountId=` | Daftar jadwal |
| `POST /api/threads/schedules` | `{ accountId, listingId, scheduledLocal, previewHash, topic? }` | `scheduledLocal`: `YYYY-MM-DDTHH:mm` (WITA) |
| `POST /api/threads/schedules/:id/cancel` | — | Batalkan jadwal |
| `POST /api/threads/searches` | `{ accountId, source: "search", targetType: "home", query }` | Async; return `{ success, id }` |
| `GET /api/threads/searches/:id` | — | Status (`queued`/`running`/`completed`/`failed`) & `results` |
| `GET /api/threads/posts/:id/replies` | — | Daftar komentar masuk |
| `POST /api/threads/posts/:id/replies/sync` | — | Sinkron komentar via browser |
| `POST /api/threads/replies/:id/handled` | `{ handled: boolean }` | Tandai sudah dibalas |
| `GET /api/threads/dm/threads` | `?accountId=` | Daftar DM (inbox & requests) |
| `GET /api/threads/dm/threads/:key/messages` | — | Riwayat pesan 1 thread |
| `POST /api/threads/dm/sync` | `{ accountId? }` | Sinkron inbox & message requests |
| `POST /api/threads/dm/send` | `{ accountId, threadUrl \| username, text }` | Reserve-before-submit + verifikasi bubble |
| `POST /api/threads/dm/followup` | `{ accountId? }` | Follow-up AI (fail-closed) |

---

## 5. Penanganan Error & Invariant Khusus Threads

- **`409` pada `dm/send`**: Terjadi jika scroll belum settle, arah pesan terakhir tidak terverifikasi, atau pembeli sudah dibalas untuk hash pesan yang sama. **Jangan retry otomatis.** Sync ulang dan inspeksi pesan terakhir terlebih dahulu.
- **`409` pada `schedules`**: Terjadi jika teks/gambar listing berubah sejak `preview` (hash mismatch) atau listing sudah punya jadwal aktif. Panggil `threads preview <listingId>` ulang.
- **Anti-duplikasi post**: Listing yang sudah `published` dalam 7 hari terakhir dilewati kecuali eksplisit `--force` (gunakan `--force` hanya atas instruksi user).
- **Komentar Affiliate (`hunt`)**: `affiliate hunt --queue` sengaja menyimpan draft tanpa target auto-publish feed agar balasan tidak terposting sebagai post feed baru.

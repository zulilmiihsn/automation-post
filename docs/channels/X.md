# X (Twitter) Agent Playbook — LarisPosting

Panduan lengkap untuk AI Agent terminal saat mengoperasikan kanal **X (Twitter)** (Tweet Jualan, Bank Post Growth, Affiliate, Buyer Search, Reply Publik, dan DM Inbox) melalui `scripts/agent-cli.js` atau REST API lokal.

---

## 1. Spesifikasi & Batasan Kanal

| Atribut | Nilai / Aturan |
| --- | --- |
| Executor | Playwright dengan **Native Chrome** (`profiles/x_accounts/*`, anti-deteksi bot login) |
| Panjang Teks | **Maksimal 280 karakter** (diperiksa ketat fail-closed untuk tweet & reply) |
| Media | Mendukung **text-only** maupun **foto** (1 foto lokal di `/assets/...`) |
| Bank Konten Auto-Publish | **Didukung penuh** (`space=growth` & `space=affiliate` untuk tweet feed) |
| Buyer Search & Reply | Sinkron pencarian tweet buyer (`POST /api/x/search` -> `{ searchId, query, results }`), draf balasan AI, dan kirim reply dengan reserve-before-submit |
| Jadwal Posting | Wajib **WITA**, minimal >30 detik di masa depan, wajib `previewHash` (`fingerprint` dari `x preview`) |
| Challenge / Rate Limit Login | Jika `X_CHALLENGE_REQUIRED` atau login kena limit dari X, **berhenti segera** — jangan loop/bypass |

---

## 2. Pre-Flight Check

```powershell
node scripts/agent-cli.js status
node scripts/agent-cli.js accounts x
```

Pastikan `queue.isAnyRunning === false`, dan akun target memiliki `linked: true` serta `is_active: true`.

---

## 3. Referensi CLI Lengkap (`scripts/agent-cli.js`)

### Akun, Preview, & Posting Produk (Jualan)
```powershell
node scripts/agent-cli.js accounts x
node scripts/agent-cli.js accounts toggle x <accountId> --active=true

# Preview tweet (<= 280 char) + fingerprint
node scripts/agent-cli.js x preview <listingId>

# Publish 1 produk ke X sekarang
node scripts/agent-cli.js x post --account=<accountId> --listing=<listingId>

# Riwayat post X
node scripts/agent-cli.js x posts --account=<accountId>
```

### Penjadwalan Produk
```powershell
node scripts/agent-cli.js x schedule list --account=<accountId>
node scripts/agent-cli.js x schedule create --account=<accountId> --listing=<listingId> --at="2026-12-16T09:30" --preview-hash="<fingerprint>"
node scripts/agent-cli.js x schedule cancel <scheduleId>
```

### Riset Buyer & Reply Publik
```powershell
# Cari tweet buyer (sync -> mengembalikan { searchId, query, results })
node scripts/agent-cli.js x search --account=<accountId> --query="cari motor bekas berau" --limit=15

# Lihat riwayat pencarian & hasil tweet dari searchId tertentu
node scripts/agent-cli.js x searches --account=<accountId>
node scripts/agent-cli.js x results <searchId>

# Buat draf balasan AI (<= 280 karakter)
node scripts/agent-cli.js x reply-draft --text="Ada rekomendasi motor matic bekas di Berau?" --author="pembeli_x" --query="motor berau"

# Kirim balasan ke 1 post X (reserve-before-submit, anti-duplikat)
node scripts/agent-cli.js x reply --account=<accountId> --url="https://x.com/pembeli_x/status/1234567890" --text="Halo kak, ready Beat 2021..."

# Riwayat balasan X
node scripts/agent-cli.js x replies --account=<accountId>
```

### Bank Post (Growth) & Affiliate
```powershell
# Buat tweet growth (<= 280 karakter)
node scripts/agent-cli.js posts create --title="Thread Tips" --text="Tips cek surat motor bekas sebelum DP..." --targets='[{"channel":"x","accountId":"x_1","scheduledAt":null}]'
node scripts/agent-cli.js posts publish <targetId>

# Affiliate hunt target tweet buyer di X
node scripts/agent-cli.js affiliate hunt <itemId> --channel=x --account=<accountId> --playbook=comment --limit=3
```

### X Direct Messages (DM)
```powershell
node scripts/agent-cli.js sync-inbox x --account=<accountId>
node scripts/agent-cli.js inbox x --account=<accountId>
node scripts/agent-cli.js messages x "<threadKey>"
node scripts/agent-cli.js send-dm x --account=<accountId> --thread="https://x.com/messages/..." --text="Halo kak..."
node scripts/agent-cli.js followup-dm x --account=<accountId>
```

---

## 4. Endpoint REST API X

| Method & Path | Payload / Query | Catatan |
| --- | --- | --- |
| `GET /api/x/accounts` | — | Daftar akun (`username`, `avatar_url`, `linked`, `is_active`) |
| `POST /api/x/accounts` | `{ name }` | Buat slot akun baru |
| `POST /api/x/accounts/:id/toggle` | `{ isActive }` | Aktif/nonaktif akun |
| `POST /api/x/accounts/:id/logout` | — | Hapus profil & avatar, set `linked=0` |
| `POST /api/x/login` | `{ accountId? }` | Buka native Chrome login manual + unduh avatar |
| `GET /api/x/preview` | `?listingId=` | Return `text`, `imagePath`, `fingerprint` |
| `POST /api/x/run` | `{ accountId, listingIds, limit, force? }` | Publish tweet produk |
| `GET /api/x/posts` | `?accountId=` | Riwayat tweet |
| `GET /api/x/schedules` | `?accountId=` | Daftar jadwal |
| `POST /api/x/schedules` | `{ accountId, listingId, scheduledAt, previewHash }` | Jadwal WITA |
| `POST /api/x/schedules/:id/cancel` | — | Batalkan jadwal |
| `POST /api/x/search` | `{ accountId, query, limit? }` | Sync search -> `{ searchId, query, results }` |
| `GET /api/x/searches` | `?accountId=` | Riwayat pencarian |
| `GET /api/x/searches/:id/results` | — | Tweet hasil 1 pencarian |
| `POST /api/x/replies/draft` | `{ buyerMessage, author?, query? }` | Draf balasan AI (<= 280 char) |
| `POST /api/x/replies` | `{ accountId, postUrl, text }` | Balas tweet (reserve-before-submit) |
| `GET /api/x/replies` | `?accountId=` | Riwayat balasan |
| `GET /api/x/dm/threads` | `?accountId=` | Daftar DM X |
| `GET /api/x/dm/threads/:key/messages` | — | Isi pesan 1 thread |
| `POST /api/x/dm/sync` | `{ accountId? }` | Sinkron inbox DM X |
| `POST /api/x/dm/send` | `{ accountId, threadUrl, text }` | Kirim DM X |
| `POST /api/x/dm/followup` | `{ accountId? }` | Follow-up DM AI |

---

## 5. Penanganan Error & Invariant Khusus X

- **`X_TEXT_TOO_LONG` (`400`)**: Pastikan teks <= 280 karakter (termasuk link & tag `#ad`).
- **`X_CHALLENGE_REQUIRED` / `X_LOGIN_REQUIRED` (`502`)**: X menampilkan challenge/login ulang atau rate-limit login. **Berhenti dan beri tahu user**, tunggu cooldown login dari X.
- **Pre-submit vs Post-submit pada `x reply`**: Jika gagal sebelum submit (`X_REPLY_PRE_SUBMIT_FAILED`), reservasi di-rollback otomatis. Jika sudah submit namun `unverified`, reservasi dipertahankan agar tidak pernah double-reply.

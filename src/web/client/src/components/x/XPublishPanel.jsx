import { useState } from "react";
import { Calendar, ExternalLink, RefreshCw, Send } from "lucide-react";
import { api } from "../../services/api";
import { MAX_X_CHARS, charBadgeState, statusTone } from "./xDashboardHelpers";

export default function XPublishPanel({
  accounts,
  accountId,
  onSelectAccount,
  activeAccount,
  listings,
  posts,
  schedules,
  busy,
  unavailable,
  runAction,
  styles,
}) {
  const [selectedListingId, setSelectedListingId] = useState("");
  const [preview, setPreview] = useState(null);
  const [scheduledAt, setScheduledAt] = useState("");

  const listingId =
    selectedListingId && listings.some((item) => String(item.id) === selectedListingId)
      ? selectedListingId
      : String(listings[0]?.id || "");

  async function loadPreview(id = listingId) {
    if (!id) return;
    await runAction(
      () => api.getXPreview(id),
      (result) => {
        setPreview(result);
        return "Preview posting X diperbarui.";
      },
      { refresh: false },
    );
  }

  return (
    <div className={styles.grid}>
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <h3>Composer &amp; jadwal posting</h3>
          {activeAccount && (
            <span className={styles.statusPill} data-tone={activeAccount.linked ? "ok" : "warn"}>
              {activeAccount.linked
                ? `@${activeAccount.username || activeAccount.name}`
                : "Belum login"}
            </span>
          )}
        </div>

        <label className={styles.field}>
          Akun aktif
          <select value={accountId} onChange={(event) => onSelectAccount(event.target.value)}>
            {accounts.length === 0 && <option value="">Belum ada akun X</option>}
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name} {account.linked ? "(Terhubung)" : "(Belum login)"}
              </option>
            ))}
          </select>
        </label>

        <label className={styles.field}>
          Pilih listing
          <select
            value={listingId}
            onChange={(event) => {
              const nextId = event.target.value;
              setSelectedListingId(nextId);
              loadPreview(nextId);
            }}
          >
            {listings.length === 0 && <option value="">Belum ada listing</option>}
            {listings.map((listing) => (
              <option key={listing.id} value={listing.id}>
                #{listing.id} - {listing.title}
              </option>
            ))}
          </select>
        </label>

        <div className={styles.row}>
          <button
            type="button"
            disabled={busy || !listingId}
            onClick={() => loadPreview(listingId)}
          >
            <RefreshCw size={14} aria-hidden="true" /> Muat preview
          </button>
          <button
            type="button"
            className={styles.primary}
            disabled={
              busy ||
              unavailable ||
              !accountId ||
              !activeAccount?.linked ||
              !listingId ||
              !preview?.expectedHash ||
              (preview?.charCount || 0) > MAX_X_CHARS
            }
            onClick={() =>
              runAction(
                () =>
                  api.runX({
                    accountId,
                    listingIds: [Number(listingId)],
                  }),
                () => "Posting X dimulai.",
              )
            }
          >
            <Send size={14} aria-hidden="true" /> Post sekarang
          </button>
        </div>

        {preview ? (
          <div className={styles.previewBox}>
            <div className={styles.previewMeta}>
              <span>Preview teks ({preview.title})</span>
              <span className={styles.charBadge} data-state={charBadgeState(preview.charCount)}>
                {preview.charCount} / {preview.maxChars || MAX_X_CHARS}
              </span>
            </div>
            <pre className={styles.previewText}>{preview.text}</pre>
            <span className={styles.previewImagePath}>
              Gambar: {preview.imagePath || "(tanpa gambar)"}
            </span>
          </div>
        ) : (
          <p className={styles.empty}>
            Pilih listing lalu tekan Muat preview untuk memeriksa panjang teks 280 karakter.
          </p>
        )}

        <div className={styles.scheduleRow}>
          <input
            aria-label="Waktu jadwal posting X"
            type="datetime-local"
            value={scheduledAt}
            onChange={(event) => setScheduledAt(event.target.value)}
          />
          <button
            type="button"
            disabled={
              busy ||
              !accountId ||
              !activeAccount?.linked ||
              !listingId ||
              !scheduledAt ||
              !preview?.expectedHash
            }
            onClick={() =>
              runAction(
                () =>
                  api.createXSchedule({
                    accountId,
                    listingId: Number(listingId),
                    scheduledAt,
                    expectedHash: preview.expectedHash,
                  }),
                () => "Jadwal posting X disimpan.",
              )
            }
          >
            <Calendar size={14} aria-hidden="true" /> Jadwalkan posting
          </button>
        </div>
      </div>

      <div className={styles.stack}>
        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <h3>Daftar jadwal</h3>
            <span className={styles.charBadge}>{schedules.length}</span>
          </div>
          {schedules.length === 0 ? (
            <p className={styles.empty}>Belum ada jadwal posting X untuk akun ini.</p>
          ) : (
            <ul className={styles.list}>
              {schedules.map((schedule) => (
                <li key={schedule.id}>
                  <span className={styles.statusPill} data-tone={statusTone(schedule.status)}>
                    {schedule.status}
                  </span>
                  <strong>Listing #{schedule.listing_id}</strong>
                  <span>{schedule.scheduled_at}</span>
                  {schedule.status === "scheduled" && (
                    <button
                      type="button"
                      className={`${styles.dangerBtn} ${styles.pushRight}`}
                      disabled={busy}
                      onClick={() =>
                        runAction(
                          () => api.cancelXSchedule(schedule.id),
                          () => "Jadwal X dibatalkan.",
                        )
                      }
                    >
                      Batal
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <h3>Riwayat post</h3>
            <span className={styles.charBadge}>{posts.length}</span>
          </div>
          {posts.length === 0 ? (
            <p className={styles.empty}>Belum ada riwayat postingan X.</p>
          ) : (
            <ul className={styles.list}>
              {posts.slice(0, 15).map((post) => (
                <li key={post.id}>
                  <span className={styles.statusPill} data-tone={statusTone(post.status)}>
                    {post.status}
                  </span>
                  <strong>Listing #{post.listing_id}</strong>
                  {post.posted_at && <span>{post.posted_at}</span>}
                  {post.post_url && (
                    <a
                      href={post.post_url}
                      target="_blank"
                      rel="noreferrer"
                      className={styles.pushRight}
                    >
                      Buka di X <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

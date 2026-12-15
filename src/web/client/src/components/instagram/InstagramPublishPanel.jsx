import { useState } from "react";
import { Calendar, ExternalLink, ImageOff, RefreshCw, Send } from "lucide-react";
import { api } from "../../services/api";
import { channelStatusTone, formatChannelStatus } from "../../utils/channelStatus";
import ListingThumb from "../ListingThumb";

const MAX_IG_CAPTION = 2200;

function captionState(length) {
  if (length > MAX_IG_CAPTION) return "over";
  if (length >= 1900) return "warn";
  return "ok";
}

export default function InstagramPublishPanel({
  accounts,
  accountId,
  onSelectAccount,
  activeAccount,
  listings,
  posts,
  schedules,
  busy,
  unavailable,
  run,
  styles,
}) {
  const [selectedListingId, setSelectedListingId] = useState("");
  const [preview, setPreview] = useState(null);
  const [scheduledAt, setScheduledAt] = useState("");

  const listingId =
    selectedListingId && listings.some((item) => String(item.id) === selectedListingId)
      ? selectedListingId
      : String(listings[0]?.id || "");

  const selectedListing = listings.find((item) => String(item.id) === listingId) || null;
  const activePreview = preview && String(preview.listingId) === listingId ? preview : null;
  const captionLength = activePreview?.caption ? activePreview.caption.length : 0;
  const hasPhoto = Boolean(activePreview?.imagePath) && Boolean(selectedListing?.photos?.length);

  async function loadPreview(id = listingId) {
    if (!id) return;
    await run(
      () => api.getInstagramPreview(id),
      (result) => {
        setPreview(result);
        return "Preview diperbarui.";
      },
      { refreshAfter: false },
    );
  }

  return (
    <div className={styles.grid}>
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <h3>Posting</h3>
          {activeAccount && (
            <span className={styles.statusPill} data-tone={activeAccount.linked ? "ok" : "warn"}>
              {activeAccount.linked
                ? `@${activeAccount.username || activeAccount.name}`
                : "Belum login"}
            </span>
          )}
        </div>

        <label className={styles.field}>
          Akun
          <select value={accountId} onChange={(event) => onSelectAccount(event.target.value)}>
            {accounts.length === 0 && <option value="">Belum ada akun</option>}
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name} {account.linked ? "(Terhubung)" : "(Belum login)"}
              </option>
            ))}
          </select>
        </label>

        <label className={styles.field}>
          Listing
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
            <RefreshCw size={14} aria-hidden="true" /> Preview
          </button>
          <button
            type="button"
            className={styles.primary}
            disabled={
              busy || unavailable || !accountId || !listingId || !activePreview?.fingerprint
            }
            onClick={() =>
              run(
                () =>
                  api.runInstagram({
                    accountId,
                    listingIds: [Number(listingId)],
                  }),
                () => "Posting dimulai.",
              )
            }
          >
            <Send size={14} aria-hidden="true" /> Post
          </button>
        </div>

        {activePreview ? (
          <div className={styles.previewBox}>
            <div className={styles.previewMeta}>
              <span className={styles.previewTitle}>{activePreview.title}</span>
              <span className={styles.charBadge} data-state={captionState(captionLength)}>
                {captionLength} / {MAX_IG_CAPTION}
              </span>
            </div>
            <div className={styles.previewBody}>
              <div className={styles.previewThumb}>
                {hasPhoto ? (
                  <ListingThumb
                    photos={selectedListing.photos}
                    title={activePreview.title || selectedListing.title}
                    compact
                  />
                ) : (
                  <div className={styles.thumbFallback}>
                    <ImageOff size={18} aria-hidden="true" />
                    <span>Tanpa foto</span>
                  </div>
                )}
              </div>
              <pre className={styles.previewText}>{activePreview.caption}</pre>
            </div>
          </div>
        ) : (
          <p className={styles.empty}>Pilih listing lalu muat preview.</p>
        )}

        <div className={styles.scheduleRow}>
          <input
            aria-label="Waktu jadwal"
            type="datetime-local"
            value={scheduledAt}
            onChange={(event) => setScheduledAt(event.target.value)}
          />
          <button
            type="button"
            disabled={
              busy || !accountId || !listingId || !scheduledAt || !activePreview?.fingerprint
            }
            onClick={async () => {
              const ok = await run(
                () =>
                  api.createInstagramSchedule({
                    accountId,
                    listingId: Number(listingId),
                    scheduledAt,
                    previewHash: activePreview.fingerprint,
                  }),
                () => "Jadwal dibuat.",
              );
              if (ok) setScheduledAt("");
            }}
          >
            <Calendar size={14} aria-hidden="true" /> Jadwalkan
          </button>
        </div>
      </div>

      <div className={styles.stack}>
        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <h3>Jadwal</h3>
            <span className={styles.charBadge}>{schedules.length}</span>
          </div>
          {schedules.length === 0 ? (
            <p className={styles.empty}>Belum ada jadwal.</p>
          ) : (
            <ul className={styles.list}>
              {schedules.map((schedule) => (
                <li key={schedule.id}>
                  <span
                    className={styles.statusPill}
                    data-tone={channelStatusTone(schedule.status)}
                  >
                    {formatChannelStatus(schedule.status)}
                  </span>
                  <strong>#{schedule.listing_id}</strong>
                  <span>{schedule.scheduled_at}</span>
                  {schedule.status === "scheduled" && (
                    <button
                      type="button"
                      className={`${styles.dangerBtn} ${styles.pushRight}`}
                      disabled={busy}
                      onClick={() =>
                        run(
                          () => api.cancelInstagramSchedule(schedule.id),
                          () => "Jadwal dibatalkan.",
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
            <h3>Riwayat</h3>
            <span className={styles.charBadge}>{posts.length}</span>
          </div>
          {posts.length === 0 ? (
            <p className={styles.empty}>Belum ada post.</p>
          ) : (
            <ul className={styles.list}>
              {posts.slice(0, 15).map((post) => (
                <li key={post.id}>
                  <span className={styles.statusPill} data-tone={channelStatusTone(post.status)}>
                    {formatChannelStatus(post.status)}
                  </span>
                  <strong>#{post.listing_id}</strong>
                  {(post.posted_at || post.attempted_at) && (
                    <span>{post.posted_at || post.attempted_at}</span>
                  )}
                  {post.post_url && (
                    <a
                      href={post.post_url}
                      target="_blank"
                      rel="noreferrer"
                      className={styles.pushRight}
                    >
                      Buka <ExternalLink size={12} aria-hidden="true" />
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

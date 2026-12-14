import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  ExternalLink,
  LogIn,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api } from "../services/api";
import { XIcon } from "../components/ui/BrandIcons";
import styles from "./XDashboard.module.css";

const MAX_X_CHARS = 280;

function charBadgeState(count) {
  if (count > MAX_X_CHARS) return "over";
  if (count >= 240) return "warn";
  return "ok";
}

function statusTone(status) {
  const normalized = String(status || "").toLowerCase();
  if (["published", "submitted", "completed", "verified"].includes(normalized)) return "ok";
  if (["failed", "error", "cancelled"].includes(normalized)) return "err";
  if (["unverified", "uncertain", "pending", "scheduled"].includes(normalized)) return "warn";
  return "";
}

function isMessageVerified(message) {
  return Boolean(message?.direction_verified ?? message?.directionVerified);
}

export default function XDashboard({ automation }) {
  const [tab, setTab] = useState("publish");
  const [loading, setLoading] = useState(true);
  const [accounts, setAccounts] = useState([]);
  const [listings, setListings] = useState([]);
  const [accountId, setAccountId] = useState("");
  const [listingId, setListingId] = useState("");
  const [newName, setNewName] = useState("");
  const [preview, setPreview] = useState(null);
  const [scheduledAt, setScheduledAt] = useState("");
  const [posts, setPosts] = useState([]);
  const [schedules, setSchedules] = useState([]);

  // Search & reply tab state
  const [searchQuery, setSearchQuery] = useState("");
  const [searches, setSearches] = useState([]);
  const [activeSearchId, setActiveSearchId] = useState(null);
  const [searchResults, setSearchResults] = useState([]);
  const [replyDrafts, setReplyDrafts] = useState({});
  const [replies, setReplies] = useState([]);

  // DM tab state
  const [dmAllAccounts, setDmAllAccounts] = useState(false);
  const [dmThreads, setDmThreads] = useState([]);
  const [activeThread, setActiveThread] = useState(null);
  const [dmMessages, setDmMessages] = useState([]);
  const [dmHistoryLoading, setDmHistoryLoading] = useState(false);
  const [dmReplyText, setDmReplyText] = useState("");

  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const dmOpenSeqRef = useRef(0);
  const refreshSeqRef = useRef(0);

  const unavailable = !automation?.ready || Boolean(automation?.status?.isAnyRunning);
  const activeAccount = accounts.find((item) => item.id === accountId) || null;
  const dmScopeAccountId = dmAllAccounts ? "" : accountId;

  const refresh = useCallback(
    async (preferredAccountId = "") => {
      refreshSeqRef.current += 1;
      const seq = refreshSeqRef.current;
      try {
        const [accountRows, listingRows] = await Promise.all([
          api.getXAccounts(),
          api.getListings(),
        ]);
        if (refreshSeqRef.current !== seq) return;

        const safeAccounts = Array.isArray(accountRows) ? accountRows : [];
        const safeListings = Array.isArray(listingRows) ? listingRows : [];
        const nextAccountId =
          preferredAccountId ||
          (safeAccounts.some((item) => item.id === accountId) ? accountId : "") ||
          safeAccounts.find((item) => item.linked)?.id ||
          safeAccounts[0]?.id ||
          "";
        const effectiveDmFilter = dmAllAccounts ? "" : nextAccountId;

        const [postRows, scheduleRows, searchRows, replyRows, threadRows] = await Promise.all([
          api.getXPosts(nextAccountId || undefined),
          nextAccountId ? api.getXSchedules(nextAccountId) : Promise.resolve([]),
          api.getXSearches(nextAccountId || undefined),
          api.getXReplies(nextAccountId || undefined),
          api.getXDmThreads(effectiveDmFilter || undefined),
        ]);
        if (refreshSeqRef.current !== seq) return;

        setAccounts(safeAccounts);
        setListings(safeListings);
        setAccountId(nextAccountId);
        setListingId((current) => {
          if (current && safeListings.some((item) => String(item.id) === current)) return current;
          return String(safeListings[0]?.id || "");
        });
        setPosts(Array.isArray(postRows) ? postRows : []);
        setSchedules(Array.isArray(scheduleRows) ? scheduleRows : []);
        setSearches(Array.isArray(searchRows) ? searchRows : []);
        setReplies(Array.isArray(replyRows) ? replyRows : []);
        setDmThreads(Array.isArray(threadRows) ? threadRows : []);
      } catch (loadError) {
        if (refreshSeqRef.current === seq) {
          setError(loadError.message || "Gagal memuat data X.");
        }
      } finally {
        if (refreshSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [accountId, dmAllAccounts],
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      refresh();
    }, 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  async function runAction(action, buildNotice, options = {}) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await action();
      if (buildNotice) {
        const message = buildNotice(result);
        if (message) setNotice(message);
      }
      if (options.refresh !== false) {
        await refresh(options.nextAccountId || "");
      }
      return result;
    } catch (actionError) {
      setError(actionError.message || "Operasi X gagal.");
      return null;
    } finally {
      setBusy(false);
    }
  }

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

  async function loadSearchResults(id) {
    if (!id) return;
    setActiveSearchId(id);
    await runAction(
      () => api.getXSearchResults(id),
      (rows) => {
        setSearchResults(Array.isArray(rows) ? rows : []);
        return "";
      },
      { refresh: false },
    );
  }

  async function handleSearchBuyer() {
    const q = searchQuery.trim();
    if (q.length < 2 || !accountId) return;
    await runAction(
      () => api.searchXPosts({ accountId, query: q, limit: 20 }),
      (result) => {
        setActiveSearchId(result.searchId);
        setSearchResults(Array.isArray(result.results) ? result.results : []);
        return `Pencarian selesai: ${(result.results || []).length} tweet ditemukan.`;
      },
    );
  }

  async function handleGenerateDraft(tweet) {
    const postUrl = tweet.post_url || tweet.postUrl || tweet.url || "";
    const buyerMessage = tweet.text || tweet.content || "";
    const author = tweet.author || tweet.username || "";
    if (!buyerMessage) return;
    await runAction(
      () =>
        api.generateXReplyDraft({
          buyerMessage,
          author,
          query: searchQuery.trim(),
        }),
      (result) => {
        setReplyDrafts((prev) => ({ ...prev, [postUrl]: result.reply || "" }));
        return "Draf balasan AI siap ditinjau.";
      },
      { refresh: false },
    );
  }

  async function handleSendTweetReply(tweet) {
    const postUrl = tweet.post_url || tweet.postUrl || tweet.url || "";
    const text = String(replyDrafts[postUrl] || "").trim();
    if (!accountId || !postUrl || !text) return;
    await runAction(
      () => api.replyToXPost({ accountId, postUrl, text }),
      (result) => {
        setReplyDrafts((prev) => ({ ...prev, [postUrl]: "" }));
        return result.deliveryVerified
          ? "Balasan terkirim dan terverifikasi."
          : "Balasan dikirim; verifikasi tampilan belum pasti.";
      },
    );
  }

  async function openDmThread(thread) {
    dmOpenSeqRef.current += 1;
    const seq = dmOpenSeqRef.current;
    const isDifferent = activeThread?.key !== thread.key;
    setActiveThread(thread);
    if (isDifferent) {
      setDmMessages([]);
      setDmReplyText("");
    }
    setDmHistoryLoading(true);
    setError("");
    try {
      const rows = await api.getXDmMessages(thread.key);
      if (dmOpenSeqRef.current !== seq) return;
      setDmMessages(Array.isArray(rows) ? rows : []);
    } catch (loadError) {
      if (dmOpenSeqRef.current !== seq) return;
      setError(loadError.message || "Gagal memuat pesan DM X.");
    } finally {
      if (dmOpenSeqRef.current === seq) {
        setDmHistoryLoading(false);
      }
    }
  }

  async function handleSyncDm() {
    await runAction(
      () => api.syncXDm(dmScopeAccountId),
      (result) => {
        const partial =
          result.errors?.length > 0 ? ` (${result.errors.length} akun gagal disinkronkan)` : "";
        return `Sinkron DM selesai: ${result.threads} thread, ${result.messages} pesan.${partial}`;
      },
    );
    if (activeThread) {
      await openDmThread(activeThread);
    }
  }

  async function handleRunDmFollowup() {
    await runAction(
      () => api.runXDmFollowup(dmScopeAccountId),
      (result) =>
        `Follow-up AI selesai: ${result.handled} percakapan.${
          result.uncertain
            ? " Ada pengiriman yang belum terverifikasi; periksa sebelum mengulang."
            : ""
        }`,
    );
    if (activeThread) {
      await openDmThread(activeThread);
    }
  }

  async function handleSendDm() {
    if (!activeThread || !dmReplyText.trim()) return;
    const targetAccountId = activeThread.account_id || accountId;
    const sent = await runAction(
      () =>
        api.sendXDm({
          accountId: targetAccountId,
          threadUrl: activeThread.href,
          text: dmReplyText.trim(),
        }),
      (result) => result.message || "Pesan DM diproses.",
    );
    if (sent) {
      setDmReplyText("");
      await openDmThread(activeThread);
    }
  }

  return (
    <section aria-labelledby="x-dashboard-title" className={styles.page}>
      <header className={styles.heading}>
        <div>
          <div className={styles.titleRow}>
            <span className={styles.titleMark}>
              <XIcon size={16} />
            </span>
            <h2 id="x-dashboard-title">Ruang kerja X</h2>
          </div>
          <p>
            Kelola posting listing 280 karakter, pencarian buyer dengan balasan terukur, dan kotak
            masuk DM lewat browser lokal.
          </p>
        </div>

        <div className={styles.tabs} role="group" aria-label="Bagian X">
          <button type="button" aria-pressed={tab === "publish"} onClick={() => setTab("publish")}>
            <Calendar size={14} aria-hidden="true" />
            Posting &amp; jadwal
          </button>
          <button type="button" aria-pressed={tab === "search"} onClick={() => setTab("search")}>
            <Search size={14} aria-hidden="true" />
            Cari buyer &amp; balas
          </button>
          <button type="button" aria-pressed={tab === "dm"} onClick={() => setTab("dm")}>
            <MessageSquare size={14} aria-hidden="true" />
            DM
          </button>
        </div>
      </header>

      <div className={styles.accountBar}>
        <strong>Akun X</strong>
        {accounts.length === 0 && !loading && (
          <small className={styles.threadPreview}>Belum ada akun X terdaftar.</small>
        )}
        {accounts.map((account) => (
          <span
            key={account.id}
            className={styles.accountChip}
            data-linked={account.linked || undefined}
            data-selected={account.id === accountId || undefined}
          >
            <button
              type="button"
              onClick={() => {
                setAccountId(account.id);
                setActiveThread(null);
                setDmMessages([]);
              }}
            >
              {account.name}
            </button>
            <small>{account.linked ? `@${account.username || "terhubung"}` : "Belum login"}</small>
            <button
              type="button"
              disabled={busy || unavailable}
              onClick={() =>
                runAction(
                  () => api.loginXAccount(account.id),
                  () => "Browser login X dibuka. Selesaikan login manual lalu tunggu verifikasi.",
                )
              }
            >
              <LogIn size={12} aria-hidden="true" /> Login
            </button>
            <button
              type="button"
              className={styles.dangerBtn}
              disabled={busy || unavailable}
              onClick={() =>
                runAction(
                  () => api.deleteXAccount(account.id),
                  () => "Akun X dihapus.",
                )
              }
            >
              <Trash2 size={12} aria-hidden="true" /> Hapus
            </button>
          </span>
        ))}

        <div className={styles.addAccount}>
          <input
            aria-label="Nama akun X baru"
            placeholder="Nama akun X baru"
            value={newName}
            maxLength={100}
            onChange={(event) => setNewName(event.target.value)}
          />
          <button
            type="button"
            disabled={busy || !newName.trim()}
            onClick={async () => {
              const created = await runAction(
                () => api.createXAccount({ name: newName.trim() }),
                () => "Akun X ditambahkan. Login terlebih dahulu sebelum menjalankan otomasi.",
              );
              if (created) setNewName("");
            }}
          >
            <Plus size={14} aria-hidden="true" /> Tambah akun
          </button>
        </div>
      </div>

      {notice && (
        <p className={styles.notice} role="status">
          <CheckCircle2 size={15} aria-hidden="true" />
          <span>{notice}</span>
        </p>
      )}
      {error && (
        <p className={styles.errorLine} role="alert">
          <AlertCircle size={15} aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}

      {loading ? (
        <div className={styles.card} aria-busy="true" aria-label="Memuat ruang kerja X">
          <div className={styles.skeletonList}>
            <div className={styles.skeletonBar} />
            <div className={styles.skeletonBar} />
            <div className={styles.skeletonBar} />
          </div>
        </div>
      ) : null}

      {!loading && tab === "publish" && (
        <div className={styles.grid}>
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <h3>Composer &amp; jadwal posting</h3>
              {activeAccount && (
                <span
                  className={styles.statusPill}
                  data-tone={activeAccount.linked ? "ok" : "warn"}
                >
                  {activeAccount.linked
                    ? `@${activeAccount.username || activeAccount.name}`
                    : "Belum login"}
                </span>
              )}
            </div>

            <label className={styles.field}>
              Akun aktif
              <select value={accountId} onChange={(event) => setAccountId(event.target.value)}>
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
                  setListingId(nextId);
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
      )}

      {!loading && tab === "search" && (
        <div className={styles.stack}>
          <div className={styles.card}>
            <div className={styles.cardHeader}>
              <h3>Cari postingan buyer di X</h3>
              {activeAccount && (
                <span
                  className={styles.statusPill}
                  data-tone={activeAccount.linked ? "ok" : "warn"}
                >
                  {activeAccount.linked
                    ? `@${activeAccount.username || activeAccount.name}`
                    : "Login akun dulu"}
                </span>
              )}
            </div>

            <div className={styles.searchBar}>
              <input
                aria-label="Kata kunci pencarian buyer di X"
                placeholder="wtb kulkas balikpapan"
                value={searchQuery}
                maxLength={140}
                onChange={(event) => setSearchQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !busy && !unavailable) {
                    handleSearchBuyer();
                  }
                }}
              />
              <button
                type="button"
                className={styles.primary}
                disabled={
                  busy ||
                  unavailable ||
                  !accountId ||
                  !activeAccount?.linked ||
                  searchQuery.trim().length < 2
                }
                onClick={handleSearchBuyer}
              >
                <Search size={14} aria-hidden="true" /> Cari sekarang
              </button>
            </div>

            {searches.length > 0 && (
              <div className={styles.historyChips} aria-label="Riwayat pencarian terbaru">
                {searches.slice(0, 10).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={styles.historyChip}
                    aria-pressed={activeSearchId === item.id}
                    disabled={busy}
                    onClick={() => {
                      setSearchQuery(item.query || "");
                      loadSearchResults(item.id);
                    }}
                  >
                    {item.query} ({item.result_count ?? item.resultCount ?? 0})
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className={styles.grid}>
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <h3>Hasil tweet buyer</h3>
                <span className={styles.charBadge}>{searchResults.length}</span>
              </div>

              {searchResults.length === 0 ? (
                <p className={styles.empty}>
                  Belum ada hasil pencarian. Jalankan pencarian baru atau pilih riwayat di atas.
                </p>
              ) : (
                <div className={styles.tweetList}>
                  {searchResults.map((tweet, index) => {
                    const postUrl = tweet.post_url || tweet.postUrl || tweet.url || "";
                    const author = tweet.author || tweet.username || "pengguna";
                    const score = tweet.buyer_score ?? tweet.buyerScore ?? null;
                    const draftText = replyDrafts[postUrl] || "";
                    return (
                      <article
                        key={tweet.id || postUrl || `${author}-${index}`}
                        className={styles.tweetCard}
                      >
                        <div className={styles.tweetHeader}>
                          <span className={styles.tweetAuthor}>
                            @{String(author).replace(/^@/, "")}
                          </span>
                          <div className={styles.row}>
                            {score !== null && (
                              <span
                                className={styles.statusPill}
                                data-tone={Number(score) >= 60 ? "ok" : "warn"}
                              >
                                Skor buyer: {score}
                              </span>
                            )}
                            {postUrl && (
                              <a href={postUrl} target="_blank" rel="noreferrer">
                                Buka di X <ExternalLink size={12} aria-hidden="true" />
                              </a>
                            )}
                          </div>
                        </div>

                        <p className={styles.tweetText}>{tweet.text || tweet.content || ""}</p>

                        <div className={styles.replyComposer}>
                          <textarea
                            aria-label={`Balasan untuk @${author}`}
                            rows={2}
                            maxLength={MAX_X_CHARS}
                            placeholder="Tulis balasan singkat atau buat draf AI..."
                            value={draftText}
                            onChange={(event) =>
                              setReplyDrafts((prev) => ({
                                ...prev,
                                [postUrl]: event.target.value,
                              }))
                            }
                          />
                          <div className={styles.replyActions}>
                            <span
                              className={styles.charBadge}
                              data-state={charBadgeState(draftText.length)}
                            >
                              {draftText.length} / {MAX_X_CHARS}
                            </span>
                            <div className={styles.row}>
                              <button
                                type="button"
                                disabled={busy || !(tweet.text || tweet.content)}
                                onClick={() => handleGenerateDraft(tweet)}
                              >
                                <Sparkles size={14} aria-hidden="true" /> Draft AI
                              </button>
                              <button
                                type="button"
                                className={styles.primary}
                                disabled={
                                  busy ||
                                  unavailable ||
                                  !accountId ||
                                  !activeAccount?.linked ||
                                  !postUrl ||
                                  !draftText.trim() ||
                                  draftText.trim().length > MAX_X_CHARS
                                }
                                onClick={() => handleSendTweetReply(tweet)}
                              >
                                <Send size={14} aria-hidden="true" /> Kirim balasan
                              </button>
                            </div>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>

            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <h3>Riwayat balasan</h3>
                <span className={styles.charBadge}>{replies.length}</span>
              </div>
              {replies.length === 0 ? (
                <p className={styles.empty}>Belum ada balasan X yang tercatat.</p>
              ) : (
                <ul className={styles.list}>
                  {replies.slice(0, 20).map((item) => (
                    <li key={item.id || `${item.post_url}-${item.reply_hash}`}>
                      <span className={styles.statusPill} data-tone={statusTone(item.status)}>
                        {item.status}
                      </span>
                      <span>{item.reply_text || item.text || "(tanpa teks)"}</span>
                      {(item.reply_url || item.post_url) && (
                        <a
                          href={item.reply_url || item.post_url}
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
      )}

      {!loading && tab === "dm" && (
        <div className={styles.stack}>
          <div className={styles.card}>
            <div className={styles.dmToolbar}>
              <label className={styles.scopeToggle}>
                <input
                  type="checkbox"
                  checked={dmAllAccounts}
                  onChange={(event) => {
                    setDmAllAccounts(event.target.checked);
                    setActiveThread(null);
                    setDmMessages([]);
                  }}
                />
                Tampilkan semua akun X
              </label>

              <div className={styles.row}>
                <button
                  type="button"
                  disabled={busy || unavailable || (!dmAllAccounts && !activeAccount?.linked)}
                  onClick={handleSyncDm}
                >
                  <RefreshCw size={14} aria-hidden="true" /> Sinkron inbox
                </button>
                <button
                  type="button"
                  disabled={busy || unavailable || (!dmAllAccounts && !activeAccount?.linked)}
                  onClick={handleRunDmFollowup}
                >
                  <Sparkles size={14} aria-hidden="true" /> Follow-up AI
                </button>
              </div>
            </div>
          </div>

          <div className={styles.dmGrid}>
            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <h3>Daftar thread DM</h3>
                <span className={styles.charBadge}>{dmThreads.length}</span>
              </div>

              {dmThreads.length === 0 ? (
                <p className={styles.empty}>
                  Belum ada thread DM tersimpan. Tekan Sinkron inbox untuk membaca pesan terbaru.
                </p>
              ) : (
                <div className={styles.threadList} aria-label="Daftar thread DM X">
                  {dmThreads.map((thread) => (
                    <button
                      key={thread.key}
                      type="button"
                      className={styles.threadItem}
                      aria-pressed={activeThread?.key === thread.key}
                      disabled={busy}
                      onClick={() => openDmThread(thread)}
                    >
                      <span className={styles.threadTop}>
                        <strong>@{String(thread.username || "unknown").replace(/^@/, "")}</strong>
                        <span
                          className={styles.statusPill}
                          data-tone={thread.source === "requests" ? "warn" : "ok"}
                        >
                          {thread.source === "requests" ? "Requests" : "Inbox"}
                        </span>
                      </span>
                      <span className={styles.threadPreview}>
                        {thread.last_message || "Tanpa preview pesan"}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className={styles.card}>
              <div className={styles.cardHeader}>
                <h3>
                  {activeThread
                    ? `Percakapan @${String(activeThread.username || "unknown").replace(/^@/, "")}`
                    : "Panel percakapan"}
                </h3>
                {activeThread?.href && (
                  <a href={activeThread.href} target="_blank" rel="noreferrer">
                    Buka di X <ExternalLink size={12} aria-hidden="true" />
                  </a>
                )}
              </div>

              {!activeThread ? (
                <p className={styles.empty}>
                  Pilih thread DM di sebelah kiri untuk membaca dan membalas.
                </p>
              ) : dmHistoryLoading ? (
                <div className={styles.skeletonList} aria-busy="true">
                  <div className={styles.skeletonBar} />
                  <div className={styles.skeletonBar} />
                </div>
              ) : (
                <>
                  <div className={styles.messages}>
                    {dmMessages.length === 0 && (
                      <p className={styles.empty}>Belum ada pesan tersimpan pada thread ini.</p>
                    )}
                    {dmMessages.map((msg) => {
                      const verified = isMessageVerified(msg);
                      return (
                        <div
                          key={msg.id}
                          className={styles.bubble}
                          data-side={msg.sender === "bot" ? "out" : "in"}
                        >
                          <span>{msg.text}</span>
                          <span className={styles.bubbleMeta}>
                            <span>{msg.sender === "bot" ? "Kita" : "Pembeli"}</span>
                            <span
                              className={styles.statusPill}
                              data-tone={verified ? "ok" : "warn"}
                            >
                              {verified ? "Terverifikasi" : "Belum terverifikasi"}
                            </span>
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  <label className={styles.field}>
                    Balas manual
                    <textarea
                      aria-label="Balasan DM X"
                      rows={3}
                      maxLength={1000}
                      placeholder="Tulis balasan ke pembeli terakhir yang terverifikasi..."
                      value={dmReplyText}
                      onChange={(event) => setDmReplyText(event.target.value)}
                    />
                  </label>

                  <div className={styles.replyActions}>
                    <span className={styles.charBadge}>{dmReplyText.length} / 1000</span>
                    <button
                      type="button"
                      className={styles.primary}
                      disabled={busy || unavailable || !dmReplyText.trim()}
                      onClick={handleSendDm}
                    >
                      <Send size={14} aria-hidden="true" /> Kirim balasan DM
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

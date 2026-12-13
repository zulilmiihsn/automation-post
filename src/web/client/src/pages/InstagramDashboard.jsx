import { useCallback, useEffect, useState } from "react";
import { api } from "../services/api";
import { InstagramIcon } from "../components/ui/BrandIcons";
import styles from "./InstagramDashboard.module.css";

const emptyAnalytics = { totals: { likes: 0, comments: 0 }, posts: [], dm: [], metrics: [] };

export default function InstagramDashboard({ automation }) {
  const [tab, setTab] = useState("publish");
  const [accounts, setAccounts] = useState([]);
  const [listings, setListings] = useState([]);
  const [accountId, setAccountId] = useState("");
  const [listingId, setListingId] = useState("");
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState("personal");
  const [preview, setPreview] = useState(null);
  const [scheduledAt, setScheduledAt] = useState("");
  const [posts, setPosts] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [threads, setThreads] = useState([]);
  const [threadKey, setThreadKey] = useState("");
  const [messages, setMessages] = useState([]);
  const [dmText, setDmText] = useState("");
  const [analytics, setAnalytics] = useState(emptyAnalytics);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const unavailable = !automation.ready || automation.status.isAnyRunning;

  const refresh = useCallback(async () => {
    try {
      const [accountRows, listingRows, postRows, threadRows, analyticsRows] = await Promise.all([
        api.getInstagramAccounts(),
        api.getListings(),
        api.getInstagramPosts(),
        api.getInstagramThreads(),
        api.getInstagramAnalytics(),
      ]);
      const selectedAccount = accountId || accountRows.find((item) => item.linked)?.id || "";
      const scheduleRows = selectedAccount ? await api.getInstagramSchedules(selectedAccount) : [];
      setAccounts(accountRows);
      setListings(listingRows);
      setPosts(postRows);
      setThreads(threadRows);
      setAnalytics(analyticsRows || emptyAnalytics);
      setSchedules(scheduleRows);
      setAccountId(selectedAccount);
      setListingId((current) => current || String(listingRows[0]?.id || ""));
    } catch (loadError) {
      setError(loadError.message);
    }
  }, [accountId]);

  useEffect(() => {
    const timer = setTimeout(refresh, 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  async function run(action, message) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await action();
      if (message) setNotice(message(result));
      await refresh();
    } catch (actionError) {
      setError(actionError.message);
    } finally {
      setBusy(false);
    }
  }

  async function loadPreview(id = listingId) {
    if (!id) return;
    await run(
      () => api.getInstagramPreview(id),
      (result) => {
        setPreview(result);
        return "Preview diperbarui.";
      },
    );
  }

  async function openThread(key) {
    setThreadKey(key);
    await run(
      () => api.getInstagramMessages(key),
      (result) => {
        setMessages(result);
        return "";
      },
    );
  }

  return (
    <section aria-labelledby="instagram-title" className={styles.page}>
      <header className={styles.heading}>
        <div>
          <h2 id="instagram-title">
            <InstagramIcon size={20} style={{ verticalAlign: "-4px", marginRight: 8 }} />
            Ruang kerja Instagram
          </h2>
          <p>
            Posting, jadwal, DM, dan insight lewat browser lokal. Akun personal dan business memakai
            jalur yang sama.
          </p>
        </div>
        <div className={styles.tabs} role="group" aria-label="Bagian Instagram">
          <button type="button" aria-pressed={tab === "publish"} onClick={() => setTab("publish")}>
            Posting & jadwal
          </button>
          <button type="button" aria-pressed={tab === "dm"} onClick={() => setTab("dm")}>
            DM
          </button>
          <button
            type="button"
            aria-pressed={tab === "analytics"}
            onClick={() => setTab("analytics")}
          >
            Insight
          </button>
        </div>
      </header>

      <div className={styles.accountBar}>
        <strong>Akun Instagram</strong>
        {accounts.map((account) => (
          <span
            key={account.id}
            className={styles.accountChip}
            data-linked={account.linked || undefined}
          >
            {account.name}
            <small>
              {account.linked ? `@${account.username || "terhubung"}` : account.account_type}
            </small>
            <button
              type="button"
              disabled={busy || unavailable}
              onClick={() =>
                run(
                  () => api.loginInstagramAccount(account.id),
                  () => "Browser login dibuka. Selesaikan login manual.",
                )
              }
            >
              Login
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                run(
                  () => api.deleteInstagramAccount(account.id),
                  () => "Akun dihapus.",
                )
              }
            >
              Hapus
            </button>
          </span>
        ))}
        <div className={styles.addAccount}>
          <input
            aria-label="Nama akun Instagram"
            placeholder="Nama akun baru"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
          />
          <select
            aria-label="Tipe akun"
            value={newType}
            onChange={(event) => setNewType(event.target.value)}
          >
            <option value="personal">Personal</option>
            <option value="business">Business</option>
          </select>
          <button
            type="button"
            disabled={busy || !newName.trim()}
            onClick={() =>
              run(
                () => api.createInstagramAccount({ name: newName.trim(), accountType: newType }),
                () => "Akun ditambah. Login dulu sebelum posting.",
              ).then(() => setNewName(""))
            }
          >
            Tambah akun
          </button>
        </div>
      </div>

      {notice && <p className={styles.notice}>{notice}</p>}
      {error && (
        <p role="alert" className={styles.errorLine}>
          {error}
        </p>
      )}

      {tab === "publish" && (
        <div className={styles.grid}>
          <div className={styles.card}>
            <h3>Posting listing</h3>
            <label>
              Akun
              <select value={accountId} onChange={(event) => setAccountId(event.target.value)}>
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Listing
              <select
                value={listingId}
                onChange={(event) => {
                  setListingId(event.target.value);
                  loadPreview(event.target.value);
                }}
              >
                {listings.map((listing) => (
                  <option key={listing.id} value={listing.id}>
                    {listing.title}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" disabled={busy || !listingId} onClick={() => loadPreview()}>
              Muat preview
            </button>
            {preview && (
              <pre className={styles.preview}>
                {preview.caption}
                {"\n\nGambar: "}
                {preview.imagePath || "(tidak ada)"}
              </pre>
            )}
            <button
              type="button"
              className={styles.primary}
              disabled={busy || unavailable || !accountId || !listingId || !preview?.fingerprint}
              onClick={() =>
                run(
                  () =>
                    api.runInstagram({
                      accountId,
                      listingIds: [Number(listingId)],
                    }),
                  () => "Posting Instagram dimulai.",
                )
              }
            >
              Posting sekarang
            </button>
            <div className={styles.scheduleRow}>
              <input
                aria-label="Waktu jadwal"
                type="datetime-local"
                value={scheduledAt}
                onChange={(event) => setScheduledAt(event.target.value)}
              />
              <button
                type="button"
                disabled={busy || !scheduledAt || !preview?.fingerprint}
                onClick={() =>
                  run(
                    () =>
                      api.createInstagramSchedule({
                        accountId,
                        listingId: Number(listingId),
                        scheduledAt,
                        previewHash: preview.fingerprint,
                      }),
                    () => "Jadwal dibuat.",
                  )
                }
              >
                Jadwalkan
              </button>
            </div>
          </div>
          <div className={styles.card}>
            <h3>Riwayat & jadwal</h3>
            <ul className={styles.list}>
              {posts.slice(0, 15).map((post) => (
                <li key={post.id}>
                  <span>{post.status}</span> listing {post.listing_id}
                  {post.post_url && (
                    <a href={post.post_url} target="_blank" rel="noreferrer">
                      buka
                    </a>
                  )}
                </li>
              ))}
              {!posts.length && <li>Belum ada postingan.</li>}
            </ul>
            <ul className={styles.list}>
              {schedules.map((schedule) => (
                <li key={schedule.id}>
                  <span>{schedule.status}</span> {schedule.scheduled_at} · listing{" "}
                  {schedule.listing_id}
                  {schedule.status === "scheduled" && (
                    <button
                      type="button"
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
              {!schedules.length && <li>Belum ada jadwal.</li>}
            </ul>
          </div>
        </div>
      )}

      {tab === "dm" && (
        <div className={styles.grid}>
          <div className={styles.card}>
            <h3>Thread</h3>
            <button
              type="button"
              disabled={busy || unavailable}
              onClick={() =>
                run(
                  () => api.syncInstagramThreads(),
                  (result) => `Sinkron: ${result.threads} thread, ${result.messages} pesan.`,
                )
              }
            >
              Sinkron DM
            </button>
            <button
              type="button"
              disabled={busy || unavailable}
              onClick={() =>
                run(
                  () => api.runInstagramFollowup(),
                  (result) => `Follow-up ditangani: ${result.handled}.`,
                )
              }
            >
              Jalankan follow-up
            </button>
            <ul className={styles.list}>
              {threads.map((thread) => (
                <li key={thread.key}>
                  <button type="button" onClick={() => openThread(thread.key)}>
                    {thread.buyer}
                  </button>
                  <small>{thread.last_message}</small>
                </li>
              ))}
              {!threads.length && <li>Belum ada thread tersimpan.</li>}
            </ul>
          </div>
          <div className={styles.card}>
            <h3>Percakapan</h3>
            <div className={styles.messages}>
              {messages.map((message) => (
                <p key={message.id} data-side={message.sender === "bot" ? "out" : "in"}>
                  <strong>{message.sender}</strong>: {message.text}
                </p>
              ))}
              {!messages.length && <p>Pilih thread untuk membaca pesan.</p>}
            </div>
            <textarea
              aria-label="Pesan DM"
              value={dmText}
              onChange={(event) => setDmText(event.target.value)}
              rows={3}
            />
            <button
              type="button"
              className={styles.primary}
              disabled={busy || unavailable || !threadKey || !dmText.trim()}
              onClick={() =>
                run(
                  () =>
                    api.sendInstagramMessage({
                      accountId,
                      threadUrl: threads.find((item) => item.key === threadKey)?.href,
                      text: dmText.trim(),
                    }),
                  () => "Submit diamati; pengiriman belum terverifikasi.",
                ).then(() => setDmText(""))
              }
            >
              Kirim balasan
            </button>
          </div>
        </div>
      )}

      {tab === "analytics" && (
        <div className={styles.card}>
          <h3>Insight</h3>
          <div className={styles.stats}>
            <div>
              <strong>{analytics.totals.likes}</strong>
              <span>Like</span>
            </div>
            <div>
              <strong>{analytics.totals.comments}</strong>
              <span>Komentar</span>
            </div>
            <div>
              <strong>{posts.length}</strong>
              <span>Postingan</span>
            </div>
            <div>
              <strong>{threads.length}</strong>
              <span>Thread DM</span>
            </div>
          </div>
          <ul className={styles.list}>
            {posts
              .filter((post) => post.post_url)
              .slice(0, 10)
              .map((post) => (
                <li key={post.id}>
                  <a href={post.post_url} target="_blank" rel="noreferrer">
                    listing {post.listing_id}
                  </a>
                  <button
                    type="button"
                    disabled={busy || unavailable}
                    onClick={() =>
                      run(
                        () =>
                          api.captureInstagramMetrics({
                            accountId: post.account_id,
                            postId: post.id,
                          }),
                        (result) =>
                          `Insight tersimpan: ${result.metrics.likes} like, ${result.metrics.comments} komentar.`,
                      )
                    }
                  >
                    Ambil insight
                  </button>
                </li>
              ))}
            {!posts.some((post) => post.post_url) && <li>Belum ada postingan dengan permalink.</li>}
          </ul>
          <p className={styles.muted}>
            Insight dibaca dari tampilan browser. Untuk akun business, angka publik mungkin berbeda
            dari Meta Insights.
          </p>
        </div>
      )}
    </section>
  );
}

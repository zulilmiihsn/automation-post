import { useState } from "react";
import { ExternalLink, Search, Send, Sparkles } from "lucide-react";
import { api } from "../../services/api";
import { MAX_X_CHARS, charBadgeState, statusTone } from "./xDashboardHelpers";

export default function XSearchPanel({
  accountId,
  activeAccount,
  searches,
  replies,
  busy,
  unavailable,
  runAction,
  styles,
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [activeSearchId, setActiveSearchId] = useState(null);
  const [searchResults, setSearchResults] = useState([]);
  const [replyDrafts, setReplyDrafts] = useState({});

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
        return "Draft balasan AI siap, silakan cek dulu sebelum kirim.";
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
          ? "Balasan terkirim dan sudah masuk di X."
          : "Balasan dikirim, tapi belum bisa dipastikan tampil. Cek dulu sebelum balas lagi.";
      },
    );
  }

  return (
    <div className={styles.stack}>
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <h3>Cari target / calon pembeli di X</h3>
          {activeAccount && (
            <span className={styles.statusPill} data-tone={activeAccount.linked ? "ok" : "warn"}>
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
            <Search size={14} aria-hidden="true" /> Cari di X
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
            <h3>Hasil Pencarian</h3>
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
                            Skor cocok: {score}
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
                            <Sparkles size={14} aria-hidden="true" /> Bikin Draft AI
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
  );
}

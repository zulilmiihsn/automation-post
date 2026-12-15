import { useState } from "react";
import { ExternalLink, RefreshCw, Send, Sparkles } from "lucide-react";
import { api } from "../../services/api";

const MAX_DM_CHARS = 1000;

export default function InstagramDmPanel({ accountId, threads, busy, unavailable, run, styles }) {
  const [threadKey, setThreadKey] = useState("");
  const [messages, setMessages] = useState([]);
  const [dmText, setDmText] = useState("");

  const activeThread = threads.find((item) => item.key === threadKey) || null;

  async function openThread(key) {
    setThreadKey(key);
    await run(
      () => api.getInstagramMessages(key),
      (result) => {
        setMessages(Array.isArray(result) ? result : []);
        return "";
      },
      { refreshAfter: false },
    );
  }

  async function handleSync() {
    const ok = await run(
      () => api.syncInstagramThreads(),
      (result) => `Chat diperbarui: ${result.threads} percakapan, ${result.messages} pesan.`,
    );
    if (ok && activeThread) {
      await openThread(activeThread.key);
    }
  }

  async function handleFollowup() {
    const ok = await run(
      () => api.runInstagramFollowup(),
      (result) => `Follow-up selesai: ${result.handled} percakapan.`,
    );
    if (ok && activeThread) {
      await openThread(activeThread.key);
    }
  }

  async function handleSend() {
    if (!activeThread || !dmText.trim()) return;
    const targetAccountId = activeThread.account_id || accountId;
    const ok = await run(
      () =>
        api.sendInstagramMessage({
          accountId: targetAccountId,
          threadUrl: activeThread.href,
          text: dmText.trim(),
        }),
      (result) =>
        result?.message || "Pesan sudah dikirim, cek lagi di Instagram untuk pastikan masuk.",
    );
    if (ok === true) {
      setDmText("");
      await openThread(activeThread.key);
    }
  }

  return (
    <div className={styles.dmGrid}>
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <h3>Daftar Chat</h3>
          <span className={styles.charBadge}>{threads.length}</span>
        </div>

        <div className={styles.row}>
          <button type="button" disabled={busy || unavailable} onClick={handleSync}>
            <RefreshCw size={14} aria-hidden="true" /> Ambil Chat Terbaru
          </button>
          <button type="button" disabled={busy || unavailable} onClick={handleFollowup}>
            <Sparkles size={14} aria-hidden="true" /> Follow-up AI
          </button>
        </div>

        {threads.length === 0 ? (
          <p className={styles.empty}>Belum ada chat masuk. Klik Ambil Chat Terbaru.</p>
        ) : (
          <div className={styles.threadList} aria-label="Daftar thread DM Instagram">
            {threads.map((thread) => (
              <button
                key={thread.key}
                type="button"
                className={styles.threadItem}
                aria-pressed={threadKey === thread.key}
                disabled={busy}
                onClick={() => openThread(thread.key)}
              >
                <span className={styles.threadTop}>
                  <strong>{thread.buyer}</strong>
                </span>
                <span className={styles.threadPreview}>{thread.last_message || "Tanpa pesan"}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <h3>{activeThread ? activeThread.buyer : "Percakapan"}</h3>
          {activeThread?.href && (
            <a href={activeThread.href} target="_blank" rel="noreferrer">
              Buka <ExternalLink size={12} aria-hidden="true" />
            </a>
          )}
        </div>

        <div className={styles.messages}>
          {messages.map((message) => {
            const verified = Boolean(message.direction_verified);
            return (
              <div
                key={message.id}
                className={styles.bubble}
                data-side={message.sender === "bot" ? "out" : "in"}
              >
                <span>{message.text}</span>
                <span className={styles.bubbleMeta}>
                  <span>{message.sender === "bot" ? "Kita" : "Pembeli"}</span>
                  <span className={styles.statusPill} data-tone={verified ? "ok" : "warn"}>
                    {verified ? "Terkonfirmasi" : "Belum pasti"}
                  </span>
                </span>
              </div>
            );
          })}
          {!messages.length && (
            <p className={styles.empty}>
              {activeThread ? "Belum ada pesan." : "Pilih chat di sebelah kiri buat baca & balas."}
            </p>
          )}
        </div>

        <textarea
          aria-label="Pesan DM"
          placeholder="Tulis balasan..."
          value={dmText}
          maxLength={MAX_DM_CHARS}
          onChange={(event) => setDmText(event.target.value)}
          rows={3}
        />

        <div className={styles.replyActions}>
          <span className={styles.charBadge}>
            {dmText.length} / {MAX_DM_CHARS}
          </span>
          <button
            type="button"
            className={styles.primary}
            disabled={busy || unavailable || !activeThread || !dmText.trim()}
            onClick={handleSend}
          >
            <Send size={14} aria-hidden="true" /> Kirim
          </button>
        </div>
      </div>
    </div>
  );
}

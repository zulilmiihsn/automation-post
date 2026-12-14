import { useEffect, useRef, useState } from "react";
import { ExternalLink, RefreshCw, Send, Sparkles } from "lucide-react";
import { api } from "../../services/api";
import { isMessageVerified } from "./xDashboardHelpers";

export default function XDmPanel({
  accountId,
  activeAccount,
  dmAllAccounts,
  onToggleAllAccounts,
  dmThreads,
  busy,
  unavailable,
  runAction,
  onError,
  styles,
}) {
  const [activeThread, setActiveThread] = useState(null);
  const [dmMessages, setDmMessages] = useState([]);
  const [dmHistoryLoading, setDmHistoryLoading] = useState(false);
  const [dmReplyText, setDmReplyText] = useState("");
  const dmOpenSeqRef = useRef(0);

  const dmScopeAccountId = dmAllAccounts ? "" : accountId;

  useEffect(() => {
    return () => {
      dmOpenSeqRef.current += 1;
    };
  }, []);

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
    onError("");
    try {
      const rows = await api.getXDmMessages(thread.key);
      if (dmOpenSeqRef.current !== seq) return;
      setDmMessages(Array.isArray(rows) ? rows : []);
    } catch (loadError) {
      if (dmOpenSeqRef.current !== seq) return;
      onError(loadError.message || "Gagal memuat pesan DM X.");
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
    <div className={styles.stack}>
      <div className={styles.card}>
        <div className={styles.dmToolbar}>
          <label className={styles.scopeToggle}>
            <input
              type="checkbox"
              checked={dmAllAccounts}
              onChange={(event) => {
                dmOpenSeqRef.current += 1;
                setActiveThread(null);
                setDmMessages([]);
                setDmReplyText("");
                setDmHistoryLoading(false);
                onToggleAllAccounts(event.target.checked);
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
                        <span className={styles.statusPill} data-tone={verified ? "ok" : "warn"}>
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
  );
}

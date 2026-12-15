import { Inbox, Send, Sparkles } from "lucide-react";
import styles from "../../pages/ChatDashboard.module.css";

export default function ChatConversation({
  activeThread,
  activeKey,
  messages,
  drafts,
  msgBoxRef,
  reading,
  syncing,
  sending,
  generatingReply,
  agentBusy,
  agentPlanning,
  maxThreads,
  replyEngines,
  replyEngine,
  onChangeReplyEngine,
  replyText,
  onReplyTextChange,
  onLoadHistory,
  onReadAll,
  onGenerateReply,
  onSend,
}) {
  return (
    <section className={`${styles.panel} ${styles.conversation}`} aria-label="Percakapan">
      {!activeThread ? (
        <div className={styles.emptyConversation}>
          <span className={styles.emptyIcon} aria-hidden="true">
            <Inbox size={20} />
          </span>
          <h2 className={styles.emptyTitle}>Pilih percakapan</h2>
          <p className={styles.emptyText}>
            Klik salah satu chat di sebelah kiri untuk baca isi pesan dan balas manual.
          </p>
        </div>
      ) : (
        <>
          <header className={styles.conversationHeader}>
            <div>
              <h2 className={styles.conversationTitle}>{activeThread.buyer}</h2>
              <div className={styles.conversationTopic}>{activeThread.topic}</div>
            </div>
          </header>

          <div ref={msgBoxRef} className={styles.conversationBody}>
            {messages.length === 0 ? (
              <div className={styles.emptyMessages}>
                <span className={styles.emptyIcon} aria-hidden="true">
                  <Inbox size={20} />
                </span>
                <h3 className={styles.emptyTitle}>Belum ada riwayat tersimpan</h3>
                <p className={styles.emptyText}>
                  Balasan bot akan tercatat di sini. Muat riwayat dari Facebook untuk mulai
                  membalas.
                </p>
                <div className={styles.emptyActions}>
                  <button
                    type="button"
                    className={`btn ${styles.compactButton}`}
                    onClick={() => onLoadHistory(activeKey)}
                    disabled={reading || syncing || agentBusy}
                  >
                    {reading ? "Membuka chat..." : "Muat riwayat dari FB"}
                  </button>
                  <button
                    type="button"
                    className={`btn ${styles.compactButton}`}
                    onClick={onReadAll}
                    disabled={reading || syncing || agentBusy}
                  >
                    {reading ? "Memuat semua..." : `Ambil semua isi chat (maks ${maxThreads})`}
                  </button>
                </div>
              </div>
            ) : null}

            {messages.map((m) =>
              m.sender === "system" ? (
                <div key={m.id} className={styles.systemMessage}>
                  {m.text}
                </div>
              ) : (
                <div
                  key={m.id}
                  className={`${styles.messageRow} ${m.sender === "buyer" ? styles.messageBuyer : styles.messageOutgoing}`}
                >
                  <div className={styles.messageMeta}>
                    {m.sender === "buyer" ? "Pembeli" : m.sender === "bot" ? "Bot" : "Kamu"}
                  </div>
                  <div
                    className={`${styles.messageBubble} ${m.sender === "buyer" ? styles.bubbleBuyer : m.sender === "bot" ? styles.bubbleBot : styles.bubbleManual}`}
                  >
                    {m.text}
                  </div>
                  {m.sent_at ? <div className={styles.messageTime}>{m.sent_at}</div> : null}
                </div>
              ),
            )}

            {drafts.map((d) => (
              <div key={"d" + d.id} className={styles.draftBubble}>
                <div className={styles.draftBubbleLabel}>Draf bot · pending</div>
                {d.draft}
              </div>
            ))}
          </div>

          <div className={styles.composer}>
            <div className={styles.composerTools}>
              <span className={styles.composerLabel}>Balas dengan</span>
              <select
                className={styles.select}
                value={replyEngine}
                onChange={(e) => onChangeReplyEngine(e.target.value)}
                disabled={agentPlanning || agentBusy}
                aria-label="Engine balasan"
              >
                {replyEngines.map((engine) => (
                  <option key={engine.id} value={engine.id}>
                    {engine.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={`btn ${styles.compactButton}`}
                onClick={onGenerateReply}
                disabled={generatingReply || !activeKey || agentBusy}
                title="Buat draft tanpa mengirim"
              >
                <Sparkles size={13} aria-hidden="true" />{" "}
                {generatingReply ? "Menyusun..." : "Buatkan Draft AI"}
              </button>
              <span className={styles.composerHint}>Draft tidak langsung terkirim.</span>
            </div>
            <div className={styles.composerInputRow}>
              <input
                type="text"
                className={styles.composerInput}
                value={replyText}
                onChange={(e) => onReplyTextChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") onSend();
                }}
                placeholder="Draft atau balasan manual..."
                aria-label="Draft atau balasan manual"
              />
              <button
                type="button"
                className={`btn btn-success ${styles.sendButton}`}
                onClick={onSend}
                disabled={sending || !replyText.trim() || agentBusy}
              >
                <Send size={14} aria-hidden="true" /> Kirim
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

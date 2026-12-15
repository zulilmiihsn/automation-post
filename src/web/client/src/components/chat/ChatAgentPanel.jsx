import { Bot, Play, Send, Sparkles } from "lucide-react";
import styles from "../../pages/ChatDashboard.module.css";

export default function ChatAgentPanel({
  replyEngines,
  replyEngine,
  onChangeReplyEngine,
  maxThreads,
  actionLabels,
  instruction,
  onInstructionChange,
  plan,
  planning,
  running,
  sending,
  progress,
  unanswered,
  drafts,
  selectedKeys,
  selectedDraftsCount,
  allDraftsSelected,
  stepAccountNames,
  onPlan,
  onRun,
  onClearPlan,
  onToggleDraft,
  onToggleAllDrafts,
  onSendDrafts,
}) {
  const busy = planning || running || sending;

  return (
    <section className={`${styles.panel} ${styles.agentPanel}`} aria-labelledby="chat-agent-title">
      <div className={styles.agentHeader}>
        <div className={styles.agentHeading}>
          <div className={styles.agentTitle} id="chat-agent-title">
            <Bot size={16} aria-hidden="true" /> Asisten Chat AI
          </div>
          <p className={styles.agentDescription}>
            Tulis perintah bebas. AI hanya membaca dan membuatkan draft balasan; dikirim kalau kamu
            setuju.
          </p>
        </div>
        <div className={styles.agentControls}>
          <label className={styles.engineLabel} htmlFor="chat-agent-engine">
            AI
          </label>
          <select
            id="chat-agent-engine"
            className={styles.select}
            value={replyEngine}
            onChange={(e) => onChangeReplyEngine(e.target.value)}
            disabled={busy}
            title="Engine untuk planner dan draft"
          >
            {replyEngines.map((engine) => (
              <option key={engine.id} value={engine.id}>
                {engine.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className={styles.agentInputRow}>
        <input
          type="text"
          className={styles.textInput}
          value={instruction}
          onChange={(e) => onInstructionChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onPlan();
          }}
          maxLength={1000}
          placeholder={`Contoh: baca ${maxThreads} chat terakhir tiap akun, lalu buat draft yang belum dibalas`}
          disabled={busy}
          aria-label="Instruksi chat agent"
        />
        <button
          type="button"
          className={`btn ${styles.primaryAction}`}
          onClick={onPlan}
          disabled={busy || !instruction.trim()}
        >
          <Sparkles size={13} aria-hidden="true" /> {planning ? "Menyusun..." : "Buat Rencana"}
        </button>
      </div>

      {plan ? (
        <div className={styles.planSection}>
          <div className={styles.planHeader}>
            <div className={styles.planSummary}>
              <span className={styles.planLabel}>Rencana</span>
              {plan.summary || "(tanpa ringkasan)"}
            </div>
            <div className={styles.planActions}>
              <button
                type="button"
                className={`btn btn-success ${styles.compactButton}`}
                onClick={onRun}
                disabled={running || sending || plan.steps.length === 0}
              >
                <Play size={13} fill="currentColor" aria-hidden="true" />{" "}
                {running ? "Lagi jalan..." : "Jalankan"}
              </button>
              <button
                type="button"
                className={`btn ${styles.compactButton}`}
                onClick={onClearPlan}
                disabled={running || sending}
              >
                Batal
              </button>
            </div>
          </div>

          {plan.steps.length === 0 ? (
            <div className={styles.progressNote}>
              Tidak ada langkah yang didukung dari instruksi itu.
            </div>
          ) : (
            <div className={styles.planSteps}>
              {plan.steps.map((step, index) => (
                <div key={`${step.action}-${index}`} className={styles.planStep}>
                  <span className={styles.stepNumber}>{index + 1}</span>
                  <span>
                    <strong>{actionLabels[step.action] || step.action}</strong> ·{" "}
                    {stepAccountNames(step)} · maks {step.limitPerAccount} thread/akun
                  </span>
                </div>
              ))}
            </div>
          )}

          {progress ? <div className={styles.progressNote}>{progress}</div> : null}
        </div>
      ) : null}

      {unanswered.length > 0 ? (
        <div className={styles.unansweredNote}>
          <span className={styles.unansweredLabel}>Belum dibalas ({unanswered.length})</span>
          <span>
            {unanswered
              .slice(0, 8)
              .map((item) => `${item.buyer} (${item.accountName})`)
              .join(" · ")}
            {unanswered.length > 8 ? " · ..." : ""}
          </span>
        </div>
      ) : null}

      {drafts.length > 0 ? (
        <div className={styles.draftsSection}>
          <div className={styles.draftsHeader}>
            <div className={styles.draftsTitle}>
              Draft siap <span className={styles.draftCount}>({drafts.length})</span>{" "}
              <span className={styles.draftWarning}>belum terkirim</span>
            </div>
            <button
              type="button"
              className={`btn ${styles.compactButton}`}
              onClick={onToggleAllDrafts}
              disabled={sending}
            >
              {allDraftsSelected ? "Kosongkan pilihan" : "Pilih semua"}
            </button>
          </div>

          <div className={styles.draftList}>
            {drafts.map((item) => {
              const selected = selectedKeys.has(item.key);
              return (
                <label
                  key={item.key}
                  className={`${styles.draftCard} ${selected ? styles.draftCardSelected : ""}`}
                >
                  <input
                    type="checkbox"
                    className={styles.draftCheckbox}
                    checked={selected}
                    onChange={() => onToggleDraft(item.key)}
                    disabled={sending}
                  />
                  <div className={styles.draftContent}>
                    <div className={styles.draftMeta}>
                      {item.buyer}{" "}
                      <span>
                        · {item.topic} · {item.accountName}
                      </span>
                    </div>
                    <div className={styles.draftText}>{item.draft}</div>
                  </div>
                </label>
              );
            })}
          </div>

          <div className={styles.draftFooter}>
            <span className={styles.draftFooterText}>
              {selectedDraftsCount} dipilih. Kirim hanya setelah kamu setujui.
            </span>
            <button
              type="button"
              className={`btn btn-success ${styles.compactButton}`}
              onClick={onSendDrafts}
              disabled={sending || selectedDraftsCount === 0}
            >
              <Send size={13} aria-hidden="true" />{" "}
              {sending ? "Mengirim..." : "Kirim yang disetujui"}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

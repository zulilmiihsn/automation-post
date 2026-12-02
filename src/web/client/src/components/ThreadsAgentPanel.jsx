import { useEffect, useId, useRef, useState } from "react";
import { api } from "../services/api";
import styles from "../pages/ThreadsDashboard.module.css";

const labels = {
  home: "Baca beranda",
  topic: "Baca topik",
  search: "Cari Threads",
  profile: "Buka profil",
  conversation: "Baca percakapan",
  image: "Baca teks gambar",
  like: "Like",
  reply: "Balas",
  repost: "Repost",
  finish: "Selesai",
};
const activeStatus = (value) => value === "queued" || value === "running";
function safeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      /^(?:www\.)?threads\.(?:com|net)$/i.test(url.hostname) &&
      /^\/@[^/]+\/post\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)
      ? url.href
      : "";
  } catch {
    return "";
  }
}
function dateLabel(value) {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime())
    ? `${date.toLocaleString("id-ID", { timeZone: "Asia/Makassar", dateStyle: "medium", timeStyle: "short" })} WITA`
    : "Tanggal tidak terbaca";
}

export default function ThreadsAgentPanel({ automation, busy = false, onManageAccounts }) {
  const id = useId();
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState("");
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [accountsError, setAccountsError] = useState("");
  const [accountsRevision, setAccountsRevision] = useState(0);
  const [goal, setGoal] = useState("");
  const [engine, setEngine] = useState("codex");
  const [consent, setConsent] = useState(false);
  const [allowInteractions, setAllowInteractions] = useState(false);
  const [job, setJob] = useState(null);
  const [latestLoading, setLatestLoading] = useState(true);
  const [latestError, setLatestError] = useState("");
  const [latestRevision, setLatestRevision] = useState(0);
  const [jobRevision, setJobRevision] = useState(0);
  const [pollError, setPollError] = useState("");
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState("");
  const refreshQueue = automation?.refresh;
  const resultsRef = useRef(null);
  const wasActiveRun = useRef(false);
  const running = activeStatus(job?.status);
  const jobId = job?.id;
  const fieldsLocked = running || starting || accountsLoading || latestLoading;
  const queueUnavailable =
    busy || (automation ? !automation.ready || automation.status.isAnyRunning : false);
  const selectedAccount = accounts.find((account) => account.id === accountId);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setAccountsLoading(true);
      setAccountsError("");
      try {
        const rows = await api.getThreadsAccounts();
        if (!active) return;
        const eligible = rows.filter(
          (account) => (account.linked || account.legacy) && account.is_active,
        );
        setAccounts(eligible);
        setAccountId((current) =>
          eligible.some((account) => account.id === current) ? current : eligible[0]?.id || "",
        );
        if (!eligible.length) setLatestLoading(false);
      } catch (failure) {
        if (active) {
          setAccountsError(failure.message);
          setLatestLoading(false);
        }
      } finally {
        if (active) setAccountsLoading(false);
      }
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [accountsRevision]);

  useEffect(() => {
    if (!accountId) return undefined;
    let active = true;
    const timer = setTimeout(async () => {
      setLatestLoading(true);
      setLatestError("");
      try {
        const result = await api.getLatestThreadsSearch(accountId, "agent");
        if (!active) return;
        wasActiveRun.current = activeStatus(result?.status);
        setJob(result);
        setGoal(result?.target || "");
        setConsent(activeStatus(result?.status));
        setAllowInteractions(activeStatus(result?.status) && result.allow_interactions === 1);
        if (activeStatus(result?.status)) setEngine(result.engine || "api");
      } catch (failure) {
        if (active) setLatestError(failure.message);
      } finally {
        if (active) setLatestLoading(false);
      }
    }, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [accountId, latestRevision]);

  useEffect(() => {
    if (!jobId) return undefined;
    let active = true;
    let timer;
    async function poll() {
      try {
        const next = await api.getThreadsSearch(jobId);
        if (!active) return;
        setJob(next);
        setPollError("");
        if (activeStatus(next.status)) timer = setTimeout(poll, 2500);
        else if (wasActiveRun.current) {
          wasActiveRun.current = false;
          setConsent(false);
          setAllowInteractions(false);
          refreshQueue?.();
        }
      } catch (failure) {
        if (active) {
          setPollError(
            `Hasil belum dapat diperiksa: ${failure.message}. Jangan mulai ulang sebelum status jelas.`,
          );
          timer = setTimeout(poll, 5000);
        }
      }
    }
    timer = setTimeout(poll, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // Queue state refresh is stable; only the run identity/revision starts a poll loop.
  }, [jobId, jobRevision, refreshQueue]);

  function selectAccount(value) {
    if (value === accountId) return;
    wasActiveRun.current = false;
    setAccountId(value);
    setJob(null);
    setGoal("");
    setConsent(false);
    setAllowInteractions(false);
    setLatestLoading(Boolean(value));
    setLatestError("");
    setPollError("");
    setError("");
  }
  async function start(event) {
    event.preventDefault();
    if (
      !accountId ||
      !goal.trim() ||
      !consent ||
      fieldsLocked ||
      queueUnavailable ||
      latestError ||
      accountsError ||
      pollError
    )
      return;
    setStarting(true);
    setError("");
    try {
      const result = await api.startThreadsSearch({
        accountId,
        source: "agent",
        targetType: "goal",
        target: goal.trim(),
        engine,
        aiConsent: true,
        allowInteractions,
      });
      wasActiveRun.current = true;
      setJob({
        id: result.id,
        status: "queued",
        account_id: accountId,
        engine,
        target: goal.trim(),
        allow_interactions: Number(allowInteractions),
        results: [],
        steps: [],
        findings: [],
      });
      automation?.refresh();
    } catch (failure) {
      setError(failure.message);
      automation?.refresh();
    } finally {
      setStarting(false);
    }
  }
  async function stop() {
    if (!jobId || stopping || job.stop_requested) return;
    setStopping(true);
    setError("");
    try {
      await api.stopThreadsAgent(jobId);
      setJob((current) => (current?.id === jobId ? { ...current, stop_requested: 1 } : current));
      setJobRevision((value) => value + 1);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setStopping(false);
    }
  }
  function applyExample() {
    setGoal(
      "Cari percakapan tentang motor bekas di Berau. Baca konteks dan rangkum temuan yang relevan. Jangan like, reply, atau repost.",
    );
    setConsent(false);
    setAllowInteractions(false);
  }
  function focusResults() {
    resultsRef.current?.focus();
    resultsRef.current?.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }

  const rows = job?.results || [];
  const steps = job?.steps || [];
  const reviewCount = steps.filter((step) => step.interaction_status === "unverified").length;
  const verifiedCount = steps.filter((step) => step.interaction_status === "verified").length;
  const statusLabel = !job
    ? "Belum ada tugas"
    : job.stop_requested && running
      ? "Menunggu langkah selesai"
      : running
        ? job.status === "queued"
          ? "Menunggu proses otomasi"
          : "Agent sedang bekerja"
        : reviewCount
          ? "Perlu diperiksa"
          : job.status === "failed"
            ? "Tugas terhenti"
            : job.stop_requested
              ? "Dihentikan pengguna"
              : "Tugas selesai";
  const lastStep = steps[steps.length - 1];
  const findings = (job?.findings || [])
    .map((finding) => ({ finding, row: rows.find((row) => row.post_url === finding.post_url) }))
    .filter((item) => item.row);
  function resultCard(row, finding) {
    return (
      <article className={styles.resultItem} key={row.post_url}>
        <div className={styles.resultMeta}>
          <strong>@{row.author}</strong>
          <span>
            {row.kind === "reply" ? "Balasan" : row.kind === "quote" ? "Kutipan" : "Posting"} ·{" "}
            {dateLabel(row.published_at)}
          </span>
        </div>
        <p className={styles.postText}>{row.body || "Teks posting tidak terbaca."}</p>
        {finding && <p className={styles.assessment}>Penilaian AI: {finding.reason}</p>}
        {row.ocr_status && (
          <p className={styles.muted}>
            OCR ({row.ocr_status}): {row.ocr_text || "Tidak ada teks yang terbaca."}
          </p>
        )}
        {row.buyer_signals?.matches?.length > 0 && (
          <p className={styles.muted}>
            Listing dengan model sama (aturan kata):{" "}
            {row.buyer_signals.matches.map((item) => `${item.title} (#${item.id})`).join(", ")}
          </p>
        )}
        {safeUrl(row.post_url) && (
          <a href={safeUrl(row.post_url)} target="_blank" rel="noreferrer">
            Buka posting di Threads
          </a>
        )}
        {safeUrl(row.origin_url) && row.origin_url !== row.post_url && (
          <a href={safeUrl(row.origin_url)} target="_blank" rel="noreferrer">
            Buka percakapan asal
          </a>
        )}
      </article>
    );
  }
  return (
    <section className={styles.agent} aria-label="Agent Threads">
      <div className={styles.workspaceGrid}>
        <form className={styles.taskForm} onSubmit={start} aria-labelledby={`${id}-form-title`}>
          <header className={styles.sectionHeading}>
            <span className={styles.stepNumber}>01</span>
            <div>
              <h3 id={`${id}-form-title`}>Siapkan tugas</h3>
              <p className={styles.muted}>
                Pilih akun, jelaskan tujuan, lalu tentukan izin untuk run ini.
              </p>
            </div>
          </header>
          {accountsError && (
            <div role="alert" className={styles.error}>
              {accountsError}{" "}
              <button
                type="button"
                className={styles.textButton}
                onClick={() => setAccountsRevision((value) => value + 1)}
              >
                Muat ulang akun
              </button>
            </div>
          )}
          {!accountsLoading && !accountsError && !accounts.length && (
            <div role="status" className={styles.empty}>
              <strong>Hubungkan akun Threads terlebih dahulu.</strong>
              <p>
                Login dilakukan secara manual. Akun Facebook tidak dipakai untuk menjalankan tugas
                Threads.
              </p>
              {onManageAccounts && (
                <button type="button" className="btn btn-outline" onClick={onManageAccounts}>
                  Kelola akun Threads
                </button>
              )}
            </div>
          )}
          <div className={styles.fieldsRow}>
            <div className={styles.field}>
              <label htmlFor={`${id}-account`}>Akun Threads</label>
              <select
                id={`${id}-account`}
                value={accountId}
                onChange={(event) => selectAccount(event.target.value)}
                disabled={running || starting || accountsLoading}
              >
                <option value="">{accountsLoading ? "Memuat akun…" : "Pilih akun"}</option>
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name}
                    {account.username ? ` · @${account.username}` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.field}>
              <label htmlFor={`${id}-engine`}>Mesin AI</label>
              <select
                id={`${id}-engine`}
                value={engine}
                onChange={(event) => {
                  setEngine(event.target.value);
                  setConsent(false);
                }}
                disabled={fieldsLocked}
              >
                <option value="codex">Codex (akun OpenAI)</option>
                <option value="api">API terkonfigurasi (Groq/NVIDIA)</option>
              </select>
            </div>
          </div>
          <div className={styles.field}>
            <div className={styles.labelRow}>
              <label htmlFor={`${id}-goal`}>Tujuan</label>
              <span>{goal.length}/500</span>
            </div>
            <textarea
              id={`${id}-goal`}
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              maxLength={500}
              rows={5}
              disabled={fieldsLocked}
              placeholder="Contoh: baca percakapan tentang motor bekas di Berau, lalu rangkum temuan yang relevan."
              aria-describedby={`${id}-goal-help`}
            />
            <div className={styles.labelRow}>
              <p id={`${id}-goal-help`} className={styles.muted}>
                Sebutkan topik atau URL, batas tindakan, dan hasil yang kamu inginkan.
              </p>
              <button
                type="button"
                className={styles.textButton}
                disabled={fieldsLocked}
                onClick={applyExample}
              >
                Gunakan contoh baca-saja
              </button>
            </div>
          </div>
          {latestError && (
            <div role="alert" className={styles.error}>
              Status tugas terakhir belum dapat dimuat: {latestError}{" "}
              <button
                type="button"
                className={styles.textButton}
                onClick={() => setLatestRevision((value) => value + 1)}
              >
                Periksa lagi
              </button>
            </div>
          )}
          <fieldset className={styles.permissions} disabled={fieldsLocked}>
            <legend>Izin untuk tugas ini</legend>
            <label className={styles.checkOption}>
              <input
                type="checkbox"
                checked={consent}
                onChange={(event) => setConsent(event.target.checked)}
              />
              <span>
                <strong>Saya setuju konteks dikirim ke penyedia AI</strong>
                <span>
                  Tujuan, teks posting, nama akun, dan OCR akan dikirim ke{" "}
                  {engine === "codex"
                    ? "OpenAI melalui Codex"
                    : "penyedia API terkonfigurasi (Groq/NVIDIA)"}
                  . Pemakaian mengikuti ketentuan dan batas akun penyedia.
                </span>
              </span>
            </label>
            <label className={styles.checkOption}>
              <input
                type="checkbox"
                checked={allowInteractions}
                onChange={(event) => setAllowInteractions(event.target.checked)}
              />
              <span>
                <strong>Izinkan maksimal 3 aksi like, reply, atau repost</strong>
                <span>
                  Opsional. Jika dimatikan, agent hanya membaca. Jika diaktifkan, tindakan sesuai
                  tujuan dapat terlihat publik; hasil yang belum pasti menghentikan agent tanpa
                  kirim ulang.
                </span>
              </span>
            </label>
          </fieldset>
          <details className={styles.guardDetails}>
            <summary>Batas dan pengaman</summary>
            <p>
              Maksimal 8 langkah penelusuran, 4 percakapan, dan 100 posting tersimpan, lalu
              ringkasan. Teks analisis dibatasi 550 karakter per posting dan OCR 400 karakter.
              Konten tersembunyi, video, dan gambar tanpa OCR tidak terbaca. React berarti like,
              bukan emoji Facebook. Penilaian AI/OCR bisa salah. Menutup halaman tidak menghentikan
              proses otomasi.
            </p>
          </details>
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
          <div className={styles.formFooter}>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={
                !accountId ||
                !goal.trim() ||
                !consent ||
                fieldsLocked ||
                queueUnavailable ||
                Boolean(latestError) ||
                Boolean(accountsError) ||
                Boolean(pollError)
              }
            >
              {starting
                ? "Memulai…"
                : running
                  ? "Agent berjalan…"
                  : allowInteractions
                    ? "Mulai agent dengan interaksi"
                    : "Mulai riset baca-saja"}
            </button>
            <span className={styles.muted}>
              {latestLoading && accountId
                ? "Memeriksa tugas terakhir…"
                : !consent
                  ? "Persetujuan AI diperlukan sebelum mulai."
                  : queueUnavailable && !running
                    ? "Tunggu antrean tersedia sebelum mulai."
                    : allowInteractions
                      ? "Aksi publik diizinkan untuk run ini."
                      : "Mode baca-saja. Tidak ada aksi publik."}
            </span>
          </div>
        </form>
        <aside
          className={styles.runRail}
          data-running={running || undefined}
          aria-label="Status tugas Threads"
        >
          <div className={styles.sectionHeading}>
            <span className={styles.stepNumber}>02</span>
            <div>
              <h3>Status tugas</h3>
              <p className={styles.muted}>Berdasarkan run yang tersimpan.</p>
            </div>
          </div>
          <div className={styles.runState} data-active={running || undefined}>
            <span className={styles.stateDot} />
            <strong>{statusLabel}</strong>
          </div>
          {running ? (
            <div className={styles.railActions}>
              <button
                type="button"
                className="btn btn-outline"
                onClick={stop}
                disabled={stopping || Boolean(job.stop_requested)}
              >
                {job.stop_requested
                  ? "Berhenti setelah langkah ini…"
                  : "Hentikan setelah langkah ini"}
              </button>
              <p className={styles.muted}>
                Proses otomasi menyelesaikan langkah saat ini sebelum berhenti. Tidak membatalkan
                aksi yang sudah terkirim.
              </p>
            </div>
          ) : (
            job && (
              <button
                type="button"
                className={styles.textButton}
                onClick={() => setJobRevision((value) => value + 1)}
              >
                Perbarui hasil terakhir
              </button>
            )
          )}
          <dl className={styles.runFacts}>
            <div>
              <dt>Akun dipilih</dt>
              <dd>
                {selectedAccount?.username
                  ? `@${selectedAccount.username}`
                  : selectedAccount?.name || "Belum dipilih"}
              </dd>
            </div>
            <div>
              <dt>Identitas run</dt>
              <dd>
                {job?.account_username
                  ? `@${job.account_username}`
                  : "Diverifikasi saat proses dimulai"}
              </dd>
            </div>
            <div>
              <dt>Run terakhir</dt>
              <dd>
                {jobId ? `#${jobId} · ${job.engine === "codex" ? "Codex" : "API"}` : "Belum ada"}
              </dd>
            </div>
            <div>
              <dt>Langkah terakhir</dt>
              <dd>
                {lastStep
                  ? labels[lastStep.action] || lastStep.action
                  : running
                    ? "Menunggu proses otomasi"
                    : "—"}
              </dd>
            </div>
          </dl>
          {job && (
            <div className={styles.runCounts}>
              <div>
                <strong>{rows.length}</strong>
                <span>Posting terbaca</span>
              </div>
              <div>
                <strong>{verifiedCount}</strong>
                <span>Aksi terverifikasi</span>
              </div>
            </div>
          )}
          {reviewCount > 0 && (
            <p className={styles.notice}>
              {reviewCount} interaksi belum pasti. Periksa melalui Riwayat Threads; jangan kirim
              ulang.
            </p>
          )}
          {pollError && (
            <p role="alert" className={styles.error}>
              {pollError}
            </p>
          )}
          {job && (
            <button type="button" className={styles.textButton} onClick={focusResults}>
              Lihat hasil dan langkah ↓
            </button>
          )}
        </aside>
      </div>
      <section
        ref={resultsRef}
        tabIndex={-1}
        className={styles.results}
        aria-labelledby={`${id}-results-title`}
      >
        <header className={styles.sectionHeading}>
          <span className={styles.stepNumber}>03</span>
          <div>
            <h3 id={`${id}-results-title`}>Hasil & bukti</h3>
            <p className={styles.muted}>
              Ringkasan model dibedakan dari bukti interaksi yang benar-benar terverifikasi.
            </p>
          </div>
        </header>
        {!job ? (
          <div className={styles.empty}>
            <strong>Belum ada hasil untuk akun ini.</strong>
            <p>
              Mulai dari tugas baca-saja untuk memahami hasil yang dapat diamati. Hasil dan alasan
              tiap langkah akan muncul di sini.
            </p>
          </div>
        ) : (
          <>
            {job.status === "failed" && (
              <p role="alert" className={styles.error}>
                Tugas terhenti: {job.error || "Pemeriksaan gagal."} Hasil yang sudah tersimpan tetap
                tersedia.
              </p>
            )}
            {job.message && (
              <div className={styles.summaryBlock}>
                <h4>Catatan penutupan run</h4>
                <p>{job.message}</p>
              </div>
            )}
            {running && (
              <p role="status" className={styles.notice}>
                {job.stop_requested
                  ? "Permintaan berhenti sudah diterima. Menunggu langkah saat ini selesai."
                  : "Agent sedang bekerja. Hasil diperbarui otomatis; menutup halaman tidak menghentikan proses."}
              </p>
            )}
            {job.buyer_warning && <p className={styles.notice}>{job.buyer_warning}</p>}
            <details className={styles.timeline} open>
              <summary>Langkah dan alasan ({steps.length})</summary>
              <ol>
                {steps.map((step) => (
                  <li key={step.step_no}>
                    <div className={styles.timelineHeading}>
                      <strong>{labels[step.action] || step.action}</strong>
                      <span>
                        {step.interaction_status === "unverified"
                          ? "Perlu diperiksa"
                          : step.status === "running"
                            ? "Berjalan"
                            : step.status === "failed"
                              ? "Terhenti"
                              : "Selesai"}
                      </span>
                    </div>
                    {step.target && <p className={styles.target}>{step.target}</p>}
                    <p>{step.reason}</p>
                    {step.message && <p className={styles.muted}>{step.message}</p>}
                    {step.action === "reply" &&
                      step.interaction_status === "verified" &&
                      safeUrl(step.reply_url) && (
                        <a href={safeUrl(step.reply_url)} target="_blank" rel="noreferrer">
                          Buka balasan terverifikasi
                        </a>
                      )}
                    {step.interaction_status === "unverified" && (
                      <p className={styles.notice}>
                        Publikasi belum pasti. Periksa tanpa kirim ulang melalui riwayat.
                      </p>
                    )}
                  </li>
                ))}
              </ol>
              {steps.length === 0 && (
                <p className={styles.muted}>Belum ada langkah yang tercatat.</p>
              )}
            </details>
            <div className={styles.findingsHeading}>
              <h4>
                Temuan AI <span>({findings.length})</span>
              </h4>
              <p className={styles.muted}>
                Penilaian sementara, bukan bukti pasti. Buka sumber dan periksa konteks sebelum
                bertindak.
              </p>
            </div>
            {findings.length ? (
              findings.map(({ row, finding }) => resultCard(row, finding))
            ) : (
              <p className={styles.empty}>
                {running
                  ? "Belum ada temuan yang dipilih AI."
                  : "Tidak ada temuan yang dipilih AI dari konten yang sempat diproses."}
              </p>
            )}
            <details className={styles.timeline}>
              <summary>Semua posting tersimpan ({rows.length})</summary>
              {rows.map((row) => resultCard(row, null))}
            </details>
          </>
        )}
      </section>
    </section>
  );
}

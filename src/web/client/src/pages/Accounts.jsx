import { useState, useCallback, useEffect } from "react";
import {
  User,
  ExternalLink,
  LogOut,
  Plus,
  X,
  Star,
  Trash,
  Loader2,
  AlertCircle,
  RefreshCw,
} from "lucide-react";
import { api } from "../services/api";
import { FacebookIcon, ThreadsIcon } from "../components/ui/BrandIcons";
import { useAutoSave } from "../hooks/useAutoSave";
import { useToast } from "../components/ToastContext";
import { useConfirm } from "../components/ConfirmContext";
import ChannelAccountsSection from "../components/accounts/ChannelAccountsSection";
import styles from "./Accounts.module.css";

// Sub-component: one account card with auto-save toggle
function AccountCard({ acc, isAndalan, onSetAndalan, onLink, onLogout, onDelete, linking }) {
  const [isActive, setIsActive] = useState(acc.isActive);

  const saveFn = useCallback(
    (val) =>
      fetch(`/api/accounts/${acc.id}/toggle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: val }),
      }),
    [acc.id],
  );
  const { triggerSave } = useAutoSave(saveFn, 0); // instant for toggles

  const handleToggle = (e) => {
    const val = e.target.checked;
    setIsActive(val);
    triggerSave(val);
  };

  return (
    <div
      className="item-card"
      style={{ padding: "14px 16px", borderColor: isAndalan ? "rgba(245,158,11,0.5)" : undefined }}
    >
      <div
        style={{
          fontSize: "0.65rem",
          fontWeight: 700,
          letterSpacing: "0.06em",
          marginBottom: 6,
          minHeight: 14,
          color: isAndalan ? "#F59E0B" : "transparent",
          userSelect: "none",
          display: "inline-flex",
          alignItems: "center",
          gap: "4px",
        }}
        aria-hidden={!isAndalan}
      >
        <Star size={11} fill="currentColor" aria-hidden="true" />
        <span>ANDALAN</span>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "12px" }}>
        <div className="account-avatar">
          {acc.fbPic ? <img src={acc.fbPic} alt="" /> : <User size={24} />}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <h3
            style={{
              margin: 0,
              fontSize: "1.05rem",
              fontWeight: 700,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {acc.fbName || acc.name}
          </h3>
          <div
            style={{
              fontSize: "0.78rem",
              marginTop: "4px",
              color: acc.linked ? "var(--success)" : "var(--text-muted)",
              fontWeight: 600,
            }}
          >
            {acc.linked ? "● Terhubung" : "○ Belum login"}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
          <button
            onClick={() => onSetAndalan(acc.id)}
            title={isAndalan ? "Akun andalan — klik untuk lepas" : "Jadikan akun andalan"}
            aria-label={
              isAndalan
                ? `Lepas andalan ${acc.fbName || acc.name}`
                : `Jadikan andalan ${acc.fbName || acc.name}`
            }
            aria-pressed={!!isAndalan}
            style={{
              background: isAndalan ? "rgba(245,158,11,0.12)" : "none",
              border: isAndalan ? "1px solid rgba(245,158,11,0.5)" : "1px solid transparent",
              borderRadius: 8,
              cursor: "pointer",
              padding: 0,
              flexShrink: 0,
              width: 32,
              height: 32,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              color: isAndalan ? "#F59E0B" : "var(--text-muted)",
            }}
          >
            <Star
              size={16}
              fill={isAndalan ? "currentColor" : "none"}
              style={{ display: "block" }}
            />
          </button>
          <label
            style={{ display: "inline-flex", alignItems: "center", cursor: "pointer", height: 32 }}
            title="OFF = bot lewati akun ini"
          >
            <input
              type="checkbox"
              className="switch"
              checked={isActive}
              onChange={handleToggle}
              aria-label={`Ikut jualan ${acc.fbName || acc.name}`}
            />
          </label>
        </div>
      </div>

      {!acc.linked ? (
        <button
          className="btn btn-primary"
          style={{
            width: "100%",
            minHeight: "40px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "8px",
          }}
          onClick={() => onLink(acc.id)}
          disabled={!!linking}
        >
          <ExternalLink size={16} />
          <span>{linking ? "Membuka browser…" : "Hubungkan Facebook"}</span>
        </button>
      ) : (
        <>
          <button
            className="btn btn-outline"
            style={{
              width: "100%",
              minHeight: "40px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
              marginBottom: "6px",
            }}
            onClick={() => onLink(acc.id)}
            disabled={!!linking}
          >
            <ExternalLink size={16} />
            <span>{linking ? "Membuka browser…" : "Cek Login"}</span>
          </button>
          <div
            style={{ display: "flex", justifyContent: "center", gap: "20px", fontSize: "0.8rem" }}
          >
            <button
              onClick={() => onLogout(acc.id)}
              style={{
                background: "none",
                border: "none",
                color: "var(--text-muted)",
                cursor: "pointer",
                padding: "6px",
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
              }}
            >
              <LogOut size={14} /> Keluar
            </button>
            <button
              onClick={() => onDelete(acc.id)}
              aria-label={`Hapus akun ${acc.fbName || acc.name}`}
              style={{
                background: "none",
                border: "none",
                color: "var(--danger)",
                cursor: "pointer",
                padding: "6px",
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
              }}
            >
              <Trash size={14} /> Hapus
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function formatThreadsLogin(value) {
  if (!value) return "";
  const normalized = String(value).includes("T") ? String(value) : String(value).replace(" ", "T");
  const date = new Date(normalized);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ThreadsAccountRow({ acc, isLoggingIn, anyLoginRunning, onLogin, onDelete }) {
  const hasError = Boolean(acc.last_error);
  const statusLabel = isLoggingIn
    ? "Menunggu login"
    : hasError
      ? "Login gagal"
      : acc.linked
        ? "Terhubung"
        : "Belum login";
  const statusClass = isLoggingIn
    ? styles.statusPending
    : hasError
      ? styles.statusError
      : acc.linked
        ? styles.statusLinked
        : "";
  const lastLogin = formatThreadsLogin(acc.last_login_at);

  return (
    <article className={`${styles.accountRow} ${isLoggingIn ? styles.accountRowActive : ""}`}>
      <div className={styles.identity}>
        <span className={styles.avatar} aria-hidden="true">
          <ThreadsIcon size={16} />
        </span>
        <div className={styles.identityText}>
          <div className={styles.nameLine}>
            <h3 className={styles.accountName} title={acc.name}>
              {acc.name}
            </h3>
            <span className={`${styles.status} ${statusClass}`}>
              <span className={styles.statusDot} />
              {statusLabel}
            </span>
          </div>
          <div className={styles.handle}>
            {acc.linked
              ? acc.username
                ? `@${acc.username}`
                : "Sesi aktif, username belum terbaca"
              : "Belum ada sesi Threads"}
          </div>
        </div>
      </div>

      <div className={styles.metaGrid}>
        <div className={styles.metaItem}>
          <span className={styles.metaLabel}>ID akun</span>
          <code className={styles.metaCode}>{acc.id}</code>
        </div>
        <div className={styles.metaItem}>
          <span className={styles.metaLabel}>Profil Chrome</span>
          <span className={styles.metaCode} title={acc.profile}>
            {acc.profile}
          </span>
        </div>
        {lastLogin ? (
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Login terakhir</span>
            <span className={styles.metaValue}>{lastLogin}</span>
          </div>
        ) : null}
      </div>

      <div className={styles.rowActions}>
        <button
          className={`btn ${acc.linked ? "btn-outline" : "btn-primary"}`}
          onClick={() => onLogin(acc.id)}
          disabled={anyLoginRunning}
          title={
            isLoggingIn
              ? "Selesaikan login di browser lokal"
              : acc.linked
                ? "Buka browser lokal untuk login ulang Threads"
                : "Buka browser lokal untuk login Threads"
          }
        >
          {isLoggingIn ? <Loader2 size={14} className={styles.spin} /> : <ExternalLink size={14} />}
          <span>
            {isLoggingIn
              ? "Menunggu login..."
              : acc.linked
                ? "Login ulang browser"
                : "Login browser lokal"}
          </span>
        </button>
        <button
          className={styles.deleteButton}
          onClick={() => onDelete(acc.id)}
          disabled={anyLoginRunning}
          title="Hapus akun dan profile Chrome"
        >
          <Trash size={13} /> Hapus akun
        </button>
      </div>

      {isLoggingIn ? (
        <div className={styles.pendingNote} role="status">
          <Loader2 size={13} className={styles.spin} />
          Login manual di browser lokal. Jangan tutup browser sampai halaman Threads terbuka.
        </div>
      ) : null}
      {hasError && !isLoggingIn ? (
        <div className={styles.errorLine} role="alert">
          <AlertCircle size={13} />
          <span>{acc.last_error}</span>
        </div>
      ) : null}
    </article>
  );
}

// Sub-component: satu pilihan andalan untuk kedua peran khusus.

export default function Accounts({
  accounts = [],
  groups = [],
  selectedGroupId = null,
  onSelectGroup,
  config,
  onRefresh,
}) {
  const [showGroupOnly, setShowGroupOnly] = useState(false);
  const toast = useToast();
  const confirm = useConfirm();

  const andalanId = config?.scraper_account_id || config?.debug_account_id || "";
  const [linkingId, setLinkingId] = useState(null);
  const [threadsAccounts, setThreadsAccounts] = useState([]);
  const [threadsName, setThreadsName] = useState("");
  const [threadsLoginId, setThreadsLoginId] = useState(null);
  const [threadsLoading, setThreadsLoading] = useState(true);
  const [threadsLoadError, setThreadsLoadError] = useState("");
  const [threadsNameError, setThreadsNameError] = useState("");
  const [threadsSaving, setThreadsSaving] = useState(false);
  const [showThreadsForm, setShowThreadsForm] = useState(false);

  const loadThreadsAccounts = useCallback(async ({ initial = false } = {}) => {
    if (initial) setThreadsLoading(true);
    try {
      const list = await api.getThreadsAccounts();
      setThreadsAccounts(list);
      setThreadsLoadError("");
      setThreadsLoginId((current) =>
        current &&
        list.some((account) => account.id === current && (account.linked || account.last_error))
          ? null
          : current,
      );
    } catch (err) {
      setThreadsLoadError(err.message || "Gagal memuat akun Threads.");
    } finally {
      if (initial) setThreadsLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadThreadsAccounts({ initial: true });
  }, [loadThreadsAccounts]);

  useEffect(() => {
    if (!threadsLoginId) return undefined;
    const timer = setInterval(() => {
      if (!document.hidden) loadThreadsAccounts();
    }, 5000);
    const onVisibility = () => {
      if (!document.hidden) loadThreadsAccounts();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [threadsLoginId, loadThreadsAccounts]);

  useEffect(() => {
    if (!threadsLoginId) return undefined;
    const timer = setTimeout(() => setThreadsLoginId(null), 5 * 60 * 1000);
    return () => clearTimeout(timer);
  }, [threadsLoginId]);

  const activeGroup = selectedGroupId ? groups.find((g) => g.id === Number(selectedGroupId)) : null;

  const setAndalan = async (id) => {
    const next = andalanId === id ? "" : id;
    try {
      await api.setConfig("scraper_account_id", next);
      await api.setConfig("debug_account_id", next);
      toast.success(next ? "Akun andalan disimpan" : "Andalan dilepas");
      onRefresh();
    } catch (err) {
      toast.error(`Gagal simpan andalan: ${err.message}`);
    }
  };
  const displayedAccounts =
    activeGroup && showGroupOnly
      ? accounts.filter((a) => activeGroup.accounts?.includes(a.id))
      : accounts;

  const linkAccount = async (id) => {
    if (linkingId) return;
    setLinkingId(id);
    try {
      const res = await fetch(`/api/accounts/${id}/link`, { method: "POST" });
      if (res.status === 409) {
        toast.error("Login akun ini sedang berjalan. Tunggu browser yang sudah terbuka.");
        return;
      }
      toast.success("Browser login terbuka. Silakan selesaikan login di window baru.");
      onRefresh();
    } catch (err) {
      console.error(err);
    } finally {
      setLinkingId(null);
    }
  };

  const logoutAccount = async (id) => {
    if (!(await confirm("Hapus sesi Facebook untuk akun ini?"))) return;
    try {
      await fetch(`/api/accounts/${id}/logout`, { method: "POST" });
      toast.success("Akun berhasil logout");
      onRefresh();
    } catch (err) {
      console.error(err);
      toast.error(`Gagal logout: ${err.message}`);
    }
  };

  const deleteAccount = async (id) => {
    if (
      !(await confirm(
        "Hapus akun ini permanen? Login dan data browser ikut hilang. Tidak bisa urung.",
      ))
    )
      return;
    try {
      await fetch(`/api/accounts/${id}`, { method: "DELETE" });
      toast.success("Akun berhasil dihapus");
      onRefresh();
    } catch (err) {
      console.error(err);
      toast.error(`Gagal menghapus akun: ${err.message}`);
    }
  };

  const handleCreateAccount = async () => {
    try {
      await fetch("/api/accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      onRefresh();
    } catch (err) {
      console.error(err);
    }
  };

  const handleCreateThreadsAccount = async (event) => {
    event.preventDefault();
    const name = threadsName.trim();
    if (!name) {
      setThreadsNameError("Nama akun wajib diisi.");
      return;
    }
    setThreadsNameError("");
    setThreadsSaving(true);
    try {
      const account = await api.createThreadsAccount({ name });
      setThreadsName("");
      setShowThreadsForm(false);
      await loadThreadsAccounts();
      toast.success(`Akun Threads ${account.name} dibuat. Lanjut login.`);
    } catch (err) {
      setThreadsNameError(err.message || "Gagal membuat akun Threads.");
    } finally {
      setThreadsSaving(false);
    }
  };

  const loginThreads = async (id) => {
    if (threadsLoginId) return;
    setThreadsLoadError("");
    setThreadsLoginId(id);
    try {
      const res = await api.loginThreadsAccount(id);
      toast.success(res.message || "Browser login Threads dibuka.");
      setTimeout(() => loadThreadsAccounts(), 3000);
    } catch (err) {
      setThreadsLoginId(null);
      toast.error(`Gagal login Threads: ${err.message}`);
    }
  };

  const deleteThreads = async (id) => {
    if (threadsLoginId) return;
    if (
      !(await confirm(
        "Hapus akun Threads ini? Profile Chrome dan sesi login ikut dihapus permanen.",
      ))
    )
      return;
    try {
      await api.deleteThreadsAccount(id);
      await loadThreadsAccounts();
      toast.success("Akun Threads dihapus.");
    } catch (err) {
      toast.error(`Gagal menghapus akun Threads: ${err.message}`);
    }
  };

  return (
    <section id="section-accounts">
      {/* Active Workspace Banner */}
      {activeGroup && (
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            background: "linear-gradient(135deg, rgba(18, 18, 20, 0.95), rgba(24, 24, 27, 0.95))",
            border: "1px solid rgba(16, 185, 129, 0.25)",
            borderRadius: "16px",
            padding: "16px 20px",
            marginBottom: "24px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
            <div
              style={{
                width: "38px",
                height: "38px",
                borderRadius: "10px",
                background: "rgba(16, 185, 129, 0.12)",
                border: "1px solid rgba(16, 185, 129, 0.25)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <User size={20} color="var(--success)" />
            </div>
            <div>
              <div style={{ fontSize: "15px", fontWeight: 600, color: "var(--text)" }}>
                Fokus Grup: {activeGroup.name}
              </div>
              <div style={{ fontSize: "13px", color: "var(--text-muted)", marginTop: "2px" }}>
                Menampilkan {displayedAccounts.length} akun yang terhubung ke grup ini.
              </div>
            </div>
          </div>

          <div style={{ display: "flex", gap: "10px" }}>
            <button
              className="btn btn-secondary"
              style={{ padding: "8px 16px", fontSize: "13px" }}
              onClick={() => setShowGroupOnly(!showGroupOnly)}
            >
              {showGroupOnly
                ? `Lihat Semua Akun (${accounts.length})`
                : `Hanya Akun Grup (${activeGroup.accounts?.length || 0})`}
            </button>
            <button
              className="btn btn-primary"
              style={{ padding: "8px 16px", fontSize: "13px" }}
              onClick={() => onSelectGroup && onSelectGroup(null)}
            >
              <X size={14} /> Tampilkan Semua
            </button>
          </div>
        </div>
      )}

      <div className="section-header">
        <h2>
          <FacebookIcon size={20} style={{ verticalAlign: "-4px", marginRight: 8 }} />
          {activeGroup && showGroupOnly ? `Akun Grup (${activeGroup.name})` : "Akun Facebook"}
        </h2>
        <button className="btn btn-primary" onClick={handleCreateAccount}>
          <Plus size={18} />
          Tambah Akun
        </button>
      </div>

      {/* Account cards */}
      <div className="grid">
        {displayedAccounts.length === 0 ? (
          <div
            style={{
              color: "var(--text-muted)",
              gridColumn: "1 / -1",
              padding: "40px",
              textAlign: "center",
              borderRadius: "var(--radius-md)",
              border: "1px dashed var(--border)",
            }}
          >
            {activeGroup && showGroupOnly
              ? `Belum ada akun di grup "${activeGroup.name}". Atur anggota grup di Workspace.`
              : "Belum ada akun terdaftar. Tambahkan akun baru untuk memulai."}
          </div>
        ) : (
          displayedAccounts.map((acc, index) => (
            <AccountCard
              key={acc.id || index}
              acc={acc}
              isAndalan={andalanId === acc.id}
              onSetAndalan={setAndalan}
              onLink={linkAccount}
              onLogout={logoutAccount}
              onDelete={deleteAccount}
              linking={linkingId === acc.id}
            />
          ))
        )}
      </div>

      <p
        style={{
          margin: "20px 0 0",
          fontSize: "0.78rem",
          color: "var(--text-muted)",
          textAlign: "center",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: "5px",
          flexWrap: "wrap",
        }}
      >
        <Star size={12} fill="currentColor" aria-hidden="true" />
        <span>
          adalah akun andalan untuk pengambilan data dan pengujian. Klik bintang pada kartu untuk
          memilih.
        </span>
      </p>

      <section
        className={styles.threadsSection}
        aria-labelledby="threads-accounts-title"
        aria-busy={threadsLoading}
      >
        <header className={styles.threadsHeader}>
          <div className={styles.threadsHeading}>
            <span className={styles.threadsMark} aria-hidden="true">
              <ThreadsIcon size={18} />
            </span>
            <div>
              <div className={styles.eyebrow}>Threads</div>
              <h2 id="threads-accounts-title" className={styles.title}>
                Akun Threads
              </h2>
              <p className={styles.description}>
                Login manual sekali per akun. Setiap akun punya profile Chrome terpisah di{" "}
                <code>profiles/threads_accounts/</code>.
              </p>
            </div>
          </div>
          <div className={styles.headerActions}>
            <span className={styles.count}>
              {threadsLoading ? "Memuat..." : `${threadsAccounts.length} akun`}
            </span>
            <button
              className={`btn ${showThreadsForm ? "btn-outline" : "btn-primary"}`}
              type="button"
              onClick={() => {
                setShowThreadsForm((open) => !open);
                setThreadsNameError("");
              }}
            >
              {showThreadsForm ? <X size={16} /> : <Plus size={16} />}
              {showThreadsForm ? "Batal" : "Tambah akun"}
            </button>
          </div>
        </header>

        {showThreadsForm ? (
          <form className={styles.addForm} onSubmit={handleCreateThreadsAccount}>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="threads-account-name">
                Nama akun
              </label>
              <input
                id="threads-account-name"
                className={styles.fieldInput}
                value={threadsName}
                onChange={(event) => {
                  setThreadsName(event.target.value);
                  if (threadsNameError) setThreadsNameError("");
                }}
                placeholder="Contoh: Threads toko utama"
                autoFocus
              />
              {threadsNameError ? (
                <span className={styles.fieldError}>{threadsNameError}</span>
              ) : null}
            </div>
            <div className={styles.formActions}>
              <button className="btn btn-primary" type="submit" disabled={threadsSaving}>
                {threadsSaving ? <Loader2 size={15} className={styles.spin} /> : <Plus size={15} />}
                {threadsSaving ? "Menyimpan..." : "Simpan akun"}
              </button>
            </div>
          </form>
        ) : null}

        {threadsLoadError && threadsAccounts.length === 0 ? (
          <div className={styles.errorState} role="alert">
            <span>
              <strong>Akun Threads tidak bisa dimuat.</strong> {threadsLoadError}
            </span>
            <button
              className="btn btn-outline"
              type="button"
              onClick={() => loadThreadsAccounts({ initial: true })}
            >
              <RefreshCw size={14} /> Coba lagi
            </button>
          </div>
        ) : threadsLoading ? (
          <div className={styles.skeletonList} aria-label="Memuat akun Threads">
            <div className={styles.skeletonRow} />
            <div className={styles.skeletonRow} />
          </div>
        ) : threadsAccounts.length === 0 ? (
          <div className={styles.emptyState}>
            <span className={styles.emptyIcon} aria-hidden="true">
              <ThreadsIcon size={22} />
            </span>
            <h3 className={styles.emptyTitle}>Belum ada akun Threads</h3>
            <p className={styles.emptyDescription}>
              Tambahkan akun, lalu login manual di Chrome. Sesi disimpan terpisah untuk tiap akun.
            </p>
            <button
              className="btn btn-primary"
              type="button"
              onClick={() => setShowThreadsForm(true)}
            >
              <Plus size={15} /> Tambah akun pertama
            </button>
          </div>
        ) : (
          <div className={styles.accountList}>
            {threadsLoadError ? (
              <div className={styles.inlineWarning} role="alert">
                <AlertCircle size={13} />
                <span>Status akun gagal diperbarui. Menampilkan data terakhir.</span>
                <button
                  className={styles.inlineRetry}
                  type="button"
                  onClick={() => loadThreadsAccounts({ initial: true })}
                >
                  Coba lagi
                </button>
              </div>
            ) : null}
            {threadsAccounts.map((account) => (
              <ThreadsAccountRow
                key={account.id}
                acc={account}
                isLoggingIn={threadsLoginId === account.id}
                anyLoginRunning={Boolean(threadsLoginId)}
                onLogin={loginThreads}
                onDelete={deleteThreads}
              />
            ))}
          </div>
        )}
      </section>

      <ChannelAccountsSection />
    </section>
  );
}

import { useState, useCallback, useEffect, useMemo } from "react";
import { Plus, X, Star, Loader2, AlertCircle, RefreshCw, Search } from "lucide-react";
import { api } from "../services/api";
import {
  FacebookIcon,
  ThreadsIcon,
  InstagramIcon,
  XIcon,
  YouTubeIcon,
} from "../components/ui/BrandIcons";
import { useAutoSave } from "../hooks/useAutoSave";
import { useToast } from "../components/ToastContext";
import { useConfirm } from "../components/ConfirmContext";
import ChannelAccountsSection from "../components/accounts/ChannelAccountsSection";
import YouTubeAccountsSection from "../components/accounts/YouTubeAccountsSection";
import AccountItemCard from "../components/accounts/AccountItemCard";
import Modal from "../components/ui/Modal";
import { formatLoginError, formatStoredLoginError } from "../utils/loginError";
import styles from "./Accounts.module.css";

const PLATFORM_TABS = [
  { id: "facebook", label: "Facebook", Icon: FacebookIcon },
  { id: "threads", label: "Threads", Icon: ThreadsIcon },
  { id: "instagram", label: "Instagram", Icon: InstagramIcon },
  { id: "x", label: "X", Icon: XIcon },
  { id: "youtube", label: "YouTube", Icon: YouTubeIcon },
];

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
  const { triggerSave } = useAutoSave(saveFn, 0);

  const handleToggle = (e) => {
    const val = e.target.checked;
    setIsActive(val);
    triggerSave(val);
  };

  const displayName = acc.fbName || acc.name;

  return (
    <AccountItemCard
      name={displayName}
      subtitle={acc.linked ? "Sesi Facebook aktif" : "Belum ada sesi Facebook"}
      avatarSrc={acc.fbPic || ""}
      AvatarIcon={FacebookIcon}
      status={linking ? "pending" : acc.linked ? "linked" : "unlinked"}
      statusLabel={linking ? "Login..." : acc.linked ? "Terhubung" : "Belum login"}
      badge={isAndalan ? "Andalan" : null}
      badgeGold={isAndalan}
      highlight={isAndalan}
      headerExtra={
        <>
          <button
            type="button"
            onClick={() => onSetAndalan(acc.id)}
            title={isAndalan ? "Akun andalan — klik untuk lepas" : "Jadikan akun andalan"}
            aria-label={
              isAndalan ? `Lepas andalan ${displayName}` : `Jadikan andalan ${displayName}`
            }
            aria-pressed={!!isAndalan}
            style={{
              background: isAndalan ? "var(--warning-soft)" : "transparent",
              border: isAndalan ? "1px solid var(--warning-border)" : "1px solid transparent",
              borderRadius: 8,
              cursor: "pointer",
              padding: 0,
              width: 30,
              height: 30,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              color: isAndalan ? "var(--warning)" : "var(--text-muted)",
            }}
          >
            <Star size={15} fill={isAndalan ? "currentColor" : "none"} />
          </button>
          <label
            style={{ display: "inline-flex", alignItems: "center", cursor: "pointer", height: 30 }}
            title="OFF = bot lewati akun ini"
          >
            <input
              type="checkbox"
              className="switch"
              checked={isActive}
              onChange={handleToggle}
              aria-label={`Ikut jualan ${displayName}`}
            />
          </label>
        </>
      }
      loginLabel={linking ? "Membuka..." : acc.linked ? "Cek Login" : "Login"}
      loginBusy={Boolean(linking)}
      loginDisabled={Boolean(linking)}
      loginPrimary={!acc.linked}
      onLogin={() => onLink(acc.id)}
      onLogout={acc.linked ? () => onLogout(acc.id) : null}
      onDelete={() => onDelete(acc.id)}
      deleteAriaLabel={`Hapus akun ${displayName}`}
    />
  );
}

function ThreadsAccountRow({
  acc,
  isLoggingIn,
  anyLoginRunning,
  onToggle,
  onLogin,
  onLogout,
  onDelete,
}) {
  const hasError = Boolean(acc.last_error);
  const status = isLoggingIn ? "pending" : hasError ? "error" : acc.linked ? "linked" : "unlinked";
  const statusLabel = isLoggingIn
    ? "Login..."
    : hasError
      ? "Gagal"
      : acc.linked
        ? "Terhubung"
        : "Belum login";
  const subtitle = acc.linked
    ? acc.username
      ? `@${acc.username}`
      : "Sesi aktif"
    : "Belum ada sesi Threads";

  return (
    <AccountItemCard
      name={acc.name}
      subtitle={subtitle}
      avatarSrc={acc.avatar_url || ""}
      AvatarIcon={ThreadsIcon}
      status={status}
      statusLabel={statusLabel}
      headerExtra={
        <label
          style={{ display: "inline-flex", alignItems: "center", cursor: "pointer", height: 30 }}
          title="OFF = otomasi lewati akun ini"
        >
          <input
            type="checkbox"
            className="switch"
            checked={Boolean(acc.is_active)}
            onChange={(e) => onToggle(acc.id, e.target.checked)}
            aria-label={`Aktifkan akun Threads ${acc.name}`}
          />
        </label>
      }
      pendingNote={
        isLoggingIn
          ? "Selesaikan login di browser lokal. Jangan tutup browser sampai halaman Threads terbuka."
          : ""
      }
      errorText={hasError ? formatStoredLoginError(acc.last_error) : ""}
      loginLabel={isLoggingIn ? "Menunggu..." : acc.linked ? "Login Ulang" : "Login"}
      loginBusy={isLoggingIn}
      loginDisabled={anyLoginRunning}
      loginPrimary={!acc.linked}
      loginTitle={
        isLoggingIn
          ? "Selesaikan login di browser lokal"
          : acc.linked
            ? "Buka browser lokal untuk login ulang Threads"
            : "Buka browser lokal untuk login Threads"
      }
      onLogin={() => onLogin(acc.id)}
      onLogout={acc.linked ? () => onLogout(acc.id) : null}
      logoutDisabled={anyLoginRunning}
      onDelete={() => onDelete(acc.id)}
      deleteDisabled={anyLoginRunning}
      deleteAriaLabel={`Hapus akun Threads ${acc.name}`}
    />
  );
}

// Sub-component: satu pilihan andalan untuk kedua peran khusus.

export default function Accounts({
  accounts = [],
  groups = [],
  selectedGroupId = null,
  config,
  onRefresh,
  automation = null,
  onOpenApiSettings = null,
}) {
  const [activePlatform, setActivePlatform] = useState("facebook");
  const [fbSearch, setFbSearch] = useState("");
  const [threadsSearch, setThreadsSearch] = useState("");
  const [channelCounts, setChannelCounts] = useState({
    instagram: null,
    x: null,
    youtube: null,
  });
  const [showGroupOnly, setShowGroupOnly] = useState(true);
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

  const handleChannelCountsChange = useCallback((nextCounts) => {
    if (!nextCounts) return;
    setChannelCounts((prev) => {
      const instagram = nextCounts.instagram ?? prev.instagram;
      const x = nextCounts.x ?? prev.x;
      const youtube = nextCounts.youtube ?? prev.youtube;
      if (prev.instagram === instagram && prev.x === x && prev.youtube === youtube) return prev;
      return { instagram, x, youtube };
    });
  }, []);

  const handleYouTubeCountsChange = useCallback((_platform, counts) => {
    if (!counts) return;
    setChannelCounts((prev) =>
      prev.youtube === counts.total ? prev : { ...prev, youtube: counts.total },
    );
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.allSettled([
      api.getInstagramAccounts(),
      api.getXAccounts(),
      api.getYouTubeAccounts(),
    ]).then(([igRes, xRes, ytRes]) => {
      if (cancelled) return;
      setChannelCounts((prev) => ({
        instagram:
          igRes.status === "fulfilled" && Array.isArray(igRes.value)
            ? igRes.value.length
            : prev.instagram,
        x: xRes.status === "fulfilled" && Array.isArray(xRes.value) ? xRes.value.length : prev.x,
        youtube:
          ytRes.status === "fulfilled" && Array.isArray(ytRes.value)
            ? ytRes.value.length
            : prev.youtube,
      }));
    });
    return () => {
      cancelled = true;
    };
  }, []);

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
  const displayedAccounts = useMemo(
    () =>
      activeGroup && showGroupOnly
        ? accounts.filter((a) => activeGroup.accounts?.includes(a.id))
        : accounts,
    [accounts, activeGroup, showGroupOnly],
  );

  const fbQuery = fbSearch.trim().toLowerCase();
  const filteredFbAccounts = useMemo(
    () =>
      fbQuery
        ? displayedAccounts.filter((acc) =>
            [acc.fbName, acc.name, acc.id].some((val) =>
              String(val || "")
                .toLowerCase()
                .includes(fbQuery),
            ),
          )
        : displayedAccounts,
    [displayedAccounts, fbQuery],
  );
  const fbLinkedCount = displayedAccounts.filter((acc) => acc.linked).length;
  const showFbSearch = displayedAccounts.length > 1 || fbQuery.length > 0;

  const threadsQuery = threadsSearch.trim().toLowerCase();
  const filteredThreadsAccounts = useMemo(
    () =>
      threadsQuery
        ? threadsAccounts.filter((acc) =>
            [acc.name, acc.username, acc.id, acc.profile].some((val) =>
              String(val || "")
                .toLowerCase()
                .includes(threadsQuery),
            ),
          )
        : threadsAccounts,
    [threadsAccounts, threadsQuery],
  );
  const threadsLinkedCount = threadsAccounts.filter((acc) => acc.linked).length;
  const showThreadsSearch = threadsAccounts.length > 1 || threadsQuery.length > 0;

  const platformCounts = {
    facebook: accounts.length,
    threads: threadsLoading ? null : threadsAccounts.length,
    instagram: channelCounts.instagram,
    x: channelCounts.x,
    youtube: channelCounts.youtube,
  };

  const handleSelectPlatform = (id) => {
    setActivePlatform(id);
    setFbSearch("");
    setThreadsSearch("");
  };

  const handleTabKeyDown = (event, index) => {
    let nextIndex = null;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % PLATFORM_TABS.length;
    else if (event.key === "ArrowLeft")
      nextIndex = (index - 1 + PLATFORM_TABS.length) % PLATFORM_TABS.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = PLATFORM_TABS.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = PLATFORM_TABS[nextIndex];
    handleSelectPlatform(nextTab.id);
    document.getElementById(`platform-tab-${nextTab.id}`)?.focus();
  };

  const linkAccount = async (id) => {
    if (linkingId) return;
    setLinkingId(id);
    try {
      const res = await fetch(`/api/accounts/${id}/link`, { method: "POST" });
      if (res.status === 409) {
        toast.error("Login akun ini sedang berjalan. Tunggu browser yang sudah terbuka.");
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(formatLoginError(data?.error || data?.message, "Facebook"));
        onRefresh();
        return;
      }
      toast.success("Browser login terbuka. Silakan selesaikan login di window baru.");
      onRefresh();
    } catch (err) {
      toast.error(formatLoginError(err, "Facebook"));
      onRefresh();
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
        "Hapus akun ini permanen? Login dan data browser ikut hilang. Tidak bisa dibatalkan.",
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
      toast.error(formatLoginError(err, "Threads"));
      loadThreadsAccounts();
    }
  };

  const toggleThreads = async (id, nextActive) => {
    setThreadsAccounts((prev) =>
      prev.map((item) => (item.id === id ? { ...item, is_active: nextActive } : item)),
    );
    try {
      await api.toggleThreadsAccount(id, nextActive);
    } catch (err) {
      await loadThreadsAccounts();
      toast.error(err.message || "Gagal mengubah status akun Threads");
    }
  };

  const logoutThreads = async (id) => {
    if (threadsLoginId) return;
    if (!(await confirm("Keluar dari sesi Threads untuk akun ini?"))) return;
    try {
      await api.logoutThreadsAccount(id);
      await loadThreadsAccounts();
      toast.success("Akun Threads berhasil logout.");
    } catch (err) {
      toast.error(err.message || "Gagal logout Threads");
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
    <section id="section-accounts" className={styles.hubShell}>
      {/* 4-Platform Tab Switcher */}
      <nav className={styles.platformTabs} role="tablist" aria-label="Platform akun">
        {PLATFORM_TABS.map(({ id, label, Icon }, index) => {
          const isSelected = activePlatform === id;
          const count = platformCounts[id];
          return (
            <button
              key={id}
              id={`platform-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`platform-panel-${id}`}
              tabIndex={isSelected ? 0 : -1}
              className={`${styles.platformTab} ${isSelected ? styles.platformTabActive : ""}`}
              onClick={() => handleSelectPlatform(id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
            >
              <span className={styles.platformTabIcon} aria-hidden="true">
                <Icon size={16} />
              </span>
              <span className={styles.platformTabLabel}>{label}</span>
              <span className={styles.platformTabCount}>{count === null ? "..." : count}</span>
            </button>
          );
        })}
      </nav>

      {/* Active Tab Panel: Facebook */}
      {activePlatform === "facebook" ? (
        <div
          id="platform-panel-facebook"
          role="tabpanel"
          aria-labelledby="platform-tab-facebook"
          className={styles.tabPanel}
        >
          <section className={styles.threadsSection} aria-labelledby="fb-accounts-title">
            <header className={styles.threadsHeader}>
              <div className={styles.threadsHeading}>
                <span className={styles.threadsMark} aria-hidden="true">
                  <FacebookIcon size={17} />
                </span>
                <h2 id="fb-accounts-title" className={styles.title}>
                  {activeGroup && showGroupOnly ? `Toko ${activeGroup.name}` : "Facebook"}
                </h2>
                <span className={styles.count}>
                  {fbLinkedCount}/{displayedAccounts.length} terhubung
                </span>
              </div>

              <div className={styles.headerActions}>
                {activeGroup ? (
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => setShowGroupOnly(!showGroupOnly)}
                    title="Tampilkan akun toko aktif atau semua akun Facebook"
                  >
                    {showGroupOnly
                      ? `Semua (${accounts.length})`
                      : `Toko ini (${activeGroup.accounts?.length || 0})`}
                  </button>
                ) : null}
                {showFbSearch ? (
                  <div className={styles.searchWrap}>
                    <Search size={13} className={styles.searchIcon} aria-hidden="true" />
                    <input
                      type="text"
                      className={styles.searchInput}
                      value={fbSearch}
                      onChange={(event) => setFbSearch(event.target.value)}
                      placeholder="Cari akun Facebook..."
                      aria-label="Cari akun Facebook"
                    />
                    {fbSearch ? (
                      <button
                        type="button"
                        className={styles.searchClear}
                        onClick={() => setFbSearch("")}
                        aria-label="Hapus pencarian"
                      >
                        <X size={12} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                ) : null}
                <button type="button" className="btn btn-primary" onClick={handleCreateAccount}>
                  <Plus size={15} />
                  Tambah akun
                </button>
              </div>
            </header>

            <div className={styles.fbGrid}>
              {displayedAccounts.length === 0 ? (
                <div className={styles.fbEmptyState}>
                  <span className={styles.emptyIcon} aria-hidden="true">
                    <FacebookIcon size={20} />
                  </span>
                  <div className={styles.emptyTitle}>
                    {activeGroup && showGroupOnly
                      ? `Belum ada akun di toko "${activeGroup.name}"`
                      : "Belum ada akun Facebook"}
                  </div>
                  {!(activeGroup && showGroupOnly) ? (
                    <button type="button" className="btn btn-primary" onClick={handleCreateAccount}>
                      <Plus size={15} /> Tambah Akun
                    </button>
                  ) : null}
                </div>
              ) : filteredFbAccounts.length === 0 ? (
                <div className={styles.fbEmptyState}>
                  <Search size={18} aria-hidden="true" />
                  <div className={styles.emptyTitle}>
                    Tidak ada akun cocok untuk "{fbSearch.trim()}"
                  </div>
                  <button type="button" className="btn btn-outline" onClick={() => setFbSearch("")}>
                    Reset pencarian
                  </button>
                </div>
              ) : (
                filteredFbAccounts.map((acc, index) => (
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

            {displayedAccounts.length > 0 ? (
              <div className={styles.andalanHint}>
                <Star size={12} fill="currentColor" aria-hidden="true" />
                <span>Andalan = akun utama untuk ambil data &amp; cek postingan</span>
              </div>
            ) : null}
          </section>
        </div>
      ) : null}

      {/* Active Tab Panel: Threads */}
      {activePlatform === "threads" ? (
        <div
          id="platform-panel-threads"
          role="tabpanel"
          aria-labelledby="platform-tab-threads"
          className={styles.tabPanel}
        >
          <section
            className={styles.threadsSection}
            aria-labelledby="threads-accounts-title"
            aria-busy={threadsLoading}
          >
            <header className={styles.threadsHeader}>
              <div className={styles.threadsHeading}>
                <span className={styles.threadsMark} aria-hidden="true">
                  <ThreadsIcon size={17} />
                </span>
                <h2 id="threads-accounts-title" className={styles.title}>
                  Threads
                </h2>
                <span className={styles.count}>
                  {threadsLoading
                    ? "..."
                    : `${threadsLinkedCount}/${threadsAccounts.length} terhubung`}
                </span>
              </div>
              <div className={styles.headerActions}>
                {showThreadsSearch ? (
                  <div className={styles.searchWrap}>
                    <Search size={13} className={styles.searchIcon} aria-hidden="true" />
                    <input
                      type="text"
                      className={styles.searchInput}
                      value={threadsSearch}
                      onChange={(event) => setThreadsSearch(event.target.value)}
                      placeholder="Cari akun Threads..."
                      aria-label="Cari akun Threads"
                    />
                    {threadsSearch ? (
                      <button
                        type="button"
                        className={styles.searchClear}
                        onClick={() => setThreadsSearch("")}
                        aria-label="Hapus pencarian"
                      >
                        <X size={12} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                ) : null}
                <button
                  className="btn btn-primary"
                  type="button"
                  onClick={() => {
                    setThreadsNameError("");
                    setShowThreadsForm(true);
                  }}
                >
                  <Plus size={15} />
                  Tambah akun
                </button>
              </div>
            </header>

            <Modal
              open={showThreadsForm}
              onClose={() => {
                if (threadsSaving) return;
                setShowThreadsForm(false);
                setThreadsNameError("");
              }}
              dismissible={!threadsSaving}
              size="sm"
              title="Tambah Akun Threads"
              description="Beri nama label akun, lalu lanjutkan login di browser."
              footer={
                <>
                  <button
                    type="button"
                    className="btn btn-outline"
                    disabled={threadsSaving}
                    onClick={() => {
                      setShowThreadsForm(false);
                      setThreadsNameError("");
                    }}
                  >
                    Batal
                  </button>
                  <button
                    className="btn btn-primary"
                    type="submit"
                    form="threads-add-account-form"
                    disabled={threadsSaving || !threadsName.trim()}
                  >
                    {threadsSaving ? (
                      <Loader2 size={15} className={styles.spin} />
                    ) : (
                      <Plus size={15} />
                    )}
                    {threadsSaving ? "Menyimpan..." : "Simpan Akun"}
                  </button>
                </>
              }
            >
              <form
                id="threads-add-account-form"
                className={styles.modalForm}
                onSubmit={handleCreateThreadsAccount}
              >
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
                    disabled={threadsSaving}
                    autoFocus
                  />
                  {threadsNameError ? (
                    <span className={styles.fieldError}>{threadsNameError}</span>
                  ) : null}
                </div>
              </form>
            </Modal>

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
                  <ThreadsIcon size={20} />
                </span>
                <h3 className={styles.emptyTitle}>Belum ada akun Threads</h3>
                <button
                  className="btn btn-primary"
                  type="button"
                  onClick={() => setShowThreadsForm(true)}
                >
                  <Plus size={15} /> Tambah akun
                </button>
              </div>
            ) : (
              <div className={styles.accountList}>
                {threadsLoadError ? (
                  <div className={styles.inlineWarning} role="alert">
                    <AlertCircle size={13} />
                    <span>Status akun gagal diperbarui.</span>
                    <button
                      className={styles.inlineRetry}
                      type="button"
                      onClick={() => loadThreadsAccounts({ initial: true })}
                    >
                      Coba lagi
                    </button>
                  </div>
                ) : null}
                {filteredThreadsAccounts.length === 0 ? (
                  <div className={styles.emptyFilterRow}>
                    <Search size={14} aria-hidden="true" />
                    <span>Tidak ada akun cocok untuk "{threadsSearch.trim()}"</span>
                    <button
                      type="button"
                      className={styles.resetFilterBtn}
                      onClick={() => setThreadsSearch("")}
                    >
                      Reset
                    </button>
                  </div>
                ) : (
                  filteredThreadsAccounts.map((account) => (
                    <ThreadsAccountRow
                      key={account.id}
                      acc={account}
                      isLoggingIn={threadsLoginId === account.id}
                      anyLoginRunning={Boolean(threadsLoginId)}
                      onToggle={toggleThreads}
                      onLogin={loginThreads}
                      onLogout={logoutThreads}
                      onDelete={deleteThreads}
                    />
                  ))
                )}
              </div>
            )}
          </section>
        </div>
      ) : null}

      {/* Active Tab Panel: Instagram / X */}
      {activePlatform === "instagram" || activePlatform === "x" ? (
        <div
          id={`platform-panel-${activePlatform}`}
          role="tabpanel"
          aria-labelledby={`platform-tab-${activePlatform}`}
          className={styles.tabPanel}
        >
          <ChannelAccountsSection
            platform={activePlatform}
            onCountsChange={handleChannelCountsChange}
            automation={automation}
          />
        </div>
      ) : null}

      {/* Active Tab Panel: YouTube */}
      {activePlatform === "youtube" ? (
        <div
          id="platform-panel-youtube"
          role="tabpanel"
          aria-labelledby="platform-tab-youtube"
          className={styles.tabPanel}
        >
          <YouTubeAccountsSection
            onCountsChange={handleYouTubeCountsChange}
            onOpenApiSettings={onOpenApiSettings}
          />
        </div>
      ) : null}
    </section>
  );
}

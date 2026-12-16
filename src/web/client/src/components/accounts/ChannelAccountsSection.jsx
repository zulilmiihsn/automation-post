import { useCallback, useEffect, useState } from "react";
import { Loader2, Plus, RefreshCw, Search, X } from "lucide-react";
import { api } from "../../services/api";
import { InstagramIcon, XIcon } from "../ui/BrandIcons";
import { useToast } from "../ToastContext";
import { useConfirm } from "../ConfirmContext";
import Modal from "../ui/Modal";
import AccountItemCard from "./AccountItemCard";
import { formatLoginError, formatStoredLoginError } from "../../utils/loginError";
import styles from "./ChannelAccountsSection.module.css";

function ChannelCard({
  channelKey,
  label,
  Icon,
  accounts,
  loading,
  error,
  showAccountType,
  singleMode = false,
  automationBusy,
  loginKey,
  onReload,
  onCreate,
  onToggle,
  onLogin,
  onLogout,
  onDelete,
}) {
  const [showAddModal, setShowAddModal] = useState(false);
  const [name, setName] = useState("");
  const [accountType, setAccountType] = useState("personal");
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");

  const linkedCount = accounts.filter((acc) => acc.linked).length;
  const query = search.trim().toLowerCase();
  const showSearch = accounts.length > 1 || query.length > 0;
  const filteredAccounts = query
    ? accounts.filter((acc) =>
        [acc.name, acc.username, acc.account_type, acc.id].some((value) =>
          String(value || "")
            .toLowerCase()
            .includes(query),
        ),
      )
    : accounts;

  const closeAddModal = () => {
    if (saving) return;
    setShowAddModal(false);
    setName("");
    setAccountType("personal");
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    const ok = await onCreate(showAccountType ? { name: trimmed, accountType } : { name: trimmed });
    setSaving(false);
    if (ok) {
      setName("");
      setAccountType("personal");
      setShowAddModal(false);
    }
  };

  const addFormId = `channel-add-form-${channelKey}`;

  return (
    <section
      className={styles.channelCard}
      aria-labelledby={`channel-accounts-${channelKey}`}
      aria-busy={loading}
    >
      <header className={styles.channelHeader}>
        <div className={styles.channelHeading}>
          <span className={styles.channelMark} aria-hidden="true">
            <Icon size={17} />
          </span>
          <h2 id={`channel-accounts-${channelKey}`} className={styles.channelTitle}>
            {label}
          </h2>
          <span className={styles.countPill}>
            {loading ? "..." : `${linkedCount}/${accounts.length} terhubung`}
          </span>
          {automationBusy && (
            <span className={styles.busyBadge} title="Antrean otomasi sedang dipakai">
              Sibuk
            </span>
          )}
        </div>
        <div className={styles.headerMeta}>
          {showSearch ? (
            <div className={styles.searchWrap}>
              <Search size={13} className={styles.searchIcon} aria-hidden="true" />
              <input
                type="text"
                className={styles.searchInput}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={`Cari akun ${label}...`}
                aria-label={`Cari akun ${label}`}
              />
              {search ? (
                <button
                  type="button"
                  className={styles.searchClear}
                  onClick={() => setSearch("")}
                  aria-label="Hapus pencarian"
                >
                  <X size={12} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          ) : null}
          <button
            type="button"
            className={`btn btn-primary ${styles.addButton}`}
            onClick={() => setShowAddModal(true)}
          >
            <Plus size={14} aria-hidden="true" />
            <span>Tambah akun</span>
          </button>
        </div>
      </header>

      <Modal
        open={showAddModal}
        onClose={closeAddModal}
        dismissible={!saving}
        size="sm"
        title={`Tambah Akun ${label}`}
        description={`Beri label akun ${label}, lalu lanjut login di browser.`}
        footer={
          <>
            <button
              type="button"
              className="btn btn-outline"
              onClick={closeAddModal}
              disabled={saving}
            >
              Batal
            </button>
            <button
              type="submit"
              form={addFormId}
              className="btn btn-primary"
              disabled={saving || !name.trim()}
            >
              {saving ? (
                <Loader2 size={14} className={styles.spin} aria-hidden="true" />
              ) : (
                <Plus size={14} aria-hidden="true" />
              )}
              <span>{saving ? "Menyimpan..." : "Simpan Akun"}</span>
            </button>
          </>
        }
      >
        <form id={addFormId} className={styles.modalForm} onSubmit={handleSubmit}>
          <label className={styles.modalField}>
            <span className={styles.modalLabel}>Nama akun</span>
            <input
              className={styles.input}
              aria-label={`Nama akun ${label}`}
              placeholder={`Contoh: ${label} toko utama`}
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={saving}
              autoFocus
            />
          </label>
          {showAccountType && (
            <label className={styles.modalField}>
              <span className={styles.modalLabel}>Tipe akun</span>
              <select
                className={styles.select}
                aria-label="Tipe akun Instagram"
                value={accountType}
                onChange={(event) => setAccountType(event.target.value)}
                disabled={saving}
              >
                <option value="personal">Personal</option>
                <option value="business">Business</option>
              </select>
            </label>
          )}
        </form>
      </Modal>

      <div className={`${styles.listBody} ${singleMode ? styles.listBodyGrid : ""}`}>
        {error && accounts.length === 0 ? (
          <div className={`${styles.errorBox} ${styles.fullSpan}`} role="alert">
            <span>{error}</span>
            <button
              type="button"
              className={`btn btn-outline ${styles.actionBtn}`}
              onClick={onReload}
            >
              <RefreshCw size={13} aria-hidden="true" /> Coba lagi
            </button>
          </div>
        ) : loading ? (
          <>
            <div className={styles.skeletonRow} />
            <div className={styles.skeletonRow} />
          </>
        ) : accounts.length === 0 ? (
          <div className={`${styles.emptyState} ${styles.fullSpan}`}>
            <span className={styles.emptyIcon} aria-hidden="true">
              <Icon size={20} />
            </span>
            <h3 className={styles.emptyTitle}>Belum ada akun {label}</h3>
            <button type="button" className="btn btn-primary" onClick={() => setShowAddModal(true)}>
              <Plus size={15} aria-hidden="true" /> Tambah akun
            </button>
          </div>
        ) : filteredAccounts.length === 0 ? (
          <div className={`${styles.emptyState} ${styles.fullSpan}`}>
            <Search size={14} aria-hidden="true" />
            <span>Tidak ada akun cocok untuk "{search.trim()}"</span>
            <button type="button" className={styles.resetFilterBtn} onClick={() => setSearch("")}>
              Reset
            </button>
          </div>
        ) : (
          filteredAccounts.map((acc) => {
            const key = `${channelKey}:${acc.id}`;
            const isLoggingIn = loginKey === key;
            const hasError = Boolean(acc.last_error);
            const status = isLoggingIn
              ? "pending"
              : hasError
                ? "error"
                : acc.linked
                  ? "linked"
                  : "unlinked";
            const statusLabel = isLoggingIn
              ? "Login..."
              : hasError
                ? "Gagal"
                : acc.linked
                  ? "Terhubung"
                  : "Belum login";
            const handleText = acc.username
              ? `@${acc.username}`
              : acc.linked
                ? "Sesi aktif"
                : `Belum ada sesi ${label}`;

            return (
              <AccountItemCard
                key={acc.id}
                name={acc.name}
                subtitle={handleText}
                avatarSrc={acc.avatar_url || ""}
                AvatarIcon={Icon}
                status={status}
                statusLabel={statusLabel}
                badge={showAccountType && acc.account_type ? acc.account_type : null}
                headerExtra={
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      cursor: "pointer",
                      height: 30,
                    }}
                    title="OFF = otomasi lewati akun ini"
                  >
                    <input
                      type="checkbox"
                      className="switch"
                      checked={Boolean(acc.is_active)}
                      onChange={(event) => onToggle(acc, event.target.checked)}
                      aria-label={`Aktifkan akun ${label} ${acc.name}`}
                    />
                  </label>
                }
                errorText={hasError ? formatStoredLoginError(acc.last_error) : ""}
                loginLabel={isLoggingIn ? "Menunggu..." : acc.linked ? "Login Ulang" : "Login"}
                loginBusy={isLoggingIn}
                loginDisabled={automationBusy || Boolean(loginKey)}
                loginPrimary={!acc.linked}
                loginTitle={
                  automationBusy ? "Antrean otomasi sedang dipakai" : `Login ${label} (${acc.name})`
                }
                onLogin={() => onLogin(acc.id)}
                onLogout={acc.linked ? () => onLogout(acc) : null}
                logoutDisabled={automationBusy || Boolean(loginKey)}
                onDelete={() => onDelete(acc)}
                deleteDisabled={Boolean(loginKey)}
                deleteAriaLabel={`Hapus akun ${label} ${acc.name}`}
              />
            );
          })
        )}
      </div>
    </section>
  );
}

export default function ChannelAccountsSection({
  platform = "both",
  onCountsChange,
  automation = null,
} = {}) {
  const toast = useToast();
  const confirm = useConfirm();
  const isAnyRunning = Boolean(automation?.status?.isAnyRunning);
  const automationBusy = !automation?.ready || isAnyRunning;

  const [igAccounts, setIgAccounts] = useState([]);
  const [igLoading, setIgLoading] = useState(true);
  const [igError, setIgError] = useState("");

  const [xAccounts, setXAccounts] = useState([]);
  const [xLoading, setXLoading] = useState(true);
  const [xError, setXError] = useState("");

  const [loginKey, setLoginKey] = useState(null);

  const loadAll = useCallback(async ({ initial = false } = {}) => {
    const [igRes, xRes] = await Promise.allSettled([
      api.getInstagramAccounts(),
      api.getXAccounts(),
    ]);

    if (igRes.status === "fulfilled") {
      const list = Array.isArray(igRes.value) ? igRes.value : [];
      setIgAccounts(list);
      setIgError("");
      setLoginKey((current) =>
        current &&
        current.startsWith("instagram:") &&
        list.some(
          (acc) => `instagram:${acc.id}` === current && (acc.linked || Boolean(acc.last_error)),
        )
          ? null
          : current,
      );
    } else {
      setIgError(igRes.reason?.message || "Gagal memuat akun Instagram");
    }
    if (initial) setIgLoading(false);

    if (xRes.status === "fulfilled") {
      const list = Array.isArray(xRes.value) ? xRes.value : [];
      setXAccounts(list);
      setXError("");
      setLoginKey((current) =>
        current &&
        current.startsWith("x:") &&
        list.some((acc) => `x:${acc.id}` === current && (acc.linked || Boolean(acc.last_error)))
          ? null
          : current,
      );
    } else {
      setXError(xRes.reason?.message || "Gagal memuat akun X");
    }
    if (initial) setXLoading(false);
  }, []);

  useEffect(() => {
    const initTimer = setTimeout(() => {
      loadAll({ initial: true });
    }, 0);
    return () => {
      clearTimeout(initTimer);
    };
  }, [loadAll]);

  useEffect(() => {
    if (typeof onCountsChange !== "function") return;
    onCountsChange({
      instagram: igLoading ? null : igAccounts.length,
      x: xLoading ? null : xAccounts.length,
    });
  }, [igAccounts.length, igLoading, xAccounts.length, xLoading, onCountsChange]);

  useEffect(() => {
    if (!loginKey && !isAnyRunning) return undefined;
    const pollTimer = setInterval(() => {
      if (!document.hidden) loadAll();
    }, 5000);
    const onVisibility = () => {
      if (!document.hidden) loadAll();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(pollTimer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [loginKey, isAnyRunning, loadAll]);

  useEffect(() => {
    if (!loginKey) return undefined;
    const timeout = setTimeout(() => setLoginKey(null), 5 * 60 * 1000);
    return () => clearTimeout(timeout);
  }, [loginKey]);

  const handleCreateIg = async (payload) => {
    try {
      const created = await api.createInstagramAccount(payload);
      await loadAll();
      toast.success(`Akun Instagram ${created?.name || payload.name} ditambahkan.`);
      return true;
    } catch (err) {
      toast.error(err.message || "Gagal menambah akun Instagram");
      return false;
    }
  };

  const handleLoginIg = async (id) => {
    if (automationBusy || loginKey) return;
    setLoginKey(`instagram:${id}`);
    try {
      await api.loginInstagramAccount(id);
      toast.success("Browser login Instagram dibuka.");
      setTimeout(() => loadAll(), 3000);
    } catch (err) {
      setLoginKey(null);
      toast.error(formatLoginError(err, "Instagram"));
      loadAll();
    }
  };

  const handleToggleIg = async (acc, nextActive) => {
    setIgAccounts((prev) =>
      prev.map((item) => (item.id === acc.id ? { ...item, is_active: nextActive } : item)),
    );
    try {
      await api.toggleInstagramAccount(acc.id, nextActive);
    } catch (err) {
      await loadAll();
      toast.error(err.message || "Gagal mengubah status akun Instagram");
    }
  };

  const handleLogoutIg = async (acc) => {
    if (automationBusy || loginKey) return;
    const ok = await confirm(`Keluar dari sesi Instagram "${acc.name}"?`);
    if (!ok) return;
    try {
      await api.logoutInstagramAccount(acc.id);
      await loadAll();
      toast.success("Akun Instagram berhasil logout.");
    } catch (err) {
      toast.error(err.message || "Gagal logout Instagram");
    }
  };

  const handleDeleteIg = async (acc) => {
    if (loginKey) return;
    const ok = await confirm(`Hapus akun Instagram "${acc.name}" beserta sesi browser?`);
    if (!ok) return;
    try {
      await api.deleteInstagramAccount(acc.id);
      await loadAll();
      toast.success("Akun Instagram dihapus.");
    } catch (err) {
      toast.error(err.message || "Gagal menghapus akun Instagram");
    }
  };

  const handleCreateX = async (payload) => {
    try {
      const created = await api.createXAccount(payload);
      await loadAll();
      toast.success(`Akun X ${created?.name || payload.name} ditambahkan.`);
      return true;
    } catch (err) {
      toast.error(err.message || "Gagal menambah akun X");
      return false;
    }
  };

  const handleLoginX = async (id) => {
    if (automationBusy || loginKey) return;
    setLoginKey(`x:${id}`);
    try {
      await api.loginXAccount(id);
      toast.success("Browser login X dibuka.");
      setTimeout(() => loadAll(), 3000);
    } catch (err) {
      setLoginKey(null);
      toast.error(formatLoginError(err, "X"));
      loadAll();
    }
  };

  const handleToggleX = async (acc, nextActive) => {
    setXAccounts((prev) =>
      prev.map((item) => (item.id === acc.id ? { ...item, is_active: nextActive } : item)),
    );
    try {
      await api.toggleXAccount(acc.id, nextActive);
    } catch (err) {
      await loadAll();
      toast.error(err.message || "Gagal mengubah status akun X");
    }
  };

  const handleLogoutX = async (acc) => {
    if (automationBusy || loginKey) return;
    const ok = await confirm(`Keluar dari sesi X "${acc.name}"?`);
    if (!ok) return;
    try {
      await api.logoutXAccount(acc.id);
      await loadAll();
      toast.success("Akun X berhasil logout.");
    } catch (err) {
      toast.error(err.message || "Gagal logout X");
    }
  };

  const handleDeleteX = async (acc) => {
    if (loginKey) return;
    const ok = await confirm(`Hapus akun X "${acc.name}" beserta sesi browser?`);
    if (!ok) return;
    try {
      await api.deleteXAccount(acc.id);
      await loadAll();
      toast.success("Akun X dihapus.");
    } catch (err) {
      toast.error(err.message || "Gagal menghapus akun X");
    }
  };

  const showIg = platform === "both" || platform === "instagram";
  const showX = platform === "both" || platform === "x";
  const isSingle = platform === "instagram" || platform === "x";

  return (
    <div
      className={isSingle ? styles.singleWrap : styles.hubGrid}
      aria-label={
        platform === "instagram"
          ? "Akun Instagram"
          : platform === "x"
            ? "Akun X"
            : "Akun Instagram dan X"
      }
    >
      {showIg ? (
        <ChannelCard
          key="instagram"
          channelKey="instagram"
          label="Instagram"
          Icon={InstagramIcon}
          accounts={igAccounts}
          loading={igLoading}
          error={igError}
          showAccountType
          singleMode={isSingle}
          automationBusy={automationBusy}
          loginKey={loginKey}
          onReload={() => {
            setIgLoading(true);
            loadAll({ initial: true });
          }}
          onCreate={handleCreateIg}
          onToggle={handleToggleIg}
          onLogin={handleLoginIg}
          onLogout={handleLogoutIg}
          onDelete={handleDeleteIg}
        />
      ) : null}
      {showX ? (
        <ChannelCard
          key="x"
          channelKey="x"
          label="X"
          Icon={XIcon}
          accounts={xAccounts}
          loading={xLoading}
          error={xError}
          showAccountType={false}
          singleMode={isSingle}
          automationBusy={automationBusy}
          loginKey={loginKey}
          onReload={() => {
            setXLoading(true);
            loadAll({ initial: true });
          }}
          onCreate={handleCreateX}
          onToggle={handleToggleX}
          onLogin={handleLoginX}
          onLogout={handleLogoutX}
          onDelete={handleDeleteX}
        />
      ) : null}
    </div>
  );
}

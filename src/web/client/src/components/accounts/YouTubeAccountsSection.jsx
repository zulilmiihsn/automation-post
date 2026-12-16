import { useCallback, useEffect, useState } from "react";
import { AlertCircle, KeyRound, Loader2, Plus, RefreshCw } from "lucide-react";
import { api } from "../../services/api";
import { YouTubeIcon } from "../ui/BrandIcons";
import AccountItemCard from "./AccountItemCard";
import Modal from "../ui/Modal";
import { useToast } from "../ToastContext";
import { useConfirm } from "../ConfirmContext";
import styles from "../../pages/Accounts.module.css";

export default function YouTubeAccountsSection({ onCountsChange, onOpenApiSettings }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [accounts, setAccounts] = useState([]);
  const [apiStatus, setApiStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [connectingId, setConnectingId] = useState("");

  const [showAddModal, setShowAddModal] = useState(false);
  const [channelLabel, setChannelLabel] = useState("");
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoadError("");
    const [accRes, statusRes] = await Promise.allSettled([
      api.getYouTubeAccounts(),
      api.getYouTubeStatus(),
    ]);
    if (accRes.status === "fulfilled") {
      const list = Array.isArray(accRes.value) ? accRes.value : [];
      setAccounts(list);
      onCountsChange?.("youtube", {
        total: list.length,
        linked: list.filter((a) => a.linked).length,
      });
    } else {
      setLoadError(accRes.reason?.message || "Gagal memuat channel YouTube");
    }
    if (statusRes.status === "fulfilled") {
      setApiStatus(statusRes.value || null);
    }
    setLoading(false);
  }, [onCountsChange]);

  useEffect(() => {
    let active = true;
    Promise.allSettled([api.getYouTubeAccounts(), api.getYouTubeStatus()]).then(
      ([accRes, statusRes]) => {
        if (!active) return;
        if (accRes.status === "fulfilled") {
          const list = Array.isArray(accRes.value) ? accRes.value : [];
          setAccounts(list);
          onCountsChange?.("youtube", {
            total: list.length,
            linked: list.filter((a) => a.linked).length,
          });
        } else {
          setLoadError(accRes.reason?.message || "Gagal memuat channel YouTube");
        }
        if (statusRes.status === "fulfilled") {
          setApiStatus(statusRes.value || null);
        }
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, [onCountsChange]);

  useEffect(() => {
    const handleMessage = (event) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type !== "larisposting:youtube-oauth") return;
      setConnectingId("");
      if (event.data.ok) {
        toast?.success(event.data.message || "Channel YouTube terhubung");
      } else {
        toast?.error(event.data.message || "Gagal menghubungkan YouTube");
      }
      loadData();
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [loadData, toast]);

  const handleAddAccount = async (event) => {
    event.preventDefault();
    const trimmed = channelLabel.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      await api.createYouTubeAccount(trimmed);
      setChannelLabel("");
      setShowAddModal(false);
      toast?.success("Channel YouTube ditambahkan");
      await loadData();
    } catch (err) {
      toast?.error(err.message || "Gagal menambah channel YouTube");
    } finally {
      setSaving(false);
    }
  };

  const handleConnectOAuth = async (account) => {
    if (connectingId) return;
    setConnectingId(account.id);
    try {
      const data = await api.startYouTubeOAuth(account.id);
      if (!data?.authUrl) throw new Error("URL OAuth Google tidak tersedia.");
      const popup = window.open(
        data.authUrl,
        "larisposting_youtube_oauth",
        "width=560,height=680,noopener=no",
      );
      if (!popup) {
        setConnectingId("");
        toast?.error("Popup diblokir browser. Izinkan popup untuk localhost lalu coba lagi.");
      }
    } catch (err) {
      setConnectingId("");
      toast?.error(err.message || "Gagal memulai login Google YouTube");
    }
  };

  const handleToggle = async (account, nextActive) => {
    try {
      await api.toggleYouTubeAccount(account.id, nextActive);
      setAccounts((prev) =>
        prev.map((row) => (row.id === account.id ? { ...row, is_active: nextActive } : row)),
      );
    } catch (err) {
      toast?.error(err.message || "Gagal mengubah status channel");
    }
  };

  const handleLogout = async (account) => {
    const ok = await confirm(`Putuskan koneksi Google untuk "${account.name}"?`);
    if (!ok) return;
    try {
      await api.logoutYouTubeAccount(account.id);
      toast?.success("Koneksi YouTube diputus");
      await loadData();
    } catch (err) {
      toast?.error(err.message || "Gagal memutuskan koneksi");
    }
  };

  const handleDelete = async (account) => {
    const ok = await confirm(`Hapus channel YouTube "${account.name}"?`);
    if (!ok) return;
    try {
      await api.deleteYouTubeAccount(account.id);
      toast?.success("Channel YouTube dihapus");
      await loadData();
    } catch (err) {
      toast?.error(err.message || "Gagal menghapus channel");
    }
  };

  const linkedCount = accounts.filter((a) => a.linked).length;
  const isApiReady = Boolean(apiStatus?.configured);

  return (
    <section
      className={styles.threadsSection}
      aria-labelledby="youtube-accounts-title"
      aria-busy={loading}
    >
      <header className={styles.threadsHeader}>
        <div className={styles.threadsHeading}>
          <span className={styles.threadsMark} aria-hidden="true">
            <YouTubeIcon size={17} />
          </span>
          <h2 id="youtube-accounts-title" className={styles.title}>
            YouTube
          </h2>
          <span className={styles.count}>
            {loading ? "..." : `${linkedCount}/${accounts.length} terhubung`}
          </span>
        </div>
        <div className={styles.headerActions}>
          {!isApiReady && onOpenApiSettings ? (
            <button type="button" className="btn btn-outline" onClick={onOpenApiSettings}>
              <KeyRound size={14} aria-hidden="true" />
              Atur Google API Key
            </button>
          ) : null}
          <button className="btn btn-primary" type="button" onClick={() => setShowAddModal(true)}>
            <Plus size={15} />
            Tambah channel
          </button>
        </div>
      </header>

      {apiStatus && !isApiReady ? (
        <div className={styles.inlineWarning} role="status">
          <AlertCircle size={14} aria-hidden="true" />
          <span>
            YouTube Data API v3 belum dikonfigurasi. Isi <code>YOUTUBE_CLIENT_ID</code> &amp;{" "}
            <code>YOUTUBE_CLIENT_SECRET</code> di Pengaturan -&gt; Integrasi &amp; API (Redirect
            URI: <code>{apiStatus.redirectUri}</code>).
          </span>
        </div>
      ) : null}

      <Modal
        open={showAddModal}
        onClose={() => {
          if (saving) return;
          setShowAddModal(false);
        }}
        dismissible={!saving}
        size="sm"
        title="Tambah Channel YouTube"
        description="Beri label channel, lalu hubungkan lewat OAuth2 resmi Google tanpa browser bot."
        footer={
          <>
            <button
              type="button"
              className="btn btn-outline"
              disabled={saving}
              onClick={() => setShowAddModal(false)}
            >
              Batal
            </button>
            <button
              className="btn btn-primary"
              type="submit"
              form="youtube-add-account-form"
              disabled={saving || !channelLabel.trim()}
            >
              {saving ? <Loader2 size={15} className={styles.spin} /> : <Plus size={15} />}
              {saving ? "Menyimpan..." : "Simpan Channel"}
            </button>
          </>
        }
      >
        <form
          id="youtube-add-account-form"
          className={styles.modalForm}
          onSubmit={handleAddAccount}
        >
          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor="youtube-channel-name">
              Nama label channel
            </label>
            <input
              id="youtube-channel-name"
              className={styles.fieldInput}
              value={channelLabel}
              onChange={(e) => setChannelLabel(e.target.value)}
              placeholder="Contoh: Channel Review Produk"
              disabled={saving}
              autoFocus
            />
          </div>
        </form>
      </Modal>

      {loadError && accounts.length === 0 ? (
        <div className={styles.errorState} role="alert">
          <span>
            <strong>Channel YouTube tidak bisa dimuat.</strong> {loadError}
          </span>
          <button className="btn btn-outline" type="button" onClick={loadData}>
            <RefreshCw size={14} /> Coba lagi
          </button>
        </div>
      ) : loading ? (
        <div className={styles.skeletonList} aria-label="Memuat channel YouTube">
          <div className={styles.skeletonRow} />
          <div className={styles.skeletonRow} />
        </div>
      ) : accounts.length === 0 ? (
        <div className={styles.emptyState}>
          <span className={styles.emptyIcon} aria-hidden="true">
            <YouTubeIcon size={20} />
          </span>
          <h3 className={styles.emptyTitle}>Belum ada channel YouTube</h3>
          <button className="btn btn-primary" type="button" onClick={() => setShowAddModal(true)}>
            <Plus size={15} /> Tambah channel
          </button>
        </div>
      ) : (
        <div className={styles.accountList}>
          {accounts.map((acc) => {
            const isConnecting = connectingId === acc.id;
            const hasError = Boolean(acc.last_error);
            const status = isConnecting
              ? "pending"
              : hasError
                ? "error"
                : acc.linked
                  ? "linked"
                  : "unlinked";
            const statusLabel = isConnecting
              ? "Menghubungkan..."
              : hasError
                ? "Perlu ulang"
                : acc.linked
                  ? "Terhubung"
                  : "Belum terhubung";
            const subtitle = acc.linked
              ? acc.handle || acc.channel_id || "YouTube API aktif"
              : acc.last_error || "Klik Hubungkan Google untuk OAuth2 resmi";

            return (
              <AccountItemCard
                key={acc.id}
                name={acc.channel_title || acc.name}
                subtitle={subtitle}
                avatarSrc={acc.avatar_url || ""}
                AvatarIcon={YouTubeIcon}
                status={status}
                statusLabel={statusLabel}
                headerExtra={
                  <label className={styles.switchLabel} title="OFF = lewati channel ini">
                    <input
                      type="checkbox"
                      className="switch"
                      checked={acc.is_active !== false}
                      onChange={(e) => handleToggle(acc, e.target.checked)}
                      aria-label={`Aktifkan ${acc.name}`}
                    />
                  </label>
                }
                loginLabel={
                  isConnecting
                    ? "Menunggu Google..."
                    : acc.linked
                      ? "Hubungkan Ulang"
                      : "Hubungkan Google"
                }
                loginBusy={isConnecting}
                loginDisabled={Boolean(connectingId) || !isApiReady}
                loginPrimary={!acc.linked}
                onLogin={() => handleConnectOAuth(acc)}
                onLogout={acc.linked ? () => handleLogout(acc) : null}
                onDelete={() => handleDelete(acc)}
                deleteAriaLabel={`Hapus channel ${acc.name}`}
              />
            );
          })}
        </div>
      )}
    </section>
  );
}

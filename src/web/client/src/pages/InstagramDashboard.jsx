import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  BarChart3,
  Calendar,
  CheckCircle2,
  LogIn,
  MessageSquare,
  Plus,
  Trash2,
} from "lucide-react";
import { api } from "../services/api";
import { InstagramIcon } from "../components/ui/BrandIcons";
import InstagramPublishPanel from "../components/instagram/InstagramPublishPanel";
import InstagramDmPanel from "../components/instagram/InstagramDmPanel";
import InstagramAnalyticsPanel from "../components/instagram/InstagramAnalyticsPanel";
import styles from "./InstagramDashboard.module.css";

const EMPTY_ANALYTICS = { totals: { likes: 0, comments: 0 }, posts: [], dm: [], metrics: [] };
const INITIAL_DATA = {
  accounts: [],
  listings: [],
  posts: [],
  schedules: [],
  threads: [],
  analytics: EMPTY_ANALYTICS,
};
const TABS = [
  { id: "publish", label: "Posting", Icon: Calendar },
  { id: "dm", label: "DM", Icon: MessageSquare },
  { id: "analytics", label: "Metrik", Icon: BarChart3 },
];

export default function InstagramDashboard({ automation }) {
  const [tab, setTab] = useState("publish");
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(INITIAL_DATA);
  const [accountId, setAccountId] = useState("");
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState("personal");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const unavailable = !automation?.ready || Boolean(automation?.status?.isAnyRunning);
  const activeAccount = data.accounts.find((item) => item.id === accountId) || null;

  const refresh = useCallback(async () => {
    try {
      const [accountRows, listingRows, postRows, threadRows, analyticsRows] = await Promise.all([
        api.getInstagramAccounts(),
        api.getListings(),
        api.getInstagramPosts(),
        api.getInstagramThreads(),
        api.getInstagramAnalytics(),
      ]);
      const accounts = Array.isArray(accountRows) ? accountRows : [];
      const selected =
        (accounts.some((item) => item.id === accountId) ? accountId : "") ||
        accounts.find((item) => item.linked)?.id ||
        accounts[0]?.id ||
        "";
      const scheduleRows = selected ? await api.getInstagramSchedules(selected) : [];
      setData({
        accounts,
        listings: Array.isArray(listingRows) ? listingRows : [],
        posts: Array.isArray(postRows) ? postRows : [],
        schedules: Array.isArray(scheduleRows) ? scheduleRows : [],
        threads: Array.isArray(threadRows) ? threadRows : [],
        analytics: analyticsRows || EMPTY_ANALYTICS,
      });
      setAccountId(selected);
    } catch (loadError) {
      setError(loadError.message || "Gagal memuat data Instagram.");
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    const timer = setTimeout(refresh, 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  async function run(action, message, { refreshAfter = true } = {}) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await action();
      if (message) {
        const text = typeof message === "function" ? message(result) : message;
        if (text) setNotice(text);
      }
      if (refreshAfter) await refresh();
      return true;
    } catch (actionError) {
      setError(actionError.message || "Operasi Instagram gagal.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleAddAccount() {
    const ok = await run(
      () => api.createInstagramAccount({ name: newName.trim(), accountType: newType }),
      "Akun ditambah.",
    );
    if (ok) setNewName("");
  }

  const shared = { busy, unavailable, run, styles };

  return (
    <section aria-labelledby="instagram-title" className={styles.page}>
      <header className={styles.heading}>
        <div>
          <div className={styles.titleRow}>
            <span className={styles.titleMark}>
              <InstagramIcon size={16} />
            </span>
            <h2 id="instagram-title">Instagram</h2>
          </div>
          <p>Posting, jadwal, DM, dan metrik lokal.</p>
        </div>

        <div className={styles.tabs} role="group" aria-label="Bagian Instagram">
          {TABS.map(({ id, label, Icon }) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
              <Icon size={14} aria-hidden="true" /> {label}
            </button>
          ))}
        </div>
      </header>

      <div className={styles.accountBar}>
        <strong>Akun</strong>
        {data.accounts.length === 0 && !loading && (
          <small className={styles.mutedInline}>Kosong</small>
        )}
        {data.accounts.map((account) => (
          <span
            key={account.id}
            className={styles.accountChip}
            data-linked={account.linked || undefined}
            data-selected={account.id === accountId || undefined}
          >
            <span className={styles.statusDot} data-linked={account.linked || undefined} />
            <button
              type="button"
              className={styles.accountSelectBtn}
              onClick={() => setAccountId(account.id)}
            >
              {account.name}
            </button>
            <small>
              {account.linked ? `@${account.username || "terhubung"}` : account.account_type}
            </small>
            <button
              type="button"
              disabled={busy || unavailable}
              onClick={() =>
                run(() => api.loginInstagramAccount(account.id), "Browser login dibuka.")
              }
            >
              <LogIn size={12} aria-hidden="true" /> Login
            </button>
            <button
              type="button"
              className={styles.dangerBtn}
              disabled={busy}
              onClick={() => run(() => api.deleteInstagramAccount(account.id), "Akun dihapus.")}
            >
              <Trash2 size={12} aria-hidden="true" /> Hapus
            </button>
          </span>
        ))}

        <div className={styles.addAccount}>
          <input
            aria-label="Nama akun Instagram"
            placeholder="Akun baru"
            value={newName}
            maxLength={100}
            onChange={(event) => setNewName(event.target.value)}
          />
          <select
            aria-label="Tipe akun"
            value={newType}
            onChange={(event) => setNewType(event.target.value)}
          >
            <option value="personal">Personal</option>
            <option value="business">Business</option>
          </select>
          <button type="button" disabled={busy || !newName.trim()} onClick={handleAddAccount}>
            <Plus size={14} aria-hidden="true" /> Tambah
          </button>
        </div>
      </div>

      {notice && (
        <p className={styles.notice} role="status">
          <CheckCircle2 size={15} aria-hidden="true" />
          <span>{notice}</span>
        </p>
      )}
      {error && (
        <p role="alert" className={styles.errorLine}>
          <AlertCircle size={15} aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}

      {loading && (
        <div className={styles.card} aria-busy="true" aria-label="Memuat Instagram">
          <div className={styles.skeletonList}>
            <div className={styles.skeletonBar} />
            <div className={styles.skeletonBar} />
            <div className={styles.skeletonBar} />
          </div>
        </div>
      )}

      {!loading && tab === "publish" && (
        <InstagramPublishPanel
          accounts={data.accounts}
          accountId={accountId}
          onSelectAccount={setAccountId}
          activeAccount={activeAccount}
          listings={data.listings}
          posts={data.posts}
          schedules={data.schedules}
          {...shared}
        />
      )}

      {!loading && tab === "dm" && (
        <InstagramDmPanel accountId={accountId} threads={data.threads} {...shared} />
      )}

      {!loading && tab === "analytics" && (
        <InstagramAnalyticsPanel
          analytics={data.analytics}
          posts={data.posts}
          threads={data.threads}
          {...shared}
        />
      )}
    </section>
  );
}

import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  BarChart3,
  Calendar,
  CheckCircle2,
  MessageSquare,
} from "lucide-react";
import { api } from "../services/api";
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

function resolveVisibleTabs(tabs, allowedTabs) {
  return Array.isArray(allowedTabs) && allowedTabs.length > 0
    ? tabs.filter((item) => allowedTabs.includes(item.id))
    : tabs;
}

function resolveInitialTab(tabs, allowedTabs, initialTab, fallback) {
  const visible = resolveVisibleTabs(tabs, allowedTabs);
  return visible.some((item) => item.id === initialTab) ? initialTab : visible[0]?.id || fallback;
}

export default function InstagramDashboard({
  automation,
  onManageAccounts,
  initialTab = "publish",
  allowedTabs = null,
}) {
  const [tab, setTab] = useState(() => resolveInitialTab(TABS, allowedTabs, initialTab, "publish"));
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(INITIAL_DATA);
  const [accountId, setAccountId] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const unavailable = !automation?.ready || Boolean(automation?.status?.isAnyRunning);
  const activeAccount = data.accounts.find((item) => item.id === accountId) || null;
  const hasLinkedAccount = data.accounts.some((item) => item.linked);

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

  const visibleTabs = resolveVisibleTabs(TABS, allowedTabs);
  const shared = { busy, unavailable, run, styles };

  return (
    <section aria-label="Instagram" className={styles.page}>
      <div className={styles.toolbar}>
        {visibleTabs.length > 1 && (
          <div className={styles.tabs} role="group" aria-label="Bagian Instagram">
            {visibleTabs.map(({ id, label, Icon }) => (
              <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
                <Icon size={14} aria-hidden="true" /> {label}
              </button>
            ))}
          </div>
        )}

        <div className={styles.toolbarRight}>
          {data.accounts.length > 0 && (
            <div className={styles.accountPicker}>
              <span
                className={styles.statusDot}
                data-linked={activeAccount?.linked || undefined}
                aria-hidden="true"
              />
              <select
                className={styles.accountSelect}
                aria-label="Pilih akun Instagram"
                value={accountId}
                onChange={(event) => setAccountId(event.target.value)}
              >
                {data.accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name} (
                    {account.linked ? `@${account.username || "terhubung"}` : "Belum login"})
                  </option>
                ))}
              </select>
            </div>
          )}

          {onManageAccounts && (
            <button type="button" className={styles.manageBtn} onClick={onManageAccounts}>
              Kelola Akun <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {!loading && !hasLinkedAccount && (
        <div className={styles.emptyAccountBar} role="status">
          <span>
            {data.accounts.length === 0
              ? "Belum ada akun Instagram terdaftar."
              : "Belum ada akun Instagram yang terhubung."}
          </span>
          {onManageAccounts && (
            <button type="button" className={styles.primary} onClick={onManageAccounts}>
              Buka Akun <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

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

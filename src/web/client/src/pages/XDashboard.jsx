import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  MessageSquare,
  Search,
} from "lucide-react";
import { api } from "../services/api";
import XPublishPanel from "../components/x/XPublishPanel";
import XSearchPanel from "../components/x/XSearchPanel";
import XDmPanel from "../components/x/XDmPanel";
import styles from "./XDashboard.module.css";

const X_TABS = [
  { id: "publish", label: "Posting", Icon: Calendar },
  { id: "search", label: "Cari Pembeli", Icon: Search },
  { id: "dm", label: "DM", Icon: MessageSquare },
];

function resolveVisibleXTabs(allowedTabs) {
  return Array.isArray(allowedTabs) && allowedTabs.length > 0
    ? X_TABS.filter((item) => allowedTabs.includes(item.id))
    : X_TABS;
}

function resolveInitialXTab(allowedTabs, initialTab) {
  const visible = resolveVisibleXTabs(allowedTabs);
  return visible.some((item) => item.id === initialTab) ? initialTab : visible[0]?.id || "publish";
}

export default function XDashboard({
  automation,
  onManageAccounts,
  initialTab = "publish",
  allowedTabs = null,
  scopedListings = null,
}) {
  const [tab, setTab] = useState(() => resolveInitialXTab(allowedTabs, initialTab));
  const [loading, setLoading] = useState(true);
  const [accounts, setAccounts] = useState([]);
  const [listings, setListings] = useState([]);
  const [accountId, setAccountId] = useState("");
  const [posts, setPosts] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [searches, setSearches] = useState([]);
  const [replies, setReplies] = useState([]);
  const [dmAllAccounts, setDmAllAccounts] = useState(false);
  const [dmThreads, setDmThreads] = useState([]);
  const [dmResetSeq, setDmResetSeq] = useState(0);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const refreshSeqRef = useRef(0);

  const hasScopedListings = Array.isArray(scopedListings);
  const unavailable = !automation?.ready || Boolean(automation?.status?.isAnyRunning);
  const activeAccount = accounts.find((item) => item.id === accountId) || null;
  const hasLinkedAccount = accounts.some((item) => item.linked && item.is_active !== false);

  const refresh = useCallback(
    async (preferredAccountId = "") => {
      refreshSeqRef.current += 1;
      const seq = refreshSeqRef.current;
      try {
        const [accountRows, listingRows] = await Promise.all([
          api.getXAccounts(),
          hasScopedListings ? Promise.resolve([]) : api.getListings(),
        ]);
        if (refreshSeqRef.current !== seq) return;

        const safeAccounts = Array.isArray(accountRows) ? accountRows : [];
        const safeListings = Array.isArray(listingRows) ? listingRows : [];
        const nextAccountId =
          preferredAccountId ||
          (safeAccounts.some((item) => item.id === accountId) ? accountId : "") ||
          safeAccounts.find((item) => item.linked && item.is_active !== false)?.id ||
          "";
        const effectiveDmFilter = dmAllAccounts ? "" : nextAccountId;

        const [postRows, scheduleRows, searchRows, replyRows, threadRows] = await Promise.all([
          api.getXPosts(nextAccountId || undefined),
          nextAccountId ? api.getXSchedules(nextAccountId) : Promise.resolve([]),
          api.getXSearches(nextAccountId || undefined),
          api.getXReplies(nextAccountId || undefined),
          api.getXDmThreads(effectiveDmFilter || undefined),
        ]);
        if (refreshSeqRef.current !== seq) return;

        setAccounts(safeAccounts);
        setListings(safeListings);
        setAccountId(nextAccountId);
        setPosts(Array.isArray(postRows) ? postRows : []);
        setSchedules(Array.isArray(scheduleRows) ? scheduleRows : []);
        setSearches(Array.isArray(searchRows) ? searchRows : []);
        setReplies(Array.isArray(replyRows) ? replyRows : []);
        setDmThreads(Array.isArray(threadRows) ? threadRows : []);
      } catch (loadError) {
        if (refreshSeqRef.current === seq) {
          setError(loadError.message || "Gagal memuat data X.");
        }
      } finally {
        if (refreshSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [accountId, dmAllAccounts, hasScopedListings],
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      refresh();
    }, 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  async function runAction(action, buildNotice, options = {}) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await action();
      if (buildNotice) {
        const message = buildNotice(result);
        if (message) setNotice(message);
      }
      if (options.refresh !== false) {
        await refresh(options.nextAccountId || "");
      }
      return result;
    } catch (actionError) {
      setError(actionError.message || "Operasi X gagal.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  function handleSelectAccount(nextId) {
    setAccountId(nextId);
    setDmResetSeq((seq) => seq + 1);
  }

  const visibleListings = Array.isArray(scopedListings) ? scopedListings : listings;
  const visibleTabs = resolveVisibleXTabs(allowedTabs);

  return (
    <section aria-label="X" className={styles.page}>
      <div className={styles.toolbar}>
        {visibleTabs.length > 1 && (
          <div className={styles.tabs} role="group" aria-label="Bagian X">
            {visibleTabs.map(({ id, label, Icon }) => (
              <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
                <Icon size={14} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        )}

        <div className={visibleTabs.length > 1 ? styles.toolbarRight : undefined}>
          {accounts.length > 0 && (
            <div className={styles.accountPicker}>
              <span
                className={styles.statusDot}
                data-linked={activeAccount?.linked || undefined}
                aria-hidden="true"
              />
              <select
                className={styles.accountSelect}
                aria-label="Pilih akun X"
                value={accountId}
                onChange={(event) => handleSelectAccount(event.target.value)}
              >
                {!accountId && <option value="">Pilih akun aktif</option>}
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name} (
                    {!account.linked
                      ? "Belum login"
                      : account.is_active === false
                        ? "Nonaktif"
                        : `@${account.username || "terhubung"}`}
                    )
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {!loading && !hasLinkedAccount && (
        <div className={styles.emptyAccountBar} role="status">
          <span>
            {accounts.length === 0
              ? "Belum ada akun X. Tambah dulu di tab Akun."
              : "Akun X belum login. Login dulu di tab Akun."}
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
        <p className={styles.errorLine} role="alert">
          <AlertCircle size={15} aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}

      {loading ? (
        <div className={styles.card} aria-busy="true" aria-label="Memuat ruang kerja X">
          <div className={styles.skeletonList}>
            <div className={styles.skeletonBar} />
            <div className={styles.skeletonBar} />
            <div className={styles.skeletonBar} />
          </div>
        </div>
      ) : null}

      {!loading && tab === "publish" && (
        <XPublishPanel
          accountId={accountId}
          activeAccount={activeAccount}
          listings={visibleListings}
          posts={posts}
          schedules={schedules}
          busy={busy}
          unavailable={unavailable}
          runAction={runAction}
          styles={styles}
        />
      )}

      {!loading && tab === "search" && (
        <XSearchPanel
          accountId={accountId}
          activeAccount={activeAccount}
          searches={searches}
          replies={replies}
          busy={busy}
          unavailable={unavailable}
          runAction={runAction}
          styles={styles}
        />
      )}

      {!loading && tab === "dm" && (
        <XDmPanel
          key={dmResetSeq}
          accountId={accountId}
          activeAccount={activeAccount}
          dmAllAccounts={dmAllAccounts}
          onToggleAllAccounts={setDmAllAccounts}
          dmThreads={dmThreads}
          busy={busy}
          unavailable={unavailable}
          runAction={runAction}
          onError={setError}
          styles={styles}
        />
      )}
    </section>
  );
}

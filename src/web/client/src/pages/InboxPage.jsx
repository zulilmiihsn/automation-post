import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, RefreshCw, Users } from "lucide-react";
import { api } from "../services/api";
import { useAutomationStatus } from "../hooks/useAutomationStatus";
import { FacebookIcon, InstagramIcon, ThreadsIcon, XIcon } from "../components/ui/BrandIcons";
import ThreadsDmPanel from "../components/threads/ThreadsDmPanel";
import ChatDashboard from "./ChatDashboard";
import InstagramDmPanel from "../components/instagram/InstagramDmPanel";
import XDmPanel from "../components/x/XDmPanel";
import styles from "./InboxPage.module.css";

const CHANNELS = [
  { id: "threads", label: "Threads", Icon: ThreadsIcon },
  { id: "facebook", label: "Facebook", Icon: FacebookIcon },
  { id: "instagram", label: "Instagram", Icon: InstagramIcon },
  { id: "x", label: "X", Icon: XIcon },
];

function InboxSkeleton({ label }) {
  return (
    <div className={styles.dmGrid} aria-busy="true" aria-label={label}>
      <div className={styles.card}>
        <div className={styles.skeletonList}>
          <div className={styles.skeletonBar} />
          <div className={styles.skeletonBar} />
          <div className={styles.skeletonBar} />
        </div>
      </div>
      <div className={styles.card}>
        <div className={styles.skeletonList}>
          <div className={styles.skeletonBar} />
          <div className={styles.skeletonTall} />
        </div>
      </div>
    </div>
  );
}

function NoLinkedAccountState({ Icon, platformLabel, hasUnlinkedAccounts, onManageAccounts }) {
  return (
    <div className={styles.emptyState}>
      <span className={styles.emptyIcon}>
        <Icon size={18} />
      </span>
      <p className={styles.emptyTitle}>
        {hasUnlinkedAccounts
          ? `Akun ${platformLabel} belum login`
          : `Belum ada akun ${platformLabel} terhubung`}
      </p>
      <p className={styles.emptyHint}>
        {hasUnlinkedAccounts
          ? `Login akun ${platformLabel} terlebih dahulu untuk sinkron dan balas DM.`
          : `Tambahkan dan login akun ${platformLabel} di halaman Akun untuk membuka inbox.`}
      </p>
      {onManageAccounts && (
        <div className={styles.emptyActions}>
          <button type="button" className={styles.primary} onClick={onManageAccounts}>
            <Users size={14} aria-hidden="true" /> Buka Akun
          </button>
        </div>
      )}
    </div>
  );
}

function InstagramInboxTab({ unavailable, onManageAccounts }) {
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState("");
  const [threads, setThreads] = useState([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const reqSeqRef = useRef(0);
  const accountIdRef = useRef("");

  useEffect(() => {
    accountIdRef.current = accountId;
  }, [accountId]);

  const loadData = useCallback(async (preferredAccountId = "") => {
    reqSeqRef.current += 1;
    const seq = reqSeqRef.current;
    try {
      const accountRows = await api.getInstagramAccounts();
      if (reqSeqRef.current !== seq) return;
      const safeAccounts = Array.isArray(accountRows) ? accountRows : [];
      const currentId = accountIdRef.current;
      const nextAccountId =
        preferredAccountId ||
        (safeAccounts.some((item) => item.id === currentId) ? currentId : "") ||
        safeAccounts.find((item) => item.linked)?.id ||
        safeAccounts[0]?.id ||
        "";

      const threadRows = await api.getInstagramThreads(nextAccountId || undefined);
      if (reqSeqRef.current !== seq) return;

      setAccounts(safeAccounts);
      setAccountId(nextAccountId);
      setThreads(Array.isArray(threadRows) ? threadRows : []);
      setLoadFailed(false);
      setError("");
    } catch (loadError) {
      if (reqSeqRef.current === seq) {
        setLoadFailed(true);
        setError(loadError.message || "Gagal memuat inbox Instagram.");
      }
    } finally {
      if (reqSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadData();
    }, 0);
    return () => {
      clearTimeout(timer);
      reqSeqRef.current += 1;
    };
  }, [loadData]);

  const run = useCallback(
    async (action, message, { refreshAfter = true } = {}) => {
      setBusy(true);
      setError("");
      setNotice("");
      try {
        const result = await action();
        if (message) {
          const text = typeof message === "function" ? message(result) : message;
          if (text) setNotice(text);
        }
        if (refreshAfter) {
          await loadData(accountIdRef.current);
        }
        return true;
      } catch (actionError) {
        setError(actionError.message || "Operasi DM Instagram gagal.");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [loadData],
  );

  function handleAccountChange(nextId) {
    accountIdRef.current = nextId;
    setAccountId(nextId);
    setError("");
    setNotice("");
    setLoading(true);
    loadData(nextId);
  }

  const linkedAccounts = accounts.filter((item) => item.linked);
  const activeAccount = accounts.find((item) => item.id === accountId) || null;
  const dmUnavailable = unavailable || linkedAccounts.length === 0;

  return (
    <div className={styles.stack}>
      <div className={styles.accountBar}>
        <div className={styles.accountSelectGroup}>
          <span className={styles.accountLabel}>
            <span className={styles.statusDot} data-linked={activeAccount?.linked || undefined} />
            Akun Instagram
          </span>
          {accounts.length > 0 ? (
            <select
              aria-label="Pilih akun Instagram"
              className={styles.accountSelect}
              value={accountId}
              disabled={busy}
              onChange={(event) => handleAccountChange(event.target.value)}
            >
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.username ? `@${account.username}` : account.name}
                  {account.linked ? "" : " (Belum login)"}
                </option>
              ))}
            </select>
          ) : (
            !loading &&
            !loadFailed &&
            (onManageAccounts ? (
              <button type="button" onClick={onManageAccounts}>
                <Users size={14} aria-hidden="true" /> Kelola akun
              </button>
            ) : (
              <span className={styles.statusPill} data-tone="warn">
                Belum ada akun
              </span>
            ))
          )}
        </div>

        <div className={styles.row}>
          <button
            type="button"
            disabled={busy || loading}
            onClick={() => {
              setLoading(true);
              loadData(accountId);
            }}
          >
            <RefreshCw size={14} aria-hidden="true" /> Muat ulang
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
        <div className={styles.errorLine} role="alert">
          <AlertCircle size={15} aria-hidden="true" />
          <span>{error}</span>
          {loadFailed && (
            <button
              type="button"
              className={styles.bannerAction}
              disabled={busy || loading}
              onClick={() => {
                setLoading(true);
                loadData(accountId);
              }}
            >
              <RefreshCw size={13} aria-hidden="true" /> Coba lagi
            </button>
          )}
        </div>
      )}

      {loading ? (
        <InboxSkeleton label="Memuat DM Instagram" />
      ) : loadFailed &&
        accounts.length === 0 &&
        threads.length === 0 ? null : linkedAccounts.length === 0 && threads.length === 0 ? (
        <NoLinkedAccountState
          Icon={InstagramIcon}
          platformLabel="Instagram"
          hasUnlinkedAccounts={accounts.length > 0}
          onManageAccounts={onManageAccounts}
        />
      ) : (
        <>
          {linkedAccounts.length === 0 && (
            <div className={styles.warnBanner} role="status">
              <AlertCircle size={15} aria-hidden="true" />
              <span>Belum ada akun Instagram login. Sinkron dan kirim dinonaktifkan.</span>
              {onManageAccounts && (
                <button type="button" className={styles.bannerAction} onClick={onManageAccounts}>
                  Buka Akun
                </button>
              )}
            </div>
          )}
          <InstagramDmPanel
            key={accountId || "all"}
            accountId={accountId}
            threads={threads}
            busy={busy}
            unavailable={dmUnavailable}
            run={run}
            styles={styles}
          />
        </>
      )}
    </div>
  );
}

function XInboxTab({ unavailable, onManageAccounts }) {
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState("");
  const [dmAllAccounts, setDmAllAccounts] = useState(false);
  const [dmThreads, setDmThreads] = useState([]);
  const [dmResetSeq, setDmResetSeq] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const reqSeqRef = useRef(0);
  const accountIdRef = useRef("");
  const allAccountsRef = useRef(false);

  useEffect(() => {
    accountIdRef.current = accountId;
  }, [accountId]);

  useEffect(() => {
    allAccountsRef.current = dmAllAccounts;
  }, [dmAllAccounts]);

  const loadData = useCallback(async ({ preferredAccountId = "", allAccounts } = {}) => {
    reqSeqRef.current += 1;
    const seq = reqSeqRef.current;
    const useAll = typeof allAccounts === "boolean" ? allAccounts : allAccountsRef.current;
    try {
      const accountRows = await api.getXAccounts();
      if (reqSeqRef.current !== seq) return;
      const safeAccounts = Array.isArray(accountRows) ? accountRows : [];
      const currentId = accountIdRef.current;
      const nextAccountId =
        preferredAccountId ||
        (safeAccounts.some((item) => item.id === currentId) ? currentId : "") ||
        safeAccounts.find((item) => item.linked)?.id ||
        safeAccounts[0]?.id ||
        "";

      const effectiveFilter = useAll ? undefined : nextAccountId || undefined;
      const threadRows = await api.getXDmThreads(effectiveFilter);
      if (reqSeqRef.current !== seq) return;

      setAccounts(safeAccounts);
      setAccountId(nextAccountId);
      setDmThreads(Array.isArray(threadRows) ? threadRows : []);
      setLoadFailed(false);
      setError("");
    } catch (loadError) {
      if (reqSeqRef.current === seq) {
        setLoadFailed(true);
        setError(loadError.message || "Gagal memuat inbox X.");
      }
    } finally {
      if (reqSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadData();
    }, 0);
    return () => {
      clearTimeout(timer);
      reqSeqRef.current += 1;
    };
  }, [loadData]);

  const runAction = useCallback(
    async (action, buildNotice, options = {}) => {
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
          await loadData({
            preferredAccountId: options.nextAccountId || accountIdRef.current,
            allAccounts: allAccountsRef.current,
          });
        }
        return result;
      } catch (actionError) {
        setError(actionError.message || "Operasi DM X gagal.");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [loadData],
  );

  function handleSelectAccount(nextId) {
    accountIdRef.current = nextId;
    allAccountsRef.current = false;
    setAccountId(nextId);
    setDmAllAccounts(false);
    setDmResetSeq((seq) => seq + 1);
    setError("");
    setNotice("");
    setLoading(true);
    loadData({ preferredAccountId: nextId, allAccounts: false });
  }

  function handleToggleAllAccounts(nextAll) {
    const boolVal = Boolean(nextAll);
    allAccountsRef.current = boolVal;
    setDmAllAccounts(boolVal);
    setDmResetSeq((seq) => seq + 1);
    setError("");
    setNotice("");
    setLoading(true);
    loadData({ preferredAccountId: accountIdRef.current, allAccounts: boolVal });
  }

  const linkedAccounts = accounts.filter((item) => item.linked);
  const activeAccount = accounts.find((item) => item.id === accountId) || null;
  const dmUnavailable = unavailable || linkedAccounts.length === 0;

  return (
    <div className={styles.stack}>
      <div className={styles.accountBar}>
        <div className={styles.accountSelectGroup}>
          <span className={styles.accountLabel}>
            <span
              className={styles.statusDot}
              data-linked={
                (dmAllAccounts ? linkedAccounts.length > 0 : activeAccount?.linked) || undefined
              }
            />
            Akun X
          </span>

          {accounts.length > 0 ? (
            <>
              <select
                aria-label="Pilih akun X"
                className={styles.accountSelect}
                value={accountId}
                disabled={busy || dmAllAccounts}
                onChange={(event) => handleSelectAccount(event.target.value)}
              >
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.username ? `@${account.username}` : account.name}
                    {account.linked ? "" : " (Belum login)"}
                  </option>
                ))}
              </select>

              <div className={styles.scopePills} role="group" aria-label="Cakupan DM X">
                <button
                  type="button"
                  className={styles.scopeBtn}
                  aria-pressed={!dmAllAccounts}
                  disabled={busy}
                  onClick={() => {
                    if (dmAllAccounts) handleToggleAllAccounts(false);
                  }}
                >
                  Akun aktif
                </button>
                <button
                  type="button"
                  className={styles.scopeBtn}
                  aria-pressed={dmAllAccounts}
                  disabled={busy}
                  onClick={() => {
                    if (!dmAllAccounts) handleToggleAllAccounts(true);
                  }}
                >
                  Semua akun
                </button>
              </div>
            </>
          ) : (
            !loading &&
            !loadFailed &&
            (onManageAccounts ? (
              <button type="button" onClick={onManageAccounts}>
                <Users size={14} aria-hidden="true" /> Kelola akun
              </button>
            ) : (
              <span className={styles.statusPill} data-tone="warn">
                Belum ada akun
              </span>
            ))
          )}
        </div>

        <div className={styles.row}>
          <button
            type="button"
            disabled={busy || loading}
            onClick={() => {
              setLoading(true);
              loadData({ preferredAccountId: accountId, allAccounts: dmAllAccounts });
            }}
          >
            <RefreshCw size={14} aria-hidden="true" /> Muat ulang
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
        <div className={styles.errorLine} role="alert">
          <AlertCircle size={15} aria-hidden="true" />
          <span>{error}</span>
          {loadFailed && (
            <button
              type="button"
              className={styles.bannerAction}
              disabled={busy || loading}
              onClick={() => {
                setLoading(true);
                loadData({ preferredAccountId: accountId, allAccounts: dmAllAccounts });
              }}
            >
              <RefreshCw size={13} aria-hidden="true" /> Coba lagi
            </button>
          )}
        </div>
      )}

      {loading ? (
        <InboxSkeleton label="Memuat DM X" />
      ) : loadFailed &&
        accounts.length === 0 &&
        dmThreads.length === 0 ? null : linkedAccounts.length === 0 && dmThreads.length === 0 ? (
        <NoLinkedAccountState
          Icon={XIcon}
          platformLabel="X"
          hasUnlinkedAccounts={accounts.length > 0}
          onManageAccounts={onManageAccounts}
        />
      ) : (
        <>
          {linkedAccounts.length === 0 && (
            <div className={styles.warnBanner} role="status">
              <AlertCircle size={15} aria-hidden="true" />
              <span>Belum ada akun X login. Sinkron dan kirim dinonaktifkan.</span>
              {onManageAccounts && (
                <button type="button" className={styles.bannerAction} onClick={onManageAccounts}>
                  Buka Akun
                </button>
              )}
            </div>
          )}
          <XDmPanel
            key={dmResetSeq}
            accountId={accountId}
            activeAccount={activeAccount}
            dmAllAccounts={dmAllAccounts}
            onToggleAllAccounts={handleToggleAllAccounts}
            dmThreads={dmThreads}
            busy={busy}
            unavailable={dmUnavailable}
            runAction={runAction}
            onError={setError}
            styles={styles}
          />
        </>
      )}
    </div>
  );
}

function InboxContent({ automation, onManageAccounts }) {
  const [channel, setChannel] = useState("threads");
  const unavailable = !automation?.ready || Boolean(automation?.status?.isAnyRunning);

  return (
    <section className={styles.page} aria-label="Inbox terpadu 4 kanal">
      <div className={styles.channelBar}>
        <div className={styles.channelTabs} role="tablist" aria-label="Kanal Inbox">
          {CHANNELS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`inbox-tab-${id}`}
              aria-selected={channel === id}
              aria-controls={`inbox-panel-${id}`}
              className={styles.channelTab}
              onClick={() => setChannel(id)}
            >
              <Icon size={15} />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className={styles.channelMeta}>
          {automation?.status?.isAnyRunning && (
            <span className={styles.queueBadge} role="status">
              Antrean aktif
            </span>
          )}
          {onManageAccounts && (
            <button type="button" className={styles.manageBtn} onClick={onManageAccounts}>
              <Users size={14} aria-hidden="true" /> Kelola akun
            </button>
          )}
        </div>
      </div>

      {automation?.error && (
        <div className={styles.errorLine} role="alert">
          <AlertCircle size={15} aria-hidden="true" />
          <span>{automation.error}</span>
          {automation.refresh && (
            <button type="button" className={styles.bannerAction} onClick={automation.refresh}>
              <RefreshCw size={13} aria-hidden="true" /> Coba lagi
            </button>
          )}
        </div>
      )}

      <div
        id={`inbox-panel-${channel}`}
        role="tabpanel"
        aria-labelledby={`inbox-tab-${channel}`}
        className={styles.pane}
      >
        {channel === "threads" && <ThreadsDmPanel disabled={unavailable} />}
        {channel === "facebook" && <ChatDashboard />}
        {channel === "instagram" && (
          <InstagramInboxTab unavailable={unavailable} onManageAccounts={onManageAccounts} />
        )}
        {channel === "x" && (
          <XInboxTab unavailable={unavailable} onManageAccounts={onManageAccounts} />
        )}
      </div>
    </section>
  );
}

function AutomationFallbackInbox({ onManageAccounts }) {
  const automation = useAutomationStatus();
  return <InboxContent automation={automation} onManageAccounts={onManageAccounts} />;
}

export default function InboxPage({ automation, onManageAccounts }) {
  if (!automation) {
    return <AutomationFallbackInbox onManageAccounts={onManageAccounts} />;
  }
  return <InboxContent automation={automation} onManageAccounts={onManageAccounts} />;
}

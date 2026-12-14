import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  LogIn,
  MessageSquare,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { api } from "../services/api";
import { XIcon } from "../components/ui/BrandIcons";
import XPublishPanel from "../components/x/XPublishPanel";
import XSearchPanel from "../components/x/XSearchPanel";
import XDmPanel from "../components/x/XDmPanel";
import styles from "./XDashboard.module.css";

export default function XDashboard({ automation }) {
  const [tab, setTab] = useState("publish");
  const [loading, setLoading] = useState(true);
  const [accounts, setAccounts] = useState([]);
  const [listings, setListings] = useState([]);
  const [accountId, setAccountId] = useState("");
  const [newName, setNewName] = useState("");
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

  const unavailable = !automation?.ready || Boolean(automation?.status?.isAnyRunning);
  const activeAccount = accounts.find((item) => item.id === accountId) || null;

  const refresh = useCallback(
    async (preferredAccountId = "") => {
      refreshSeqRef.current += 1;
      const seq = refreshSeqRef.current;
      try {
        const [accountRows, listingRows] = await Promise.all([
          api.getXAccounts(),
          api.getListings(),
        ]);
        if (refreshSeqRef.current !== seq) return;

        const safeAccounts = Array.isArray(accountRows) ? accountRows : [];
        const safeListings = Array.isArray(listingRows) ? listingRows : [];
        const nextAccountId =
          preferredAccountId ||
          (safeAccounts.some((item) => item.id === accountId) ? accountId : "") ||
          safeAccounts.find((item) => item.linked)?.id ||
          safeAccounts[0]?.id ||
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
    [accountId, dmAllAccounts],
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

  return (
    <section aria-labelledby="x-dashboard-title" className={styles.page}>
      <header className={styles.heading}>
        <div>
          <div className={styles.titleRow}>
            <span className={styles.titleMark}>
              <XIcon size={16} />
            </span>
            <h2 id="x-dashboard-title">Ruang kerja X</h2>
          </div>
          <p>
            Kelola posting listing 280 karakter, pencarian buyer dengan balasan terukur, dan kotak
            masuk DM lewat browser lokal.
          </p>
        </div>

        <div className={styles.tabs} role="group" aria-label="Bagian X">
          <button type="button" aria-pressed={tab === "publish"} onClick={() => setTab("publish")}>
            <Calendar size={14} aria-hidden="true" />
            Posting &amp; jadwal
          </button>
          <button type="button" aria-pressed={tab === "search"} onClick={() => setTab("search")}>
            <Search size={14} aria-hidden="true" />
            Cari buyer &amp; balas
          </button>
          <button type="button" aria-pressed={tab === "dm"} onClick={() => setTab("dm")}>
            <MessageSquare size={14} aria-hidden="true" />
            DM
          </button>
        </div>
      </header>

      <div className={styles.accountBar}>
        <strong>Akun X</strong>
        {accounts.length === 0 && !loading && (
          <small className={styles.threadPreview}>Belum ada akun X terdaftar.</small>
        )}
        {accounts.map((account) => (
          <span
            key={account.id}
            className={styles.accountChip}
            data-linked={account.linked || undefined}
            data-selected={account.id === accountId || undefined}
          >
            <button type="button" onClick={() => handleSelectAccount(account.id)}>
              {account.name}
            </button>
            <small>{account.linked ? `@${account.username || "terhubung"}` : "Belum login"}</small>
            <button
              type="button"
              disabled={busy || unavailable}
              onClick={() =>
                runAction(
                  () => api.loginXAccount(account.id),
                  () => "Browser login X dibuka. Selesaikan login manual lalu tunggu verifikasi.",
                )
              }
            >
              <LogIn size={12} aria-hidden="true" /> Login
            </button>
            <button
              type="button"
              className={styles.dangerBtn}
              disabled={busy || unavailable}
              onClick={() =>
                runAction(
                  () => api.deleteXAccount(account.id),
                  () => "Akun X dihapus.",
                )
              }
            >
              <Trash2 size={12} aria-hidden="true" /> Hapus
            </button>
          </span>
        ))}

        <div className={styles.addAccount}>
          <input
            aria-label="Nama akun X baru"
            placeholder="Nama akun X baru"
            value={newName}
            maxLength={100}
            onChange={(event) => setNewName(event.target.value)}
          />
          <button
            type="button"
            disabled={busy || !newName.trim()}
            onClick={async () => {
              const created = await runAction(
                () => api.createXAccount({ name: newName.trim() }),
                () => "Akun X ditambahkan. Login terlebih dahulu sebelum menjalankan otomasi.",
              );
              if (created) setNewName("");
            }}
          >
            <Plus size={14} aria-hidden="true" /> Tambah akun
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
          accounts={accounts}
          accountId={accountId}
          onSelectAccount={handleSelectAccount}
          activeAccount={activeAccount}
          listings={listings}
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

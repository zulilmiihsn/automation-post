import { Plus, ScanSearch, Package, ChevronDown, ShieldCheck } from "lucide-react";
import { useState, useEffect, useRef } from "react";
import ListingsEdit from "./ListingsEdit";
import ScrapeModal from "../components/ScrapeModal";
import CommentModal from "../components/CommentModal";
import UndoBar from "../components/UndoBar";
import WorkspaceCommandBar from "../components/workspace/WorkspaceCommandBar";
import WorkspaceListingCard from "../components/workspace/WorkspaceListingCard";
import WorkspaceBulkBar from "../components/workspace/WorkspaceBulkBar";
import { useListingFilter } from "../hooks/useListingFilter";
import { useTrashUndo } from "../hooks/useTrashUndo";
import { usePager, Pager } from "../hooks/usePager";
import { api } from "../services/api";
import listStyles from "./Listings.module.css";
import styles from "./Workspace.module.css";
import { useToast } from "../components/ToastContext";
import { useConfirm } from "../components/ConfirmContext";

const NEW_LISTING_TEMPLATE = {
  title: "",
  price: 0,
  photos: [],
  isActive: true,
  autoFeed: true,
  targetGroup: "berau",
  maxGroups: 20,
};

export default function Workspace({
  listings = [],
  accounts = [],
  groups = [],
  selectedGroupId = null,
  onManageWorkspaces,
  onRefresh,
  automation = null,
}) {
  const [editingItem, setEditingItem] = useState(null);
  const [scrapeUrl, setScrapeUrl] = useState("");
  const [showScrapeModal, setShowScrapeModal] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [isScraping, setIsScraping] = useState(false);
  const [scrapeLogs, setScrapeLogs] = useState([]);
  const [showFabMenu, setShowFabMenu] = useState(false);
  const [showRunMenu, setShowRunMenu] = useState(false);

  const toast = useToast();
  const confirm = useConfirm();
  const [photoHealth, setPhotoHealth] = useState(null);
  const { trash, doTrash, undo, dismiss } = useTrashUndo(onRefresh, toast);

  const [showCommentModal, setShowCommentModal] = useState(false);
  const [targetCommentUrl, setTargetCommentUrl] = useState("");
  const [commentAccountId, setCommentAccountId] = useState("");
  const scrapeTermRef = useRef(null);

  useEffect(() => {
    let alive = true;
    api
      .getPhotoHealth()
      .then((d) => {
        if (alive) setPhotoHealth(d);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const handleClickOutside = () => {
      setShowFabMenu(false);
      setShowRunMenu(false);
    };
    window.addEventListener("click", handleClickOutside);
    return () => window.removeEventListener("click", handleClickOutside);
  }, []);

  const activeGroup = selectedGroupId ? groups.find((g) => g.id === Number(selectedGroupId)) : null;
  const groupBase = activeGroup
    ? listings.filter((l) => activeGroup.listings.includes(l.id))
    : listings;
  const {
    query,
    setQuery,
    sort,
    setSort,
    result: filteredListings,
  } = useListingFilter(groupBase, "workspace");
  const {
    page,
    setPage,
    pages,
    total,
    slice: pageSlice,
  } = usePager(filteredListings, 24, "workspace");

  useEffect(() => {
    setPage(1);
  }, [query, sort, setPage]);

  const groupAccounts = activeGroup
    ? accounts.filter((a) => activeGroup.accounts.includes(a.id))
    : accounts;

  const activeAccountsCount = groupAccounts
    ? groupAccounts.filter((a) => a.isActive && a.linked).length
    : 0;
  const activeMpListingsCount = groupBase.filter(
    (l) => l.postMarketplace !== false && l.isActive !== false,
  ).length;
  const activeViralListingsCount = groupBase.filter(
    (l) => l.autoFeed === true && l.isActive !== false,
  ).length;

  useEffect(() => {
    if (scrapeTermRef.current) {
      scrapeTermRef.current.scrollTop = scrapeTermRef.current.scrollHeight;
    }
  }, [scrapeLogs]);

  const deleteListing = async (item) => {
    if (!item || !item.id) return;
    const photoCount = Array.isArray(item.photos) ? item.photos.length : 0;
    const ok = await confirm(
      `Pindahkan "${item.title || "produk ini"}" (${photoCount} foto) ke sampah? Masih bisa dibatalkan dalam 10 detik, foto tetap aman.`,
    );
    if (!ok) return;
    try {
      await doTrash([item.id], item.title || `ID ${item.id}`);
      setSelectedIds((prev) => prev.filter((x) => x !== item.id));
    } catch (err) {
      toast.error("Gagal menghapus produk: " + err.message);
    }
  };

  const deleteAllSelected = async () => {
    if (selectedIds.length === 0) return;
    if (
      !(await confirm(
        `Pindahkan ${selectedIds.length} produk terpilih ke sampah? Masih bisa dibatalkan dalam 10 detik.`,
      ))
    )
      return;
    try {
      const ids = [...selectedIds];
      await doTrash(ids, `${ids.length} produk`);
      setSelectedIds([]);
    } catch (err) {
      toast.error("Gagal hapus massal: " + err.message);
    }
  };

  const toggleSelect = (id) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const selectAll = () => {
    if (selectedIds.length === filteredListings.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredListings.map((l) => l.id));
    }
  };

  const bulkUpdateToggle = async (field, val) => {
    if (selectedIds.length === 0) return;
    try {
      await api.bulkUpdateListings(selectedIds, { [field]: val });
      toast.success(`Berhasil update ${selectedIds.length} produk`);
      onRefresh();
    } catch (err) {
      toast.error("Gagal update massal: " + err.message);
    }
  };

  const bulkUpdateLocation = async () => {
    if (selectedIds.length === 0) return;
    const loc = prompt("Ketik nama kota / lokasi jualan (contoh: Balikpapan, Samarinda):");
    if (!loc) return;
    try {
      await api.bulkUpdateListings(selectedIds, { location: loc });
      toast.success(`Lokasi ${selectedIds.length} produk diubah ke "${loc}"`);
      onRefresh();
    } catch (err) {
      toast.error("Gagal update lokasi: " + err.message);
    }
  };

  const startAutomation = async (mode, accountId = null, targetUrl = null) => {
    try {
      if (activeGroup) {
        await api.activateGroupExclusive(activeGroup.id);
        await new Promise((r) => setTimeout(r, 200));
      }

      const res = await fetch("/api/run-automation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, accountId, targetUrl, commentTargetUrl: targetUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      toast.success(data.message || `Otomasi ${mode} dimulai`);
      automation?.refresh?.();
      window.dispatchEvent(new Event("autopost:open-console"));
    } catch (err) {
      toast.error(`Gagal memulai: ${err.message}`);
    }
  };

  const stopAutomation = async (mode) => {
    try {
      const res = await fetch("/api/stop-automation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || data.message || "Gagal menghentikan");
      toast.success(data.message || "Otomasi dihentikan");
      automation?.refresh?.();
    } catch (err) {
      toast.error(`Gagal menghentikan: ${err.message}`);
    }
  };

  const handleCloneToAppliance = async (idsToClone = null) => {
    const targetIds = idsToClone || (selectedIds.length > 0 ? selectedIds : null);
    const targetCount = targetIds ? targetIds.length : filteredListings.length;
    const ok = await confirm(
      `Duplikat ${targetCount} produk ke "Peralatan Rumah Tangga"? Foto ikut disalin, aman dihapus terpisah.`,
    );
    if (!ok) return;

    try {
      const res = await api.cloneToAppliance({
        ids: targetIds || filteredListings.map((l) => l.id),
        targetGroupId: activeGroup ? activeGroup.id : null,
        prefix: "[READY BERAU] ",
        stripBrands: true,
      });
      toast.success(res.message || `Berhasil duplikat ${res.count} produk`);
      onRefresh();
    } catch (err) {
      toast.error(`Gagal duplikat: ${err.message}`);
    }
  };

  const handleSundulAuto = async () => {
    try {
      if (activeGroup) {
        await api.activateGroupExclusive(activeGroup.id);
        await new Promise((r) => setTimeout(r, 200));
      }
      await api.runSundul({ autoMode: true });
      window.dispatchEvent(new Event("autopost:open-console"));
    } catch (err) {
      toast.error(`Gagal Sundul Auto: ${err.message}`);
    }
  };

  const handleScrape = async () => {
    if (!scrapeUrl) return toast.error("Masukkan URL Facebook post");
    setIsScraping(true);
    setScrapeLogs([{ type: "system", msg: `>>> Memulai scraping untuk URL: ${scrapeUrl} <<<` }]);

    try {
      const res = await fetch("/api/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: scrapeUrl,
          groupId: selectedGroupId || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      setScrapeLogs((prev) => [...prev, { type: "info", msg: data.message }]);
      const es = new EventSource("/api/stream-logs?mode=all");

      es.onmessage = (event) => {
        const streamData = JSON.parse(event.data);
        if (streamData.msg && streamData.msg.includes("[SCRAPER]")) {
          const rawMsg = streamData.msg.replace("[SCRAPER] ", "");
          let type = "info";
          if (rawMsg.includes("[WARN]")) type = "warn";
          if (rawMsg.includes("Berhasil") || rawMsg.includes("selesai")) type = "success";
          if (rawMsg.includes("Gagal") || rawMsg.includes("ERROR")) type = "error";
          if (rawMsg.includes(">>>") || rawMsg.includes("<<<")) type = "system";

          setScrapeLogs((prev) => [
            ...prev,
            { type, msg: rawMsg, time: new Date().toLocaleTimeString() },
          ]);

          if (rawMsg.includes("selesai") || rawMsg.includes("berhenti")) {
            es.close();
            setIsScraping(false);
            onRefresh();
          }
        }
      };

      es.onerror = () => {
        es.close();
        setIsScraping(false);
      };
    } catch (err) {
      setScrapeLogs((prev) => [...prev, { type: "error", msg: `Scrape gagal: ${err.message}` }]);
      setIsScraping(false);
    }
  };

  const status = automation?.status || {};
  const runningModes = [
    status.isRunningMp && "Post",
    status.isRunningViral && "Viral",
    status.isRunningSundul && "Sundul",
    status.isRunningThreads && "Threads",
    status.isRunningInstagram && "Instagram",
    status.isRunningX && "X",
    status.isRunningComment && "Komentar",
    status.isRunningChat && "Chat",
    status.isRunningAgent && "Agent",
    status.isRunningScraper && "Scraper",
  ].filter(Boolean);
  if (status.isAnyRunning && runningModes.length === 0) {
    runningModes.push("Otomasi");
  }
  const isAnyBotRunning = Boolean(status.isAnyRunning) || runningModes.length > 0;

  if (editingItem) {
    return (
      <ListingsEdit
        listing={editingItem}
        onBack={() => setEditingItem(null)}
        onSave={async (saved) => {
          if (saved && selectedGroupId && saved.id) {
            try {
              await api.addGroupListing(selectedGroupId, saved.id);
            } catch (error) {
              console.error("Gagal menautkan listing ke grup:", error);
            }
          }
          setEditingItem(null);
          onRefresh();
        }}
      />
    );
  }

  return (
    <section id="section-listings" className={listStyles.container}>
      <WorkspaceCommandBar
        filteredCount={filteredListings.length}
        selectedCount={selectedIds.length}
        onSelectAll={selectAll}
        activeMpListingsCount={activeMpListingsCount}
        activeViralListingsCount={activeViralListingsCount}
        activeAccountsCount={activeAccountsCount}
        isAnyBotRunning={isAnyBotRunning}
        runningModes={runningModes}
        showRunMenu={showRunMenu}
        onToggleRunMenu={() => setShowRunMenu((prev) => !prev)}
        onStartAutomation={(mode) => {
          setShowRunMenu(false);
          startAutomation(mode);
        }}
        onStopAll={() => stopAutomation("all")}
        onSundulAuto={() => {
          setShowRunMenu(false);
          handleSundulAuto();
        }}
        onOpenCommentModal={() => {
          setShowRunMenu(false);
          setShowCommentModal(true);
        }}
      />

      {photoHealth && photoHealth.missingCount > 0 ? (
        <div className={listStyles.healthBanner}>
          <span>
            {photoHealth.missingCount} foto belum ketemu di folder penyimpanan (dari{" "}
            {photoHealth.totalRefs} data). Klik Perbaiki di kartu produk.
          </span>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() =>
              api
                .getPhotoHealth()
                .then(setPhotoHealth)
                .catch(() => {})
            }
          >
            Cek Ulang
          </button>
        </div>
      ) : null}

      <div className={styles.filterRow}>
        <input
          type="search"
          className={styles.searchInput}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari produk..."
          aria-label="Cari produk"
        />
        <select
          className={styles.sortSelect}
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          aria-label="Urutkan produk"
        >
          <option value="newest">Terbaru</option>
          <option value="priceAsc">Harga terendah</option>
          <option value="priceDesc">Harga tertinggi</option>
          <option value="title">Judul A-Z</option>
        </select>

        <div className={styles.dropdownWrap} onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className={`btn btn-primary ${styles.addProductBtn}`}
            aria-expanded={showFabMenu}
            onClick={() => {
              setShowRunMenu(false);
              setShowFabMenu((prev) => !prev);
            }}
          >
            <Plus size={15} aria-hidden="true" />
            <span>Tambah Produk</span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
          {showFabMenu && (
            <div className={styles.dropdownMenu} role="menu">
              <button
                type="button"
                role="menuitem"
                className={styles.menuItem}
                onClick={() => {
                  setShowFabMenu(false);
                  setEditingItem({ ...NEW_LISTING_TEMPLATE });
                }}
              >
                <Plus size={15} className={styles.menuIconSuccess} aria-hidden="true" />
                <span>
                  <span className={styles.menuItemTitle}>Tulis Manual</span>
                  <span className={styles.menuItemDesc}>Isi judul, harga &amp; foto sendiri</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className={styles.menuItem}
                onClick={() => {
                  setShowFabMenu(false);
                  setShowScrapeModal(true);
                }}
              >
                <ScanSearch size={15} className={styles.menuIconInfo} aria-hidden="true" />
                <span>
                  <span className={styles.menuItemTitle}>Ambil dari Link FB</span>
                  <span className={styles.menuItemDesc}>Tempel link postingan, isi otomatis</span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className={styles.menuItem}
                onClick={() => {
                  setShowFabMenu(false);
                  handleCloneToAppliance();
                }}
              >
                <ShieldCheck size={15} className={styles.menuIconSuccess} aria-hidden="true" />
                <span>
                  <span className={styles.menuItemTitle}>Duplikat Produk</span>
                  <span className={styles.menuItemDesc}>Salin produk beserta fotonya</span>
                </span>
              </button>
            </div>
          )}
        </div>
      </div>

      <div className={listStyles.listingsGrid}>
        {filteredListings.length === 0 ? (
          <div className={listStyles.emptyGroupCard}>
            <Package size={44} color="var(--text-muted)" strokeWidth={1.5} aria-hidden="true" />
            <h3 className={styles.emptyTitle}>
              {activeGroup ? `Belum Ada Produk di Toko "${activeGroup.name}"` : "Belum Ada Produk"}
            </h3>
            <p className={styles.emptyDesc}>
              {activeGroup
                ? "Tambahkan produk baru ke toko ini atau atur dari menu Toko & Brand (+ di kiri atas)."
                : "Mulai dengan tambah produk manual atau ambil langsung dari postingan Facebook."}
            </p>
            <div className={styles.emptyActions}>
              {activeGroup && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onManageWorkspaces && onManageWorkspaces()}
                >
                  <Package size={15} aria-hidden="true" />
                  <span>Atur Produk ({listings.length})</span>
                </button>
              )}
              <button
                type="button"
                className="btn btn-success"
                onClick={() => setEditingItem({ ...NEW_LISTING_TEMPLATE })}
              >
                <Plus size={15} aria-hidden="true" />
                <span>Tambah Manual</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowScrapeModal(true)}
              >
                <ScanSearch size={15} aria-hidden="true" />
                <span>Ambil dari FB</span>
              </button>
            </div>
          </div>
        ) : (
          pageSlice.map((item, index) => (
            <WorkspaceListingCard
              key={item.id || index}
              item={item}
              selected={selectedIds.includes(item.id)}
              onToggleSelect={toggleSelect}
              onEdit={setEditingItem}
              onDelete={deleteListing}
            />
          ))
        )}
      </div>

      <Pager page={page} pages={pages} total={total} onPage={setPage} />

      <WorkspaceBulkBar
        selectedCount={selectedIds.length}
        onBulkUpdateToggle={bulkUpdateToggle}
        onBulkUpdateLocation={bulkUpdateLocation}
        onDeleteSelected={deleteAllSelected}
        onClearSelection={() => setSelectedIds([])}
      />

      <UndoBar trash={trash} onUndo={undo} onDismiss={dismiss} />

      <ScrapeModal
        show={showScrapeModal}
        onClose={() => setShowScrapeModal(false)}
        isScraping={isScraping}
        scrapeUrl={scrapeUrl}
        onScrapeUrlChange={setScrapeUrl}
        scrapeLogs={scrapeLogs}
        scrapeTermRef={scrapeTermRef}
        onScrape={handleScrape}
      />

      <CommentModal
        show={showCommentModal}
        onClose={() => setShowCommentModal(false)}
        accounts={accounts}
        selectedAccountId={commentAccountId}
        onSelectedAccountIdChange={setCommentAccountId}
        targetCommentUrl={targetCommentUrl}
        onTargetCommentUrlChange={setTargetCommentUrl}
        onSubmit={async () => {
          setShowCommentModal(false);
          startAutomation("comment", commentAccountId, targetCommentUrl);
        }}
      />
    </section>
  );
}

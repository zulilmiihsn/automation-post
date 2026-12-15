import { useState, useEffect, useCallback } from "react";
import {
  Plus,
  Trash2,
  Check,
  ChevronRight,
  Layers,
  Store,
  Users,
  Package,
  AlertCircle,
  Pencil,
  FolderOpen,
} from "lucide-react";
import { api } from "../services/api";
import ListingsEdit from "./ListingsEdit";
import GroupEditorModal from "../components/groups/GroupEditorModal";
import { useToast } from "../components/ToastContext";
import { useConfirm } from "../components/ConfirmContext";
import styles from "./Groups.module.css";

export default function Groups({
  selectedGroupId = null,
  onSelectGroup,
  onOpenWorkspace,
  onRefresh,
}) {
  const [groups, setGroups] = useState([]);
  const [accounts, setAccounts] = useState([]);
  const [listings, setListings] = useState([]);
  const [showAddGroup, setShowAddGroup] = useState(false);
  const [newGroup, setNewGroup] = useState({ name: "", accounts: [], listings: [] });
  const [qAcc, setQAcc] = useState("");
  const [qProd, setQProd] = useState("");
  const [openId, setOpenId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [editingListingForGroup, setEditingListingForGroup] = useState(null);
  const toast = useToast();
  const confirm = useConfirm();

  const fetchData = useCallback(async () => {
    try {
      const [grps, accs, lists] = await Promise.all([
        api.getGroups(),
        api.getAccounts(),
        api.getListings(),
      ]);
      setGroups(grps || []);
      setAccounts(accs || []);
      setListings(lists || []);
    } catch (err) {
      console.error("Fetch groups error:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const task = window.setTimeout(fetchData, 0);
    return () => window.clearTimeout(task);
  }, [fetchData]);

  const saveGroup = async () => {
    if (!newGroup.name.trim()) return toast.error("Nama harus diisi");
    try {
      if (newGroup.id) {
        await api.updateGroup(newGroup.id, newGroup);
      } else {
        await api.addGroup(newGroup);
      }
      setNewGroup({ name: "", accounts: [], listings: [] });
      setShowAddGroup(false);
      await fetchData();
      if (onRefresh) onRefresh();
      toast.success("Toko tersimpan");
    } catch (err) {
      console.error("Save group error:", err);
      toast.error("Gagal simpan toko: " + err.message);
    }
  };

  const deleteGroup = async (id) => {
    if (!(await confirm("Hapus toko ini? Produk dan akun tidak ikut terhapus."))) return;
    try {
      await api.deleteGroup(id);
      setGroups((prev) => prev.filter((g) => g.id !== id));
      if (selectedGroupId === id && onSelectGroup) {
        onSelectGroup(null);
      }
      if (onRefresh) onRefresh();
      toast.success("Toko dihapus");
    } catch (err) {
      console.error("Delete group error:", err);
      toast.error("Gagal hapus toko");
    }
  };

  const toggleAccount = (accId) => {
    setNewGroup((prev) => {
      const exists = prev.accounts.includes(accId);
      return {
        ...prev,
        accounts: exists ? prev.accounts.filter((a) => a !== accId) : [...prev.accounts, accId],
      };
    });
  };

  const toggleListing = (lId) => {
    setNewGroup((prev) => {
      const exists = prev.listings.includes(lId);
      return {
        ...prev,
        listings: exists ? prev.listings.filter((l) => l !== lId) : [...prev.listings, lId],
      };
    });
  };

  if (editingListingForGroup) {
    return (
      <ListingsEdit
        listing={{
          title: "",
          price: 0,
          photos: [],
          isActive: true,
          autoFeed: true,
          targetGroup: "berau",
          maxGroups: 20,
        }}
        onBack={() => setEditingListingForGroup(null)}
        onSave={async (saved) => {
          if (saved && saved.id) {
            try {
              await api.addGroupListing(editingListingForGroup, saved.id);
            } catch {
              /* ignore */
            }
          }
          setEditingListingForGroup(null);
          await fetchData();
          if (onRefresh) onRefresh();
        }}
      />
    );
  }

  return (
    <div className={styles.root}>
      <div className={styles.headerRow}>
        <button
          type="button"
          className={styles.createBtn}
          onClick={() => {
            setNewGroup({ name: "", accounts: [], listings: [] });
            setShowAddGroup(true);
          }}
        >
          <Plus size={18} strokeWidth={2.5} aria-hidden="true" /> Toko Baru
        </button>
      </div>

      <div className={styles.list}>
        {loading ? (
          <div className={styles.loadingList} aria-label="Memuat daftar toko">
            <div className={`skeleton ${styles.skeletonCard}`} />
            <div className={`skeleton ${styles.skeletonCard}`} />
          </div>
        ) : groups.length === 0 ? (
          <div className={styles.emptyCard}>
            <Layers size={44} strokeWidth={1.5} className={styles.emptyIcon} aria-hidden="true" />
            <h3 className={styles.emptyTitle}>Belum ada toko</h3>
            <p className={styles.emptyDesc}>
              Buat toko biar akun dan produk tiap jualan terpisah rapi.
            </p>
            <button type="button" className="btn btn-success" onClick={() => setShowAddGroup(true)}>
              <Plus size={16} aria-hidden="true" /> Buat Toko Baru
            </button>
          </div>
        ) : (
          groups.map((g) => {
            const isCurrentActive = selectedGroupId === g.id;
            const groupAccounts = accounts.filter((a) => g.accounts.includes(a.id));
            const groupListings = listings.filter((l) => g.listings.includes(l.id));
            const activeAccsCount = groupAccounts.filter((a) => a.isActive && a.linked).length;
            const isReady = activeAccsCount > 0 && groupListings.length > 0;
            const missingNeeds = [
              activeAccsCount === 0 ? "akun" : null,
              groupListings.length === 0 ? "produk" : null,
            ]
              .filter(Boolean)
              .join(" + ");
            const isExpanded = openId === g.id;

            return (
              <div
                key={g.id}
                className={`${styles.groupCard} ${isCurrentActive ? styles.groupCardActive : ""}`}
              >
                <div className={styles.groupRow}>
                  <button
                    type="button"
                    className={styles.expandBtn}
                    onClick={() => setOpenId(isExpanded ? null : g.id)}
                    aria-expanded={isExpanded}
                    aria-label={isExpanded ? `Tutup isi ${g.name}` : `Lihat isi ${g.name}`}
                    title="Lihat isi"
                  >
                    <ChevronRight
                      size={16}
                      aria-hidden="true"
                      className={`${styles.expandChevron} ${isExpanded ? styles.expandChevronOpen : ""}`}
                    />
                  </button>

                  <span className={styles.storeTile} aria-hidden="true">
                    <Store size={22} strokeWidth={1.8} />
                  </span>

                  <div className={styles.groupMetaCol}>
                    <div className={styles.groupTitleLine}>
                      <h3 className={styles.groupName}>{g.name}</h3>
                      {isCurrentActive && <span className={styles.activeBadge}>AKTIF</span>}
                    </div>
                    <div className={styles.groupStatsLine}>
                      <span className={styles.statChip}>
                        <Users size={12} aria-hidden="true" /> {g.accounts.length} akun
                      </span>
                      <span className={styles.statChip}>
                        <Package size={12} aria-hidden="true" /> {g.listings.length} produk
                      </span>
                      {isReady ? (
                        <span className={styles.statusPillOk}>
                          <Check size={12} strokeWidth={2.5} aria-hidden="true" /> Siap jalan
                        </span>
                      ) : (
                        <span className={styles.statusPillWarn}>
                          <AlertCircle size={12} aria-hidden="true" /> Belum siap: tambah{" "}
                          {missingNeeds}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className={styles.rowActions}>
                    <button
                      type="button"
                      className={`btn btn-success ${styles.rowBtn}`}
                      onClick={() => onOpenWorkspace && onOpenWorkspace(g.id)}
                    >
                      <FolderOpen size={14} aria-hidden="true" /> Buka
                    </button>
                    <button
                      type="button"
                      className={`btn btn-outline ${styles.rowBtn}`}
                      onClick={() => {
                        setNewGroup({ ...g });
                        setShowAddGroup(true);
                      }}
                    >
                      <Pencil size={14} aria-hidden="true" /> Ubah
                    </button>
                    <button
                      type="button"
                      className={`btn ${styles.rowBtn} ${styles.deleteBtn}`}
                      onClick={() => deleteGroup(g.id)}
                      aria-label={`Hapus toko ${g.name}`}
                      title="Hapus toko"
                    >
                      <Trash2 size={14} aria-hidden="true" /> Hapus
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className={styles.expandedGrid}>
                    <div className={styles.expandedCol}>
                      <div className={styles.expandedLabel}>AKUN ({groupAccounts.length})</div>
                      <div className={styles.accountsScroll}>
                        {groupAccounts.length === 0 && (
                          <span className={styles.mutedNote}>Belum ada akun.</span>
                        )}
                        {groupAccounts.map((a) => (
                          <div key={a.id} className={styles.accountRow}>
                            <span
                              className={`${styles.accountDot} ${a.isActive && a.linked ? styles.accountDotActive : ""}`}
                            />
                            <span className={styles.ellipsis}>{a.fbName || a.name}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className={styles.expandedCol}>
                      <div className={styles.expandedLabel}>PRODUK ({groupListings.length})</div>
                      <div className={styles.listingsScroll}>
                        {groupListings.length === 0 && (
                          <span className={styles.mutedNote}>Belum ada produk.</span>
                        )}
                        {groupListings.map((l) => (
                          <div key={l.id} className={styles.ellipsis}>
                            {l.title}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <GroupEditorModal
        open={showAddGroup}
        group={newGroup}
        accounts={accounts}
        listings={listings}
        qAcc={qAcc}
        qProd={qProd}
        onQAccChange={setQAcc}
        onQProdChange={setQProd}
        onGroupChange={setNewGroup}
        onToggleAccount={toggleAccount}
        onToggleListing={toggleListing}
        onClose={() => setShowAddGroup(false)}
        onSave={saveGroup}
      />
    </div>
  );
}

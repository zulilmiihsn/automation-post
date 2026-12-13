import { useEffect } from "react";
import { Check, Save, Users, X } from "lucide-react";
import ListingThumb from "../ListingThumb";
import { formatRupiah } from "../../utils/formatters";
import styles from "../../pages/Groups.module.css";

function ProductCard({ selected, item, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={item.title}
      aria-pressed={selected}
      className={`${styles.productCard} ${selected ? styles.productCardSelected : ""}`}
    >
      <div className={styles.productThumbWrap}>
        <ListingThumb photos={item.photos} title={item.title} compact />
        <div className={`${styles.productCheck} ${selected ? styles.productCheckSelected : ""}`}>
          {selected && <Check size={14} color="var(--success-contrast)" strokeWidth={3} />}
        </div>
      </div>
      <div className={styles.productInfo}>
        <span className={styles.productTitle}>{item.title || `Produk #${item.id}`}</span>
        <span className={styles.productPrice}>{formatRupiah(item.price, "—")}</span>
      </div>
    </button>
  );
}

function SelectionItem({ selected, label, onClick, icon: Icon }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`${styles.selectionItem} ${selected ? styles.selectionItemSelected : ""}`}
    >
      <div className={`${styles.checkSquare} ${selected ? styles.checkSquareSelected : ""}`}>
        {selected && <Check size={14} color="var(--success-contrast)" strokeWidth={3} />}
      </div>
      <div className={styles.selectionLabelRow}>
        {Icon && (
          <Icon
            size={18}
            color={selected ? "var(--success)" : "var(--text-muted)"}
            aria-hidden="true"
          />
        )}
        <span className={styles.selectionLabel}>{label}</span>
      </div>
    </button>
  );
}

export default function GroupEditorModal({
  open,
  group,
  accounts,
  listings,
  qAcc,
  qProd,
  onQAccChange,
  onQProdChange,
  onGroupChange,
  onToggleAccount,
  onToggleListing,
  onClose,
  onSave,
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div
        className={styles.modalDialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="group-editor-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className={styles.modalHeader}>
          <div>
            <h3 id="group-editor-title" className={styles.modalTitle}>
              {group.id ? "Edit Workspace" : "Workspace Baru"}
            </h3>
            <p className={styles.modalSubtitle}>Beri nama, lalu centang akun + produk.</p>
          </div>
          <button
            type="button"
            className={styles.modalClose}
            onClick={onClose}
            aria-label="Tutup editor workspace"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className={styles.modalBody}>
          <div>
            <label htmlFor="workspace-name-input" className={styles.fieldLabel}>
              Nama workspace
            </label>
            <input
              id="workspace-name-input"
              type="text"
              className={styles.input}
              placeholder="Misal: Jualan Hendy, Motor Bekas Samarinda..."
              value={group.name}
              onChange={(e) => onGroupChange({ ...group, name: e.target.value })}
            />
          </div>

          <div className={styles.columns}>
            <div className={styles.column}>
              <div className={styles.columnHeader}>
                <span className={styles.columnTitle}>
                  Langkah 1 — Pilih akun ({group.accounts?.length || 0})
                </span>
                <button
                  type="button"
                  className={styles.selectAllLink}
                  onClick={() => {
                    const allIds = accounts.map((a) => a.id);
                    const isAll = group.accounts?.length === allIds.length;
                    onGroupChange({ ...group, accounts: isAll ? [] : allIds });
                  }}
                >
                  {group.accounts?.length === accounts.length ? "Kosongkan" : "Pilih semua"}
                </button>
              </div>
              <input
                type="search"
                value={qAcc}
                onChange={(e) => onQAccChange(e.target.value)}
                placeholder="Cari nama akun..."
                aria-label="Cari akun"
                className={`${styles.input} ${styles.searchInput}`}
              />
              <div className={styles.selectionList}>
                {accounts
                  .filter((acc) =>
                    `${acc.fbName || ""} ${acc.name || ""} ${acc.id}`
                      .toLowerCase()
                      .includes(qAcc.trim().toLowerCase()),
                  )
                  .map((acc) => (
                    <SelectionItem
                      key={acc.id}
                      selected={group.accounts?.includes(acc.id)}
                      label={acc.fbName || acc.name || acc.id}
                      icon={Users}
                      onClick={() => onToggleAccount(acc.id)}
                    />
                  ))}
              </div>
            </div>

            <div className={styles.column}>
              <div className={styles.columnHeader}>
                <span className={styles.columnTitle}>
                  Langkah 2 — Pilih produk ({group.listings?.length || 0})
                </span>
                <button
                  type="button"
                  className={styles.selectAllLink}
                  onClick={() => {
                    const allIds = listings.map((l) => l.id);
                    const isAll = group.listings?.length === allIds.length;
                    onGroupChange({ ...group, listings: isAll ? [] : allIds });
                  }}
                >
                  {group.listings?.length === listings.length ? "Kosongkan" : "Pilih semua"}
                </button>
              </div>
              <input
                type="search"
                value={qProd}
                onChange={(e) => onQProdChange(e.target.value)}
                placeholder="Cari judul produk..."
                aria-label="Cari produk"
                className={`${styles.input} ${styles.searchInput}`}
              />
              <div className={styles.productGrid}>
                {listings
                  .filter((l) =>
                    `${l.title || ""}`.toLowerCase().includes(qProd.trim().toLowerCase()),
                  )
                  .map((l) => (
                    <ProductCard
                      key={l.id}
                      selected={group.listings?.includes(l.id)}
                      item={l}
                      onClick={() => onToggleListing(l.id)}
                    />
                  ))}
              </div>
            </div>
          </div>
        </div>

        <footer className={styles.modalFooter}>
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Batal
          </button>
          <button type="button" className="btn btn-success" onClick={onSave}>
            <Save size={15} aria-hidden="true" /> Simpan
          </button>
        </footer>
      </div>
    </div>
  );
}

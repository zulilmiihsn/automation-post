import { useState, useCallback } from "react";
import { Check, Edit2, Trash2 } from "lucide-react";
import { useAutoSave, SaveStatus } from "../../hooks/useAutoSave";
import ListingThumb from "../ListingThumb";
import ListingTitle from "../ListingTitle";
import { formatRupiah } from "../../utils/formatters";
import styles from "../../pages/Listings.module.css";

function ListingToggle({ item, type }) {
  const field = type === "mp" ? "postMarketplace" : "autoFeed";
  const defaultValue = type === "mp" ? item.postMarketplace !== false : !!item.autoFeed;
  const [override, setOverride] = useState(null);
  const active = override?.source === defaultValue ? override.value : defaultValue;

  const saveFn = useCallback(
    (val) =>
      fetch(`/api/listings/${item.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...item, [field]: val }),
      }),
    [field, item],
  );
  const { triggerSave, status } = useAutoSave(saveFn, 0);

  return (
    <button
      type="button"
      className={active ? styles.premiumToggleActive : styles.premiumToggle}
      aria-pressed={active}
      onClick={() => {
        const newState = !active;
        setOverride({ source: defaultValue, value: newState });
        triggerSave(newState);
      }}
    >
      <span className={active ? styles.toggleDotActive : styles.toggleDot} aria-hidden="true" />
      <span
        className={active ? styles.toggleTextActive : styles.toggleText}
        title={type === "mp" ? "Tampil di Marketplace Facebook" : "Sebar otomatis ke grup Facebook"}
      >
        {type === "mp" ? "MARKETPLACE" : "SEBAR GRUP"}
      </span>
      {status !== "idle" && <SaveStatus status={status} />}
    </button>
  );
}

export default function WorkspaceListingCard({ item, selected, onToggleSelect, onEdit, onDelete }) {
  const noPhoto = !item.photos || item.photos.length === 0;

  return (
    <div className={`item-card ${styles.itemCard}`}>
      <div className={styles.imageWrapper}>
        <ListingThumb photos={item.photos} title={item.title} onFix={() => onEdit(item)} />

        <button
          type="button"
          aria-label={selected ? `Batal pilih ${item.title}` : `Pilih ${item.title}`}
          aria-pressed={selected}
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelect(item.id);
          }}
          className={`${styles.customCheckbox} ${styles.itemCheckbox} ${selected ? styles.customCheckboxChecked : ""}`}
        >
          {selected && <Check size={14} color="#09090b" strokeWidth={3} />}
        </button>
      </div>

      <ListingTitle text={item.title} />
      {noPhoto && (
        <div className={styles.flagRow}>
          <span className={styles.flagPhoto}>TANPA FOTO</span>
        </div>
      )}

      <div className={styles.itemToggles}>
        <ListingToggle item={item} type="mp" />
        <ListingToggle item={item} type="feed" />
      </div>

      <div className={styles.itemMeta}>
        <div className={styles.metaRow}>
          <span className={styles.metaLabel}>Kategori</span>
          <span className={styles.metaVal}>{item.category || "-"}</span>
        </div>
        <div className={styles.metaRow}>
          <span className={styles.metaLabel}>Kondisi</span>
          <span className={styles.metaVal}>{item.condition || "-"}</span>
        </div>
        <div className={styles.metaDivider}>
          <span className={styles.metaLabel}>Harga</span>
          <strong className={styles.metaPrice}>{formatRupiah(item.price)}</strong>
        </div>
      </div>

      <div className={styles.itemActions}>
        <button
          type="button"
          className={`btn btn-primary ${styles.btnEdit}`}
          onClick={() => onEdit(item)}
        >
          <Edit2 size={14} aria-hidden="true" />
          <span>Edit Produk</span>
        </button>
        <button
          type="button"
          className={`btn btn-danger ${styles.btnDelete}`}
          onClick={() => onDelete(item)}
          aria-label={`Hapus ${item.title || "produk"}`}
          title="Hapus produk"
        >
          <Trash2 size={14} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

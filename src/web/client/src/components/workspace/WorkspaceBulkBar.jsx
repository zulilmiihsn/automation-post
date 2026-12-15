import { Trash2, X } from "lucide-react";
import listStyles from "../../pages/Listings.module.css";
import styles from "../../pages/Workspace.module.css";

export default function WorkspaceBulkBar({
  selectedCount,
  onBulkUpdateToggle,
  onBulkUpdateLocation,
  onDeleteSelected,
  onClearSelection,
}) {
  if (selectedCount === 0) return null;

  return (
    <div className={listStyles.floatingActionBar}>
      <div className={listStyles.floatingSelectedInfo}>
        <div className={listStyles.badgeCount}>{selectedCount}</div>
        <span className={listStyles.badgeLabel}>Produk Terpilih</span>
      </div>

      <div className={listStyles.verticalDivider} />

      <div className={listStyles.floatingControls}>
        <div className={listStyles.controlGroup}>
          <div className={listStyles.controlIndicator}>
            <span className={listStyles.controlCircle} />
            <span className={listStyles.controlLabel}>MARKETPLACE</span>
          </div>
          <div className={listStyles.toggleContainer}>
            <button
              type="button"
              className={listStyles.toggleBtnOn}
              onClick={() => onBulkUpdateToggle("postMarketplace", true)}
            >
              ON
            </button>
            <button
              type="button"
              className={listStyles.toggleBtnOff}
              onClick={() => onBulkUpdateToggle("postMarketplace", false)}
            >
              OFF
            </button>
          </div>
        </div>

        <div className={listStyles.verticalDivider} />

        <div className={listStyles.controlGroup}>
          <div className={listStyles.controlIndicator}>
            <span className={listStyles.controlCircle} />
            <span className={listStyles.controlLabel}>SEBAR GRUP</span>
          </div>
          <div className={listStyles.toggleContainer}>
            <button
              type="button"
              className={listStyles.toggleBtnOn}
              onClick={() => onBulkUpdateToggle("autoFeed", true)}
            >
              ON
            </button>
            <button
              type="button"
              className={listStyles.toggleBtnOff}
              onClick={() => onBulkUpdateToggle("autoFeed", false)}
            >
              OFF
            </button>
          </div>
        </div>

        <div className={listStyles.verticalDivider} />

        <div className={listStyles.controlGroup}>
          <div className={listStyles.controlIndicator}>
            <span className={listStyles.controlCircle} />
            <span className={listStyles.controlLabel}>LOKASI</span>
          </div>
          <div className={listStyles.toggleContainer}>
            <button
              type="button"
              className={`${listStyles.toggleBtnOn} ${styles.bulkLocationBtn}`}
              onClick={onBulkUpdateLocation}
            >
              UBAH LOKASI
            </button>
          </div>
        </div>

        <div className={listStyles.verticalDivider} />

        <button
          type="button"
          className={`btn ${listStyles.btnBulkDelete}`}
          onClick={onDeleteSelected}
        >
          <Trash2 size={14} aria-hidden="true" />
          <span>Hapus</span>
        </button>

        <button
          type="button"
          className={`btn ${listStyles.btnBulkClose}`}
          onClick={onClearSelection}
          aria-label="Batalkan pilihan"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

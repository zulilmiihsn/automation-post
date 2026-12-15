import {
  Check,
  ChevronDown,
  Play,
  Square as SquareIcon,
  Zap,
  Flame,
  MessageSquare,
} from "lucide-react";
import listStyles from "../../pages/Listings.module.css";
import styles from "../../pages/Workspace.module.css";

export default function WorkspaceCommandBar({
  filteredCount,
  selectedCount,
  onSelectAll,
  activeMpListingsCount,
  activeViralListingsCount,
  activeAccountsCount,
  isAnyBotRunning,
  runningModes,
  showRunMenu,
  onToggleRunMenu,
  onStartAutomation,
  onStopAll,
  onSundulAuto,
  onOpenCommentModal,
}) {
  const allSelected = filteredCount > 0 && selectedCount === filteredCount;

  return (
    <div className="workspace-sticky">
      <div className={styles.commandBar}>
        <div className={styles.commandLeft}>
          <button
            type="button"
            className={styles.selectAllBtn}
            onClick={onSelectAll}
            aria-pressed={allSelected}
          >
            <span
              className={`${listStyles.customCheckbox} ${styles.selectAllBox} ${allSelected ? listStyles.customCheckboxChecked : ""}`}
            >
              {allSelected && <Check size={12} color="#09090b" strokeWidth={3} />}
            </span>
            <span>Pilih Semua ({filteredCount})</span>
          </button>
        </div>

        <div className={styles.readinessGroup}>
          <div className={styles.readinessItem} title="Produk siap posting ke Marketplace">
            <strong className={styles.readinessVal}>{activeMpListingsCount}</strong>
            <span className={styles.readinessLabel}>Marketplace</span>
          </div>
          <span className={styles.readinessDivider} aria-hidden="true">
            |
          </span>
          <div className={styles.readinessItem} title="Produk siap sebar ke grup Facebook">
            <strong className={styles.readinessVal}>{activeViralListingsCount}</strong>
            <span className={styles.readinessLabel}>Sebar Grup</span>
          </div>
          <span className={styles.readinessDivider} aria-hidden="true">
            |
          </span>
          <div className={styles.readinessItem}>
            <strong
              className={
                activeAccountsCount > 0 ? styles.readinessValOk : styles.readinessValDanger
              }
            >
              {activeAccountsCount}
            </strong>
            <span className={styles.readinessLabel}>Akun FB</span>
          </div>
        </div>

        <div className={styles.commandRight}>
          {isAnyBotRunning ? (
            <button
              type="button"
              className={`btn btn-danger ${styles.commandAction}`}
              onClick={onStopAll}
              title={`Hentikan: ${runningModes.join(", ")}`}
            >
              <SquareIcon size={13} fill="currentColor" aria-hidden="true" />
              <span>Stop Semua ({runningModes.length})</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                className={`btn btn-success ${styles.commandAction}`}
                onClick={() => onStartAutomation("marketplace")}
                disabled={activeAccountsCount === 0 || activeMpListingsCount === 0}
                title="Posting semua produk aktif ke Facebook Marketplace"
              >
                <Play size={13} fill="currentColor" aria-hidden="true" />
                <span>Posting Marketplace</span>
              </button>

              <div className={styles.dropdownWrap} onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className={`btn btn-secondary ${styles.commandAction}`}
                  onClick={onToggleRunMenu}
                  disabled={isAnyBotRunning}
                  aria-expanded={showRunMenu}
                  title="Aksi Facebook lainnya: Sundul, Sebar ke Grup, Komentar"
                >
                  <span>Lainnya</span>
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
                {showRunMenu && (
                  <div className={styles.dropdownMenu} role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.menuItem}
                      onClick={onSundulAuto}
                    >
                      <Zap size={14} className={styles.menuIconSuccess} aria-hidden="true" />
                      <span>
                        <span className={styles.menuItemTitle}>Sundul</span>
                        <span className={styles.menuItemDesc}>Naikkan lagi iklan lama ke atas</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.menuItem}
                      onClick={() => onStartAutomation("viral")}
                    >
                      <Flame size={14} className={styles.menuIconWarning} aria-hidden="true" />
                      <span>
                        <span className={styles.menuItemTitle}>Sebar ke Grup</span>
                        <span className={styles.menuItemDesc}>Bagikan iklan ke banyak grup FB</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.menuItem}
                      onClick={onOpenCommentModal}
                    >
                      <MessageSquare size={14} className={styles.menuIconInfo} aria-hidden="true" />
                      <span>
                        <span className={styles.menuItemTitle}>Komentar</span>
                        <span className={styles.menuItemDesc}>Komentar otomatis ke postingan</span>
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

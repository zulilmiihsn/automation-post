import {
  Check,
  ChevronDown,
  Layers,
  Settings as SettingsIcon,
  Play,
  Square as SquareIcon,
  Zap,
  Flame,
  ScanSearch,
  MessageSquare,
} from "lucide-react";
import { ThreadsIcon } from "../ui/BrandIcons";
import listStyles from "../../pages/Listings.module.css";
import styles from "../../pages/Workspace.module.css";

export default function WorkspaceCommandBar({
  listingsCount,
  groups,
  selectedGroupId,
  onSelectGroup,
  onManageWorkspaces,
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
  onOpenThreadsModal,
  onOpenThreadsSearch,
  onOpenCommentModal,
}) {
  const allSelected = filteredCount > 0 && selectedCount === filteredCount;

  return (
    <div className="workspace-sticky">
      <div className={styles.switcherRow}>
        <div className={styles.switcherPills}>
          <button
            type="button"
            className={!selectedGroupId ? listStyles.groupPillActive : listStyles.groupPill}
            onClick={() => onSelectGroup && onSelectGroup(null)}
          >
            <Layers size={14} aria-hidden="true" />
            <span>Semua Produk (Global)</span>
            <span
              className={
                !selectedGroupId ? listStyles.groupPillCountActive : listStyles.groupPillCount
              }
            >
              {listingsCount}
            </span>
          </button>

          {groups.map((g) => {
            const isSelected = Number(selectedGroupId) === g.id;
            return (
              <button
                type="button"
                key={g.id}
                className={isSelected ? listStyles.groupPillActive : listStyles.groupPill}
                onClick={() => onSelectGroup && onSelectGroup(g.id)}
              >
                <span>{g.name}</span>
                <span
                  className={
                    isSelected ? listStyles.groupPillCountActive : listStyles.groupPillCount
                  }
                >
                  {g.listings.length}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            className={`${listStyles.groupPill} ${styles.managePill}`}
            onClick={() => onManageWorkspaces && onManageWorkspaces()}
          >
            <SettingsIcon size={14} aria-hidden="true" />
            <span>Kelola</span>
          </button>
        </div>
      </div>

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
          <div className={styles.readinessItem} title="Produk siap bagikan ke grup">
            <strong className={styles.readinessVal}>{activeViralListingsCount}</strong>
            <span className={styles.readinessLabel}>ke Grup</span>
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
            <span className={styles.readinessLabel}>Akun</span>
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
                title="Posting semua produk aktif ke Toko (Marketplace)"
              >
                <Play size={13} fill="currentColor" aria-hidden="true" />
                <span>Posting Jualan</span>
              </button>

              <div className={styles.dropdownWrap} onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className={`btn btn-secondary ${styles.commandAction}`}
                  onClick={onToggleRunMenu}
                  disabled={isAnyBotRunning}
                  aria-expanded={showRunMenu}
                  title="Tugas lain: Sundul, Viral, Komentar, Threads"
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
                        <span className={styles.menuItemDesc}>Naikkan postingan lama ke atas</span>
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
                        <span className={styles.menuItemTitle}>Bagikan ke Grup</span>
                        <span className={styles.menuItemDesc}>Sebar postingan ke banyak grup</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.menuItem}
                      onClick={onOpenThreadsModal}
                    >
                      <ThreadsIcon size={14} className={styles.menuIconDefault} />
                      <span>
                        <span className={styles.menuItemTitle}>Post ke Threads</span>
                        <span className={styles.menuItemDesc}>
                          Posting 1 listing via browser lokal (Playwright)
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={styles.menuItem}
                      onClick={onOpenThreadsSearch}
                    >
                      <ScanSearch size={14} className={styles.menuIconDefault} aria-hidden="true" />
                      <span>
                        <span className={styles.menuItemTitle}>Cari di Threads</span>
                        <span className={styles.menuItemDesc}>
                          Cari posting terbaru dan tanggalnya
                        </span>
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
                        <span className={styles.menuItemDesc}>Komentar massal ke postingan</span>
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

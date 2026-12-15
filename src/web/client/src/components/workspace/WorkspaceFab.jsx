import { Plus, ScanSearch, ShieldCheck } from "lucide-react";
import styles from "../../pages/Workspace.module.css";

export default function WorkspaceFab({
  open,
  onToggle,
  onCreateManual,
  onOpenScrape,
  onCloneToAppliance,
}) {
  const options = [
    {
      n: 1,
      title: "Tulis sendiri",
      desc: "Ketik judul, harga, foto",
      icon: <Plus size={16} className={styles.menuIconSuccess} aria-hidden="true" />,
      run: onCreateManual,
    },
    {
      n: 2,
      title: "Ambil dari Facebook",
      desc: "Tempel link, isi otomatis",
      icon: <ScanSearch size={16} className={styles.menuIconInfo} aria-hidden="true" />,
      run: onOpenScrape,
    },
    {
      n: 3,
      title: "Duplikat produk",
      desc: "Salin produk beserta fotonya",
      icon: <ShieldCheck size={16} className={styles.menuIconSuccess} aria-hidden="true" />,
      run: onCloneToAppliance,
    },
  ];

  return (
    <div className={styles.fabContainer} onClick={(e) => e.stopPropagation()}>
      {open && (
        <div className={styles.fabMenu} role="menu">
          <div className={styles.fabMenuLabel}>MAU TAMBAH APA?</div>
          {options.map((opt) => (
            <button
              type="button"
              role="menuitem"
              key={opt.n}
              className={styles.fabMenuItem}
              onClick={opt.run}
            >
              <span className={styles.fabStepBadge}>{opt.n}</span>
              <div className={styles.fabItemBody}>
                <div className={styles.fabItemTitle}>{opt.title}</div>
                <div className={styles.fabItemDesc}>{opt.desc}</div>
              </div>
              {opt.icon}
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        onClick={onToggle}
        aria-label="Tambah produk"
        aria-expanded={open}
        title="Tambah produk"
        className={styles.fabButton}
      >
        <Plus
          size={26}
          strokeWidth={2.5}
          aria-hidden="true"
          className={`${styles.fabPlusIcon} ${open ? styles.fabPlusOpen : ""}`}
        />
      </button>
    </div>
  );
}

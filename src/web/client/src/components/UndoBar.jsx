import { X } from "lucide-react";
import styles from "./UndoBar.module.css";

export default function UndoBar({ trash, onUndo, onDismiss }) {
  if (!trash) return null;
  return (
    <div role="status" aria-live="polite" className={styles.bar}>
      <span className={styles.label}>
        {trash.count} dihapus: {trash.label} — 10 detik untuk urungkan
      </span>
      <button type="button" onClick={onUndo} className={styles.undoBtn}>
        Urungkan
      </button>
      <button type="button" onClick={onDismiss} aria-label="Tutup" className={styles.dismissBtn}>
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

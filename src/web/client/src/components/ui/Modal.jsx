import { useEffect, useId } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import styles from "./Modal.module.css";

let openModalCount = 0;
let savedBodyOverflow = "";

export default function Modal({
  open,
  onClose,
  title,
  description,
  size = "md",
  dismissible = true,
  bodyFlush = false,
  footer,
  children,
}) {
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    if (!open) return undefined;
    if (openModalCount === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    openModalCount += 1;
    return () => {
      openModalCount = Math.max(0, openModalCount - 1);
      if (openModalCount === 0) {
        document.body.style.overflow = savedBodyOverflow;
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open || !dismissible) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, dismissible, onClose]);

  if (!open) return null;

  const sizeClass = styles[size] || styles.md;

  const dialogNode = (
    <div
      className={styles.overlay}
      onClick={() => {
        if (dismissible) onClose?.();
      }}
    >
      <div
        className={`${styles.dialog} ${sizeClass}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-describedby={description ? descId : undefined}
        onClick={(event) => event.stopPropagation()}
      >
        {(title || dismissible) && (
          <header className={styles.header}>
            <div className={styles.titleGroup}>
              {title && (
                <h3 id={titleId} className={styles.title}>
                  {title}
                </h3>
              )}
              {description && (
                <p id={descId} className={styles.description}>
                  {description}
                </p>
              )}
            </div>
            {dismissible && (
              <button
                type="button"
                className={styles.close}
                onClick={onClose}
                aria-label="Tutup dialog"
                title="Tutup"
              >
                <X size={16} aria-hidden="true" />
              </button>
            )}
          </header>
        )}

        <div className={`${styles.body} ${bodyFlush ? styles.bodyFlush : ""}`}>{children}</div>

        {footer && <footer className={styles.footer}>{footer}</footer>}
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(dialogNode, document.body) : dialogNode;
}

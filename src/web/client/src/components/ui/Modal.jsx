import { useEffect, useId } from "react";
import { X } from "lucide-react";
import styles from "./Modal.module.css";

export default function Modal({
  open,
  onClose,
  title,
  description,
  size = "md",
  dismissible = true,
  footer,
  children,
}) {
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    if (!open || !dismissible) return;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, dismissible, onClose]);

  if (!open) return null;

  const sizeClass = styles[size] || styles.md;

  return (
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

        <div className={styles.body}>{children}</div>

        {footer && <footer className={styles.footer}>{footer}</footer>}
      </div>
    </div>
  );
}

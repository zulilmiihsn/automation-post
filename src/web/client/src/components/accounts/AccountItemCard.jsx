import { AlertCircle, ExternalLink, Loader2, LogOut, Trash2 } from "lucide-react";
import styles from "./AccountItemCard.module.css";

export default function AccountItemCard({
  name,
  subtitle,
  avatarSrc = "",
  AvatarIcon = null,
  status = "unlinked", // "linked" | "unlinked" | "pending" | "error"
  statusLabel,
  badge = null,
  badgeGold = false,
  highlight = false,
  headerExtra = null,
  pendingNote = "",
  errorText = "",
  loginLabel = "Login",
  loginBusy = false,
  loginDisabled = false,
  loginPrimary = true,
  loginTitle = "",
  onLogin,
  onLogout = null,
  onDelete,
  deleteDisabled = false,
  deleteAriaLabel = "",
}) {
  const statusClass =
    status === "pending"
      ? styles.statusPending
      : status === "error"
        ? styles.statusError
        : status === "linked"
          ? styles.statusLinked
          : "";

  return (
    <article
      className={`${styles.card} ${highlight ? styles.cardHighlight : ""} ${status === "pending" ? styles.cardPending : ""}`}
    >
      <div className={styles.topRow}>
        <div className={styles.identity}>
          <span className={styles.avatar} aria-hidden="true">
            {avatarSrc ? (
              <img src={avatarSrc} alt="" />
            ) : AvatarIcon ? (
              <AvatarIcon size={18} />
            ) : null}
          </span>
          <div className={styles.info}>
            <div className={styles.nameLine}>
              <h3 className={styles.name} title={name}>
                {name}
              </h3>
              <span className={`${styles.statusPill} ${statusClass}`}>
                <span className={styles.statusDot} aria-hidden="true" />
                <span>{statusLabel}</span>
              </span>
            </div>
            <div className={styles.subLine}>
              <span className={styles.subtitle} title={subtitle}>
                {subtitle}
              </span>
              {badge ? (
                <span className={`${styles.tag} ${badgeGold ? styles.tagGold : ""}`}>{badge}</span>
              ) : null}
            </div>
          </div>
        </div>
        {headerExtra ? <div className={styles.headerExtra}>{headerExtra}</div> : null}
      </div>

      {pendingNote ? (
        <div className={styles.note} role="status">
          <Loader2 size={13} className={styles.spin} aria-hidden="true" />
          <span>{pendingNote}</span>
        </div>
      ) : null}

      {errorText && status !== "pending" ? (
        <div className={`${styles.note} ${styles.noteError}`} role="alert">
          <AlertCircle size={13} aria-hidden="true" />
          <span>{errorText}</span>
        </div>
      ) : null}

      <div className={styles.footer}>
        <button
          type="button"
          className={`btn ${loginPrimary ? "btn-primary" : "btn-outline"} ${styles.primaryAction}`}
          onClick={onLogin}
          disabled={loginDisabled}
          title={loginTitle || loginLabel}
        >
          {loginBusy ? (
            <Loader2 size={14} className={styles.spin} aria-hidden="true" />
          ) : (
            <ExternalLink size={14} aria-hidden="true" />
          )}
          <span>{loginLabel}</span>
        </button>

        {onLogout ? (
          <button
            type="button"
            className={`btn btn-outline ${styles.secondaryAction}`}
            onClick={onLogout}
            disabled={deleteDisabled}
            title="Hapus sesi login"
          >
            <LogOut size={13} aria-hidden="true" />
            <span>Keluar</span>
          </button>
        ) : null}

        <button
          type="button"
          className={styles.deleteBtn}
          onClick={onDelete}
          disabled={deleteDisabled}
          aria-label={deleteAriaLabel || `Hapus akun ${name}`}
          title="Hapus akun"
        >
          <Trash2 size={14} aria-hidden="true" />
          <span>Hapus</span>
        </button>
      </div>
    </article>
  );
}

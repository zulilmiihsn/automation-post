import { useState, useEffect, useCallback } from "react";
import { Bell, CheckCheck, AlertTriangle, Info, CheckCircle, XCircle } from "lucide-react";
import { api } from "../services/api";
import { useToast } from "../components/ToastContext";
import { useConfirm } from "../components/ConfirmContext";
import styles from "./Notifications.module.css";

export default function Notifications() {
  const [notifications, setNotifications] = useState([]);
  const [filter, setFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const toast = useToast();
  const confirm = useConfirm();

  const notifyChanged = () => window.dispatchEvent(new Event("autopost:notifications-changed"));

  const fetchData = useCallback(async () => {
    try {
      const data = await api.getNotifications({
        unreadOnly: filter === "unread",
        limit: 100,
      });
      setNotifications(data || []);
    } catch (err) {
      console.error("Notifications fetch error:", err);
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    const task = window.setTimeout(fetchData, 0);
    return () => window.clearTimeout(task);
  }, [fetchData]);

  const markRead = async (id) => {
    try {
      await api.markNotificationRead(id);
      setNotifications((prev) =>
        filter === "unread"
          ? prev.filter((n) => n.id !== id)
          : prev.map((n) => (n.id === id ? { ...n, read: 1, is_read: true } : n)),
      );
      notifyChanged();
    } catch (err) {
      console.error("Mark read error:", err);
      toast.error(`Gagal menandai notifikasi: ${err.message}`);
    }
  };

  const markAllRead = async () => {
    try {
      await api.markAllNotificationsRead();
      setNotifications((prev) =>
        filter === "unread" ? [] : prev.map((n) => ({ ...n, read: 1, is_read: true })),
      );
      notifyChanged();
    } catch (err) {
      console.error("Mark all read error:", err);
      toast.error(`Gagal menandai notifikasi: ${err.message}`);
    }
  };

  const clearNotifications = async (readOnly) => {
    const target = readOnly ? "notifikasi yang sudah dibaca" : "semua notifikasi";
    if (!(await confirm(`Hapus ${target}? Tindakan ini tidak bisa dibatalkan.`))) return;
    try {
      const result = await api.clearNotifications({ readOnly });
      toast.success(`${result.deleted || 0} notifikasi dihapus`);
      notifyChanged();
      await fetchData();
    } catch (err) {
      toast.error(`Gagal menghapus notifikasi: ${err.message}`);
    }
  };

  const renderIcon = (type) => {
    switch (type) {
      case "warning":
        return <AlertTriangle size={16} className={styles.iconWarning} aria-hidden="true" />;
      case "error":
        return <XCircle size={16} className={styles.iconError} aria-hidden="true" />;
      case "success":
        return <CheckCircle size={16} className={styles.iconSuccess} aria-hidden="true" />;
      default:
        return <Info size={16} className={styles.iconInfo} aria-hidden="true" />;
    }
  };

  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const readCount = notifications.length - unreadCount;

  return (
    <div className={styles.root}>
      <div className={styles.toolbar}>
        <div className={styles.filterGroup}>
          {[
            { id: "all", label: "semua" },
            { id: "unread", label: "belum dibaca" },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              className={`btn ${filter === f.id ? "btn-primary" : "btn-outline"} ${styles.filterBtn}`}
              onClick={() => {
                if (filter !== f.id) {
                  setLoading(true);
                  setFilter(f.id);
                }
              }}
            >
              {f.label} {f.id === "unread" && unreadCount > 0 ? `(${unreadCount})` : ""}
            </button>
          ))}
        </div>

        <div className={styles.actions}>
          {unreadCount > 0 && (
            <button
              type="button"
              className={`btn btn-outline ${styles.actionBtn}`}
              onClick={markAllRead}
            >
              <CheckCheck size={14} aria-hidden="true" /> Tandai Semua Dibaca
            </button>
          )}
          {readCount > 0 && (
            <button
              type="button"
              className={`btn btn-outline ${styles.actionBtn}`}
              onClick={() => clearNotifications(true)}
            >
              Hapus Dibaca ({readCount})
            </button>
          )}
          {notifications.length > 0 && (
            <button
              type="button"
              className={`btn btn-danger ${styles.actionBtn}`}
              onClick={() => clearNotifications(false)}
            >
              Hapus Semua
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className={styles.loadingList} aria-label="Memuat notifikasi">
          <div className={`skeleton ${styles.skeletonRow}`} />
          <div className={`skeleton ${styles.skeletonRow}`} />
          <div className={`skeleton ${styles.skeletonRow}`} />
        </div>
      ) : notifications.length > 0 ? (
        <div className={styles.list}>
          {notifications.map((notif) => (
            <div
              key={notif.id}
              className={`${styles.item} ${!notif.is_read ? styles.itemUnread : ""}`}
              onClick={() => !notif.is_read && markRead(notif.id)}
              role={!notif.is_read ? "button" : undefined}
              tabIndex={!notif.is_read ? 0 : undefined}
              onKeyDown={(event) => {
                if (!notif.is_read && (event.key === "Enter" || event.key === " ")) {
                  event.preventDefault();
                  markRead(notif.id);
                }
              }}
            >
              <div className={styles.iconWrap}>{renderIcon(notif.type)}</div>
              <div className={styles.content}>
                <div className={`${styles.title} ${!notif.is_read ? styles.titleUnread : ""}`}>
                  {notif.title || "Notifikasi"}
                </div>
                <div className={styles.message}>{notif.message || ""}</div>
              </div>
              <div className={styles.timestamp}>
                {notif.created_at ? new Date(notif.created_at).toLocaleString() : ""}
              </div>
              {!notif.is_read && <span className={styles.unreadDot} aria-label="Belum dibaca" />}
            </div>
          ))}
        </div>
      ) : (
        <div className={styles.empty}>
          <Bell size={28} strokeWidth={1.6} aria-hidden="true" />
          <div className={styles.emptyText}>
            {filter === "unread"
              ? "Tidak ada notifikasi yang belum dibaca"
              : "Belum ada notifikasi"}
          </div>
        </div>
      )}
    </div>
  );
}

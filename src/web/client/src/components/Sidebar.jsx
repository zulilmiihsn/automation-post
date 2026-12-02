import {
  Users,
  Zap,
  BarChart3,
  Bot,
  Settings,
  Bell,
  MessageSquare,
  Layers,
  Terminal,
} from "lucide-react";
import { useState, useEffect, useRef } from "react";
import { api } from "../services/api";

export default function Sidebar({ activeTab, setActiveTab }) {
  const [unreadCount, setUnreadCount] = useState(0);
  const navRef = useRef(null);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 820px)");
    function alignCurrentItem() {
      const nav = navRef.current;
      const item = nav?.querySelector('[aria-current="page"]');
      if (media.matches && item)
        nav.scrollLeft = item.offsetLeft - (nav.clientWidth - item.clientWidth) / 2;
    }
    alignCurrentItem();
    media.addEventListener("change", alignCurrentItem);
    return () => media.removeEventListener("change", alignCurrentItem);
  }, [activeTab]);

  const steps = [
    { id: "accounts", label: "Akun", icon: Users, hint: "Facebook, Threads & Instagram" },
    { id: "workspace", label: "Produk", icon: Layers, hint: "Kelola dagangan" },
    { id: "analytics", label: "Hasil", icon: BarChart3, hint: "Lihat laku" },
  ];
  const advanced = [
    { id: "workspaces", label: "Atur Workspace", icon: Layers },
    { id: "chat", label: "Balas Chat", icon: MessageSquare },
    { id: "agent", label: "AI Agent", icon: Bot },
  ];

  useEffect(() => {
    const fetchUnread = async () => {
      try {
        const data = await api.getUnreadCount();
        setUnreadCount(data.count || 0);
      } catch {
        /* ignore */
      }
    };
    fetchUnread();
    const interval = setInterval(fetchUnread, 30000);
    window.addEventListener("autopost:notifications-changed", fetchUnread);
    return () => {
      clearInterval(interval);
      window.removeEventListener("autopost:notifications-changed", fetchUnread);
    };
  }, []);

  return (
    <aside className="sidebar">
      <div className="logo">
        <Zap fill="currentColor" size={20} />
        <span>Automation Post</span>
      </div>

      <nav ref={navRef} className="nav-menu" aria-label="Menu utama">
        <div
          style={{
            fontSize: "10px",
            fontWeight: 700,
            color: "#71717A",
            letterSpacing: "0.08em",
            padding: "4px 14px 2px 14px",
          }}
        >
          LANGKAH
        </div>
        {steps.map((item) => {
          const Icon = item.icon;
          return (
            <button
              type="button"
              key={item.id}
              className={`nav-item ${activeTab === item.id ? "active" : ""}`}
              aria-current={activeTab === item.id ? "page" : undefined}
              onClick={() => setActiveTab(item.id)}
              title={item.hint}
            >
              <Icon size={18} aria-hidden="true" /> {item.label}
            </button>
          );
        })}
        <div
          style={{
            fontSize: "10px",
            fontWeight: 700,
            color: "#71717A",
            letterSpacing: "0.08em",
            padding: "10px 14px 2px 14px",
          }}
        >
          LANJUTAN
        </div>
        {advanced.map((item) => {
          const Icon = item.icon;
          return (
            <button
              type="button"
              key={item.id}
              className={`nav-item ${activeTab === item.id ? "active" : ""}`}
              aria-current={activeTab === item.id ? "page" : undefined}
              onClick={() => setActiveTab(item.id)}
            >
              <Icon size={18} aria-hidden="true" /> {item.label}
            </button>
          );
        })}
      </nav>

      <div className="sidebar-footer">
        <button
          type="button"
          className="nav-item"
          onClick={() => window.dispatchEvent(new Event("autopost:open-console"))}
          style={{
            marginBottom: "8px",
            position: "relative",
            width: "100%",
            background: "transparent",
            border: "none",
            textAlign: "left",
            fontFamily: "inherit",
            fontSize: "inherit",
            cursor: "pointer",
          }}
        >
          <Terminal size={18} /> Konsol
        </button>
        <button
          type="button"
          aria-current={activeTab === "notifications" ? "page" : undefined}
          className="nav-item notif-item"
          onClick={() => setActiveTab("notifications")}
          style={{ marginBottom: "8px", position: "relative" }}
        >
          <Bell size={18} /> Notifikasi
          {unreadCount > 0 && (
            <span
              style={{
                background: "var(--danger)",
                color: "#fff",
                fontSize: "11px",
                fontWeight: 600,
                padding: "1px 6px",
                borderRadius: "10px",
                marginLeft: "auto",
                minWidth: "20px",
                textAlign: "center",
              }}
            >
              {unreadCount}
            </span>
          )}
        </button>
        <button
          type="button"
          aria-current={activeTab === "settings" ? "page" : undefined}
          className={`nav-item ${activeTab === "settings" ? "active" : ""}`}
          onClick={() => setActiveTab("settings")}
        >
          <Settings size={18} aria-hidden="true" /> Pengaturan
        </button>
      </div>
    </aside>
  );
}

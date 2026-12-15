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
  ShoppingBag,
  FileText,
  Link2,
} from "lucide-react";
import { useState, useEffect, useRef } from "react";
import { api } from "../services/api";
import { FacebookIcon, InstagramIcon, ThreadsIcon, XIcon } from "./ui/BrandIcons";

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

  const spaces = [
    { id: "workspace", label: "Jualan", icon: ShoppingBag, hint: "Katalog produk & Marketplace" },
    {
      id: "content-bank",
      label: "Bank Konten",
      icon: FileText,
      hint: "Stok konten Growth & jadwal",
    },
    { id: "affiliate", label: "Affiliate", icon: Link2, hint: "Link Vault & playbook AI" },
  ];
  const channels = [
    { id: "accounts", label: "Akun", icon: Users, hint: "Facebook, Threads, Instagram & X" },
    { id: "agent", label: "Kanal & AI", icon: Bot, hint: "Threads, Instagram, X & Facebook" },
    { id: "chat", label: "Inbox FB", icon: MessageSquare, hint: "Balas Messenger Facebook" },
    { id: "analytics", label: "Hasil", icon: BarChart3, hint: "Performa & laporan" },
    { id: "workspaces", label: "Grup", icon: Layers, hint: "Grup akun & katalog" },
  ];

  useEffect(() => {
    const fetchUnread = async () => {
      if (typeof document !== "undefined" && document.hidden) return;
      try {
        const data = await api.getUnreadCount();
        setUnreadCount(data.count || 0);
      } catch {
        /* ignore */
      }
    };
    fetchUnread();
    const interval = setInterval(fetchUnread, 30000);
    const onVisibility = () => {
      if (!document.hidden) fetchUnread();
    };
    window.addEventListener("autopost:notifications-changed", fetchUnread);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(interval);
      window.removeEventListener("autopost:notifications-changed", fetchUnread);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return (
    <aside className="sidebar">
      <div className="logo">
        <Zap fill="currentColor" size={20} />
        <span>Automation Post</span>
      </div>

      <nav ref={navRef} className="nav-menu" aria-label="Menu utama">
        <div className="nav-group-label">RUANG KERJA</div>
        {spaces.map((item) => {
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
        <div className="nav-group-label nav-group-label--spaced">KANAL &amp; SISTEM</div>
        {channels.map((item) => {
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
      </nav>

      <div className="sidebar-footer">
        <div
          className="platform-badges"
          role="img"
          aria-label="Platform: Facebook, Threads, Instagram, X"
          title="Facebook, Threads, Instagram & X"
        >
          <FacebookIcon size={16} />
          <ThreadsIcon size={16} />
          <InstagramIcon size={16} />
          <XIcon size={16} />
        </div>
        <button
          type="button"
          className="nav-item"
          onClick={() => window.dispatchEvent(new Event("autopost:open-console"))}
        >
          <Terminal size={18} aria-hidden="true" /> Konsol
        </button>
        <button
          type="button"
          aria-current={activeTab === "notifications" ? "page" : undefined}
          className={`nav-item notif-item ${activeTab === "notifications" ? "active" : ""}`}
          onClick={() => setActiveTab("notifications")}
        >
          <Bell size={18} aria-hidden="true" /> Notifikasi
          {unreadCount > 0 && <span className="nav-badge">{unreadCount}</span>}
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

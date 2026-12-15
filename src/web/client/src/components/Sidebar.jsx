import {
  Users,
  Zap,
  BarChart3,
  Bot,
  Settings,
  Bell,
  MessageSquare,
  Terminal,
  ShoppingBag,
  FileText,
  Link2,
  Store,
  Plus,
} from "lucide-react";
import { useState, useEffect, useRef } from "react";
import { api } from "../services/api";
import { FacebookIcon, InstagramIcon, ThreadsIcon, XIcon } from "./ui/BrandIcons";

const PRIMARY_NAV = [
  { id: "workspace", label: "Jualan", icon: ShoppingBag, hint: "Katalog produk & Marketplace" },
  { id: "content-bank", label: "Bank Konten", icon: FileText, hint: "Stok konten Growth & jadwal" },
  { id: "affiliate", label: "Affiliate", icon: Link2, hint: "Link Vault & playbook AI" },
  { id: "inbox", label: "Inbox", icon: MessageSquare, hint: "Pesan masuk & balas cepat" },
  { id: "accounts", label: "Akun", icon: Users, hint: "Facebook, Threads, Instagram & X" },
];

const SECONDARY_NAV = [
  { id: "agent", label: "Prospek & Kanal", icon: Bot, hint: "Threads, Instagram, X & Facebook" },
  { id: "analytics", label: "Hasil", icon: BarChart3, hint: "Performa & laporan" },
];

export default function Sidebar({
  activeTab,
  setActiveTab,
  groups = [],
  selectedGroupId = null,
  onSelectGroup = null,
  onManageStores = null,
}) {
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

  const safeGroups = Array.isArray(groups) ? groups : [];
  const selectedStr =
    selectedGroupId !== null && selectedGroupId !== undefined && selectedGroupId !== ""
      ? String(selectedGroupId)
      : "";
  const hasSelectedGroup = safeGroups.some((g) => String(g.id) === selectedStr);
  const selectValue = hasSelectedGroup ? selectedStr : "";

  const handleGroupChange = (event) => {
    if (typeof onSelectGroup !== "function") return;
    const raw = event.target.value;
    onSelectGroup(raw ? Number(raw) : null);
  };

  const handleManageStores = () => {
    if (typeof onManageStores === "function") {
      onManageStores();
    } else {
      setActiveTab("workspaces");
    }
  };

  const isNavActive = (itemId) =>
    activeTab === itemId || (itemId === "inbox" && activeTab === "chat");

  return (
    <aside className="sidebar">
      <div className="sidebar-brand-row">
        <div className="logo">
          <Zap fill="currentColor" size={18} aria-hidden="true" />
          <span>Automation Post</span>
        </div>

        <div className="sidebar-store-switcher">
          <Store size={14} className="sidebar-store-icon" aria-hidden="true" />
          <select
            className="sidebar-store-select"
            aria-label="Pilih Toko atau Brand"
            value={selectValue}
            onChange={handleGroupChange}
          >
            <option value="">Semua Toko</option>
            {safeGroups.map((group) => (
              <option key={group.id} value={String(group.id)}>
                {group.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={`sidebar-store-add${activeTab === "workspaces" ? " active" : ""}`}
            onClick={handleManageStores}
            title="Kelola Toko / Brand"
            aria-label="Kelola Toko / Brand"
          >
            <Plus size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      <nav ref={navRef} className="nav-menu" aria-label="Menu utama">
        {PRIMARY_NAV.map((item) => {
          const Icon = item.icon;
          const active = isNavActive(item.id);
          return (
            <button
              type="button"
              key={item.id}
              className={`nav-item${active ? " active" : ""}`}
              aria-current={active ? "page" : undefined}
              onClick={() => setActiveTab(item.id)}
              title={item.hint}
            >
              <Icon size={17} aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}

        <div className="nav-group-label nav-group-label--spaced">LAINNYA</div>
        {SECONDARY_NAV.map((item) => {
          const Icon = item.icon;
          const active = isNavActive(item.id);
          return (
            <button
              type="button"
              key={item.id}
              className={`nav-item nav-item--compact${active ? " active" : ""}`}
              aria-current={active ? "page" : undefined}
              onClick={() => setActiveTab(item.id)}
              title={item.hint}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{item.label}</span>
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
          <FacebookIcon size={14} />
          <ThreadsIcon size={14} />
          <InstagramIcon size={14} />
          <XIcon size={14} />
        </div>

        <div className="sidebar-utility-bar" role="toolbar" aria-label="Utilitas sistem">
          <button
            type="button"
            className="sidebar-utility-btn"
            onClick={() => window.dispatchEvent(new Event("autopost:open-console"))}
            title="Konsol"
            aria-label="Konsol"
          >
            <Terminal size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-current={activeTab === "notifications" ? "page" : undefined}
            className={`sidebar-utility-btn${activeTab === "notifications" ? " active" : ""}`}
            onClick={() => setActiveTab("notifications")}
            title={unreadCount > 0 ? `Notifikasi (${unreadCount} belum dibaca)` : "Notifikasi"}
            aria-label={unreadCount > 0 ? `Notifikasi, ${unreadCount} belum dibaca` : "Notifikasi"}
          >
            <Bell size={16} aria-hidden="true" />
            {unreadCount > 0 && (
              <span className="sidebar-utility-badge">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            )}
          </button>
          <button
            type="button"
            aria-current={activeTab === "settings" ? "page" : undefined}
            className={`sidebar-utility-btn${activeTab === "settings" ? " active" : ""}`}
            onClick={() => setActiveTab("settings")}
            title="Pengaturan"
            aria-label="Pengaturan"
          >
            <Settings size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    </aside>
  );
}

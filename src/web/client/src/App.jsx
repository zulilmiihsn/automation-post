import { useState, useEffect, lazy, Suspense } from "react";
import Layout from "./components/Layout";
import Accounts from "./pages/Accounts";
import Workspace from "./pages/Workspace";
import { applyTheme, getSavedTheme } from "./utils/theme";
import { useAutomationStatus } from "./hooks/useAutomationStatus";

// Lazy-load heavier pages (code splitting)
const Analytics = lazy(() => import("./pages/Analytics"));
const AgentDashboard = lazy(() => import("./pages/AgentDashboard"));
const InboxPage = lazy(() => import("./pages/InboxPage"));
const ContentBankPage = lazy(() => import("./pages/ContentBankPage"));
const AffiliatePage = lazy(() => import("./pages/AffiliatePage"));
const Settings = lazy(() => import("./pages/Settings"));
const Notifications = lazy(() => import("./pages/Notifications"));
const Groups = lazy(() => import("./pages/Groups"));

import { api } from "./services/api";

const TAB_INFO = {
  accounts: {
    title: "Akun",
    subtitle: "Facebook, Threads, Instagram, X",
  },
  workspace: {
    title: "Jualan",
    subtitle: "Katalog produk & Marketplace",
  },
  "content-bank": {
    title: "Bank Konten",
    subtitle: "Stok konten Growth, target akun & jadwal",
  },
  affiliate: {
    title: "Affiliate",
    subtitle: "Link Vault, 4 playbook & antrean",
  },
  workspaces: {
    title: "Toko & Brand",
    subtitle: "Kelola toko, akun & katalog",
  },
  analytics: {
    title: "Hasil",
    subtitle: "Statistik & laporan harian",
  },
  agent: {
    title: "Prospek & Kanal",
    subtitle: "Threads, Instagram, X & Facebook",
  },
  inbox: {
    title: "Inbox",
    subtitle: "Threads, Facebook, Instagram & X",
  },
  chat: {
    title: "Inbox",
    subtitle: "Threads, Facebook, Instagram & X",
  },
  settings: {
    title: "Pengaturan",
    subtitle: "Tampilan, batas harian, AI & jadwal",
  },
  notifications: {
    title: "Notifikasi",
    subtitle: "Notifikasi sistem & bot",
  },
};

function App() {
  const [activeTab, setActiveTab] = useState("workspace");
  const [theme, setTheme] = useState(getSavedTheme);
  const automation = useAutomationStatus();
  const [selectedGroupId, setSelectedGroupId] = useState(() => {
    const saved = localStorage.getItem("autopost_selected_group");
    return saved ? Number(saved) : null;
  });
  const [data, setData] = useState({ accounts: [], listings: [], groups: [] });
  const [config, setConfig] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const initFetch = async () => {
    setLoadError("");
    try {
      const [accounts, listings, cfg, groups] = await Promise.all([
        api.getAccounts(),
        api.getListings(),
        api.getConfig(),
        api.getGroups(),
      ]);
      setData({ accounts, listings, groups: groups || [] });
      setConfig(cfg);
    } catch (err) {
      console.error("Failed to fetch data:", err);
      setLoadError("Gagal memuat data. Periksa server backend lalu coba lagi.");
    } finally {
      setLoading(false);
    }
  };

  const fetchData = async () => {
    await initFetch();
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    initFetch();
  }, []);

  const handleSelectGroup = (groupId) => {
    const id = groupId ? Number(groupId) : null;
    setSelectedGroupId(id);
    if (id) {
      localStorage.setItem("autopost_selected_group", String(id));
    } else {
      localStorage.removeItem("autopost_selected_group");
    }
  };

  const tabInfo = TAB_INFO[activeTab] || TAB_INFO.workspace;

  const renderPage = () => {
    if (loading && activeTab !== "agent")
      return (
        <div aria-busy="true" aria-label="Memuat data">
          <div className="skeleton skeleton-title" />
          <div className="skeleton-grid">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="skeleton skeleton-card" />
            ))}
          </div>
        </div>
      );
    if (loadError && activeTab !== "agent")
      return (
        <div role="alert" className="load-error">
          <p>{loadError}</p>
          <button
            className="btn btn-primary"
            onClick={() => {
              setLoading(true);
              initFetch();
            }}
          >
            Coba Lagi
          </button>
        </div>
      );
    switch (activeTab) {
      case "accounts":
        return (
          <Accounts
            accounts={data.accounts}
            groups={data.groups}
            selectedGroupId={selectedGroupId}
            onSelectGroup={handleSelectGroup}
            config={config}
            onRefresh={fetchData}
          />
        );
      case "workspace":
        return (
          <Workspace
            listings={data.listings}
            accounts={data.accounts}
            groups={data.groups}
            selectedGroupId={selectedGroupId}
            onSelectGroup={handleSelectGroup}
            onManageWorkspaces={() => setActiveTab("workspaces")}
            onRefresh={fetchData}
          />
        );
      case "content-bank":
        return <ContentBankPage />;
      case "affiliate":
        return <AffiliatePage />;
      case "workspaces":
        return (
          <Groups
            selectedGroupId={selectedGroupId}
            onSelectGroup={handleSelectGroup}
            onOpenWorkspace={(id) => {
              handleSelectGroup(id);
              setActiveTab("workspace");
            }}
            onRefresh={fetchData}
          />
        );
      case "analytics":
        return (
          <Analytics
            selectedGroupId={selectedGroupId}
            groups={data.groups}
            onOpenProducts={() => {
              handleSelectGroup(null);
              setActiveTab("workspace");
            }}
          />
        );
      case "agent":
        return (
          <AgentDashboard
            automation={automation}
            onManageAccounts={() => setActiveTab("accounts")}
            onManageProducts={() => setActiveTab("workspace")}
          />
        );
      case "inbox":
      case "chat":
        return (
          <InboxPage automation={automation} onManageAccounts={() => setActiveTab("accounts")} />
        );
      case "settings":
        return <Settings theme={theme} onThemeChange={setTheme} />;
      case "notifications":
        return <Notifications />;
      default:
        return (
          <Workspace
            listings={data.listings}
            accounts={data.accounts}
            groups={data.groups}
            selectedGroupId={selectedGroupId}
            onSelectGroup={handleSelectGroup}
            onManageWorkspaces={() => setActiveTab("workspaces")}
            onRefresh={fetchData}
          />
        );
    }
  };

  return (
    <Layout
      activeTab={activeTab}
      setActiveTab={setActiveTab}
      title={tabInfo.title}
      subtitle={tabInfo.subtitle}
      onRefresh={fetchData}
      groups={data.groups}
      selectedGroupId={selectedGroupId}
      onSelectGroup={handleSelectGroup}
      onManageStores={() => setActiveTab("workspaces")}
      automation={automation}
    >
      <Suspense fallback={<div className="suspense-fallback">Memuat halaman...</div>}>
        {!loading &&
          !loadError &&
          activeTab !== "agent" &&
          activeTab !== "inbox" &&
          activeTab !== "chat" &&
          activeTab !== "content-bank" &&
          activeTab !== "affiliate" &&
          (data.accounts.length === 0 || data.listings.length === 0) && (
            <div role="note" aria-label="Panduan mulai" className="quick-start-banner">
              <strong>Mulai cepat:</strong>
              <span>1. {data.accounts.length === 0 ? "Tambah akun di tab Akun" : "Akun siap"}</span>
              <span>
                2.{" "}
                {data.listings.length === 0
                  ? "Tambah produk / Scrape FB di Workspace"
                  : "Produk siap"}
              </span>
              <span>3. Jalankan Post / Viral dari bar aksi</span>
              {data.accounts.length === 0 && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setActiveTab("accounts")}
                >
                  Ke Akun
                </button>
              )}
            </div>
          )}
        {renderPage()}
      </Suspense>
    </Layout>
  );
}

export default App;

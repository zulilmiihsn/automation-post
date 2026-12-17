import { useState, useEffect, lazy, Suspense } from "react";
import Layout from "./components/Layout";
import Accounts from "./pages/Accounts";
import SalesHubPage from "./pages/SalesHubPage";
import { applyTheme, getSavedTheme } from "./utils/theme";
import { useAutomationStatus } from "./hooks/useAutomationStatus";

// Lazy-load heavier pages (code splitting)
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
    subtitle: "Kelola akun & login semua sosmed",
  },
  workspace: {
    title: "Jualan",
    subtitle: "Kelola produk, promosi sosmed & hasil",
  },
  "content-bank": {
    title: "Post",
    subtitle: "Siapkan konten, pilih akun & atur jadwal",
  },
  affiliate: {
    title: "Affiliate",
    subtitle: "Daftar link, bikin konten & antrean post",
  },
  workspaces: {
    title: "Toko & Brand",
    subtitle: "Atur toko, akun & daftar produk",
  },
  analytics: {
    title: "Jualan",
    subtitle: "Hasil & laporan harian",
  },
  agent: {
    title: "Jualan",
    subtitle: "Cari calon pembeli di sosmed",
  },
  inbox: {
    title: "Inbox",
    subtitle: "Balas pesan masuk dari semua akun",
  },
  chat: {
    title: "Inbox",
    subtitle: "Balas pesan masuk dari semua akun",
  },
  settings: {
    title: "Pengaturan",
    subtitle: "Tampilan, batas harian, AI & jadwal",
  },
  notifications: {
    title: "Notifikasi",
    subtitle: "Info & pemberitahuan sistem",
  },
};

function App() {
  const [activeTab, setActiveTab] = useState("workspace");
  const [settingsTab, setSettingsTab] = useState("bot");
  const [apiGroupTab, setApiGroupTab] = useState("shopee");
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

  const handleNavigateTab = (nextTab) => {
    if (nextTab === "settings") {
      setSettingsTab("bot");
    }
    setActiveTab(nextTab);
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
            config={config}
            onRefresh={fetchData}
            automation={automation}
            onOpenApiSettings={(groupId = "youtube") => {
              setApiGroupTab(groupId);
              setSettingsTab("integrations");
              setActiveTab("settings");
            }}
          />
        );
      case "workspace":
      case "analytics": {
        const salesSection = activeTab === "analytics" ? "analytics" : "catalog";
        return (
          <SalesHubPage
            key={salesSection}
            listings={data.listings}
            accounts={data.accounts}
            groups={data.groups}
            selectedGroupId={selectedGroupId}
            onManageWorkspaces={() => setActiveTab("workspaces")}
            onManageAccounts={() => setActiveTab("accounts")}
            onRefresh={fetchData}
            automation={automation}
            initialSection={salesSection}
          />
        );
      }
      case "content-bank":
        return <ContentBankPage />;
      case "affiliate":
        return (
          <AffiliatePage
            onOpenApiSettings={(groupId = "shopee") => {
              setApiGroupTab(groupId);
              setSettingsTab("integrations");
              setActiveTab("settings");
            }}
          />
        );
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
      case "inbox":
      case "chat":
        return (
          <InboxPage automation={automation} onManageAccounts={() => setActiveTab("accounts")} />
        );
      case "settings":
        return (
          <Settings
            key={`${settingsTab}:${apiGroupTab}`}
            theme={theme}
            onThemeChange={setTheme}
            initialTab={settingsTab}
            initialApiGroup={apiGroupTab}
          />
        );
      case "notifications":
        return <Notifications />;
      default:
        return (
          <SalesHubPage
            listings={data.listings}
            accounts={data.accounts}
            groups={data.groups}
            selectedGroupId={selectedGroupId}
            onManageWorkspaces={() => setActiveTab("workspaces")}
            onManageAccounts={() => setActiveTab("accounts")}
            onRefresh={fetchData}
            automation={automation}
          />
        );
    }
  };

  return (
    <Layout
      activeTab={activeTab}
      setActiveTab={handleNavigateTab}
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
              <strong>Cara mulai:</strong>
              <span>
                1.{" "}
                {data.accounts.length === 0 ? "Tambahkan akun dulu di tab Akun" : "Akun sudah siap"}
              </span>
              <span>
                2.{" "}
                {data.listings.length === 0
                  ? "Tambah produk atau ambil dari Facebook di tab Jualan"
                  : "Produk sudah siap"}
              </span>
              <span>3. Siap posting & promosi</span>
              {data.accounts.length === 0 && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setActiveTab("accounts")}
                >
                  Buka Akun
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

import { lazy, Suspense, useMemo, useState } from "react";
import { BarChart3, Package, Search, Send } from "lucide-react";
import Workspace from "./Workspace";
import { FacebookIcon, InstagramIcon, ThreadsIcon, XIcon } from "../components/ui/BrandIcons";
import styles from "./SalesHubPage.module.css";

const InstagramDashboard = lazy(() => import("./InstagramDashboard"));
const XDashboard = lazy(() => import("./XDashboard"));
const ThreadsModal = lazy(() => import("../components/ThreadsModal"));
const ThreadsDashboard = lazy(() => import("./ThreadsDashboard"));
const FacebookAgentPanel = lazy(() => import("./FacebookAgentPanel"));
const Analytics = lazy(() => import("./Analytics"));

const SECTIONS = [
  { id: "catalog", label: "Produk", Icon: Package },
  { id: "channels", label: "Promosi Sosmed", Icon: Send },
  { id: "buyers", label: "Cari Pembeli", Icon: Search },
  { id: "analytics", label: "Hasil", Icon: BarChart3 },
];

const PUBLISH_CHANNELS = [
  { id: "instagram", label: "Instagram", Icon: InstagramIcon },
  { id: "x", label: "X", Icon: XIcon },
  { id: "threads", label: "Threads", Icon: ThreadsIcon },
];

const BUYER_CHANNELS = [
  { id: "threads", label: "Threads", Icon: ThreadsIcon },
  { id: "x", label: "X", Icon: XIcon },
  { id: "facebook", label: "Facebook", Icon: FacebookIcon },
];

const IG_SALES_TABS = ["publish", "analytics"];
const X_PUBLISH_TABS = ["publish"];
const X_BUYER_TABS = ["search"];
const THREADS_BUYER_TABS = ["agent", "history"];
const EMPTY_SELECTED = [];

export default function SalesHubPage({
  listings = [],
  accounts = [],
  groups = [],
  selectedGroupId = null,
  onManageWorkspaces,
  onManageAccounts,
  onRefresh,
  automation,
  initialSection = "catalog",
}) {
  const [section, setSection] = useState(initialSection);
  const [publishChannel, setPublishChannel] = useState("instagram");
  const [buyerChannel, setBuyerChannel] = useState("threads");

  const scopedListings = useMemo(() => {
    if (!selectedGroupId) return listings;
    const activeGroup = groups.find((group) => group.id === Number(selectedGroupId));
    if (!activeGroup || !Array.isArray(activeGroup.listings)) return listings;
    return listings.filter((item) => activeGroup.listings.includes(item.id));
  }, [listings, groups, selectedGroupId]);

  const queueBusy = !automation?.ready || Boolean(automation?.status?.isAnyRunning);

  return (
    <section className={styles.page} aria-label="Jualan">
      <div className={styles.toolbar}>
        <div className={styles.sectionPills} role="tablist" aria-label="Menu Jualan">
          {SECTIONS.map(({ id, label, Icon }) => {
            const active = section === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`${styles.sectionPill} ${active ? styles.sectionPillActive : ""}`}
                onClick={() => setSection(id)}
              >
                <Icon size={14} aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {section === "channels" && (
          <div className={styles.channelSwitch} role="group" aria-label="Pilih Sosmed Promosi">
            {PUBLISH_CHANNELS.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={publishChannel === id}
                className={styles.channelBtn}
                onClick={() => setPublishChannel(id)}
              >
                <Icon size={14} />
                <span>{label}</span>
              </button>
            ))}
          </div>
        )}

        {section === "buyers" && (
          <div className={styles.channelSwitch} role="group" aria-label="Pilih Sosmed Cari Pembeli">
            {BUYER_CHANNELS.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={buyerChannel === id}
                className={styles.channelBtn}
                onClick={() => setBuyerChannel(id)}
              >
                <Icon size={14} />
                <span>{label}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {section === "catalog" && (
        <Workspace
          listings={listings}
          accounts={accounts}
          groups={groups}
          selectedGroupId={selectedGroupId}
          onManageWorkspaces={onManageWorkspaces}
          onRefresh={onRefresh}
          automation={automation}
        />
      )}

      {section === "channels" && (
        <Suspense fallback={<div className="suspense-fallback">Memuat halaman promosi...</div>}>
          <div className={styles.pane}>
            {publishChannel === "instagram" && (
              <InstagramDashboard
                automation={automation}
                onManageAccounts={onManageAccounts}
                initialTab="publish"
                allowedTabs={IG_SALES_TABS}
                scopedListings={scopedListings}
              />
            )}
            {publishChannel === "x" && (
              <XDashboard
                automation={automation}
                onManageAccounts={onManageAccounts}
                initialTab="publish"
                allowedTabs={X_PUBLISH_TABS}
                scopedListings={scopedListings}
              />
            )}
            {publishChannel === "threads" && (
              <ThreadsModal
                key={selectedGroupId ?? "all"}
                inline
                listings={scopedListings}
                selectedIds={EMPTY_SELECTED}
                busy={queueBusy}
              />
            )}
          </div>
        </Suspense>
      )}

      {section === "buyers" && (
        <Suspense fallback={<div className="suspense-fallback">Memuat pencari pembeli...</div>}>
          <div className={styles.pane}>
            {buyerChannel === "threads" && (
              <ThreadsDashboard
                automation={automation}
                onManageAccounts={onManageAccounts}
                initialTab="agent"
                allowedTabs={THREADS_BUYER_TABS}
              />
            )}
            {buyerChannel === "x" && (
              <XDashboard
                automation={automation}
                onManageAccounts={onManageAccounts}
                initialTab="search"
                allowedTabs={X_BUYER_TABS}
              />
            )}
            {buyerChannel === "facebook" && <FacebookAgentPanel automation={automation} />}
          </div>
        </Suspense>
      )}

      {section === "analytics" && (
        <Suspense fallback={<div className="suspense-fallback">Memuat hasil...</div>}>
          <div className={styles.pane}>
            <Analytics
              selectedGroupId={selectedGroupId}
              groups={groups}
              onOpenProducts={() => setSection("catalog")}
            />
          </div>
        </Suspense>
      )}
    </section>
  );
}

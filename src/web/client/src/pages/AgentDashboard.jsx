import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { useAutomationStatus } from "../hooks/useAutomationStatus";
import ThreadsDashboard from "./ThreadsDashboard";
import InstagramDashboard from "./InstagramDashboard";
import XDashboard from "./XDashboard";
import FacebookAgentPanel from "./FacebookAgentPanel";
import { FacebookIcon, InstagramIcon, ThreadsIcon, XIcon } from "../components/ui/BrandIcons";
import styles from "./ThreadsDashboard.module.css";

function AgentWorkspace({ automation, onManageAccounts, onManageProducts }) {
  const [platform, setPlatform] = useState("threads");
  const [facebookOpened, setFacebookOpened] = useState(false);

  function selectPlatform(value) {
    if (value === "facebook") setFacebookOpened(true);
    setPlatform(value);
  }

  return (
    <div className={styles.workspace}>
      <div className={styles.platformBar}>
        <div className={styles.platformSwitch} role="group" aria-label="Pilih platform">
          <button
            type="button"
            aria-pressed={platform === "threads"}
            onClick={() => selectPlatform("threads")}
          >
            <ThreadsIcon size={15} /> Threads
          </button>
          <button
            type="button"
            aria-pressed={platform === "instagram"}
            onClick={() => selectPlatform("instagram")}
          >
            <InstagramIcon size={15} /> Instagram
          </button>
          <button type="button" aria-pressed={platform === "x"} onClick={() => selectPlatform("x")}>
            <XIcon size={15} /> X
          </button>
          <button
            type="button"
            aria-pressed={platform === "facebook"}
            onClick={() => selectPlatform("facebook")}
          >
            <FacebookIcon size={15} /> Facebook
          </button>
        </div>

        {onManageAccounts && (
          <button type="button" className={styles.manageAccountsBtn} onClick={onManageAccounts}>
            Kelola Akun <ArrowUpRight size={14} strokeWidth={1.7} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className={styles.platformPane} hidden={platform !== "threads"}>
        <ThreadsDashboard
          automation={automation}
          onManageAccounts={onManageAccounts}
          onManageProducts={onManageProducts}
        />
      </div>
      <div className={styles.platformPane} hidden={platform !== "instagram"}>
        <InstagramDashboard automation={automation} onManageAccounts={onManageAccounts} />
      </div>
      <div className={styles.platformPane} hidden={platform !== "x"}>
        <XDashboard automation={automation} onManageAccounts={onManageAccounts} />
      </div>
      {facebookOpened && (
        <div className={styles.platformPane} hidden={platform !== "facebook"}>
          <FacebookAgentPanel automation={automation} />
        </div>
      )}
    </div>
  );
}

function AgentWorkspaceWithStatus(props) {
  const automation = useAutomationStatus();
  return <AgentWorkspace automation={automation} {...props} />;
}

export default function AgentDashboard({
  automation: externalAutomation,
  onManageAccounts,
  onManageProducts,
}) {
  if (externalAutomation) {
    return (
      <AgentWorkspace
        automation={externalAutomation}
        onManageAccounts={onManageAccounts}
        onManageProducts={onManageProducts}
      />
    );
  }
  return (
    <AgentWorkspaceWithStatus
      onManageAccounts={onManageAccounts}
      onManageProducts={onManageProducts}
    />
  );
}

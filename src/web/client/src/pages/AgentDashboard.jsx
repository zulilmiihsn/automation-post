import { useState } from "react";
import { useAutomationStatus } from "../hooks/useAutomationStatus";
import ThreadsDashboard from "./ThreadsDashboard";
import InstagramDashboard from "./InstagramDashboard";
import XDashboard from "./XDashboard";
import FacebookAgentPanel from "./FacebookAgentPanel";
import { FacebookIcon, InstagramIcon, ThreadsIcon, XIcon } from "../components/ui/BrandIcons";
import styles from "./ThreadsDashboard.module.css";

export default function AgentDashboard({ onManageAccounts, onManageProducts }) {
  const [platform, setPlatform] = useState("threads");
  const [facebookOpened, setFacebookOpened] = useState(false);
  const automation = useAutomationStatus();
  function selectPlatform(value) {
    if (value === "facebook") setFacebookOpened(true);
    setPlatform(value);
  }
  return (
    <div className={styles.workspace}>
      <div className={styles.platformBar}>
        <div>
          <p className={styles.eyebrow}>PILIH RUANG KERJA</p>
          <p className={styles.muted}>Akun, kontrol, dan hasil tetap terpisah.</p>
        </div>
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
      </div>
      <div className={styles.platformPane} hidden={platform !== "threads"}>
        <ThreadsDashboard
          automation={automation}
          onManageAccounts={onManageAccounts}
          onManageProducts={onManageProducts}
        />
      </div>
      <div className={styles.platformPane} hidden={platform !== "instagram"}>
        <InstagramDashboard automation={automation} />
      </div>
      <div className={styles.platformPane} hidden={platform !== "x"}>
        <XDashboard automation={automation} />
      </div>
      {facebookOpened && (
        <div className={styles.platformPane} hidden={platform !== "facebook"}>
          <FacebookAgentPanel automation={automation} />
        </div>
      )}
    </div>
  );
}

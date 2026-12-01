import { useEffect, useRef } from "react";
import ThreadsAgentPanel from "./ThreadsAgentPanel";
import { useAutomationStatus } from "../hooks/useAutomationStatus";
import styles from "../pages/ThreadsDashboard.module.css";

// Retained for callers that explicitly need a dialog. The dashboard uses the
// same panel inline; native dialog owns focus trapping and focus restoration.
export default function ThreadsAgentModal({ onClose, busy = false }) {
  const ref = useRef(null);
  const automation = useAutomationStatus();
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  function requestClose() {
    ref.current?.close();
    onClose();
  }
  return (
    <dialog
      ref={ref}
      className={styles.modal}
      aria-label="Agent Threads"
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <header className={styles.modalHeader}>
        <h2>Agent Threads</h2>
        <button type="button" className="btn btn-outline" aria-label="Tutup" onClick={requestClose}>
          Tutup
        </button>
      </header>
      <ThreadsAgentPanel automation={automation} busy={busy} />
    </dialog>
  );
}

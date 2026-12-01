import { useCallback, useEffect, useState } from "react";
import { api } from "../services/api";

// One authoritative queue snapshot for both platform panels. Poll only after the
// previous request settles; a failed refresh never leaves a stale idle permission.
export function useAutomationStatus() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let controller;
    let active = true;
    let timer;
    async function load() {
      controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      try {
        const next = await api.getAutomationStatus(controller.signal);
        if (active) {
          setStatus(next);
          setError("");
        }
      } catch (failure) {
        if (active) {
          setStatus(null);
          setError(
            controller.signal.aborted
              ? "Pemeriksaan status antrean melewati batas waktu."
              : failure.message,
          );
        }
      } finally {
        clearTimeout(timeout);
        if (active) timer = setTimeout(load, 2500);
      }
    }
    timer = setTimeout(load, 0);
    return () => {
      active = false;
      clearTimeout(timer);
      controller?.abort();
    };
  }, [revision]);
  const refresh = useCallback(() => {
    setStatus(null);
    setError("");
    setRevision((value) => value + 1);
  }, []);
  return { status, error, ready: status !== null, refresh };
}

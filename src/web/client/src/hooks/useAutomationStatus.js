import { useCallback, useEffect, useState } from "react";
import { api } from "../services/api";

const BUSY_POLL_MS = 3000;
const IDLE_POLL_MS = 8000;
const REQUEST_TIMEOUT_MS = 10000;

// One authoritative queue snapshot for all panels. Skips polling while hidden,
// refreshes immediately on visibility restore, and adapts interval to activity.
export function useAutomationStatus() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let controller;
    let active = true;
    let timer = null;
    let inFlight = false;

    const isHidden = () => typeof document !== "undefined" && document.hidden === true;

    const schedule = (ms) => {
      clearTimeout(timer);
      timer = null;
      if (active && !isHidden()) {
        timer = setTimeout(load, ms);
      }
    };

    async function load() {
      if (!active || isHidden() || inFlight) return;
      inFlight = true;
      controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      let nextDelay = IDLE_POLL_MS;
      try {
        const next = await api.getAutomationStatus(controller.signal);
        if (active) {
          setStatus(next);
          setError("");
          nextDelay = next?.isAnyRunning ? BUSY_POLL_MS : IDLE_POLL_MS;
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
        inFlight = false;
        if (active && !isHidden()) {
          schedule(nextDelay);
        }
      }
    }

    const onVisibilityChange = () => {
      if (!active) return;
      if (isHidden()) {
        clearTimeout(timer);
        timer = null;
      } else if (!inFlight) {
        schedule(0);
      }
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }
    if (!isHidden()) {
      schedule(0);
    }

    return () => {
      active = false;
      clearTimeout(timer);
      controller?.abort();
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
    };
  }, [revision]);

  const refresh = useCallback(() => {
    setStatus(null);
    setError("");
    setRevision((value) => value + 1);
  }, []);

  return { status, error, ready: status !== null, refresh };
}

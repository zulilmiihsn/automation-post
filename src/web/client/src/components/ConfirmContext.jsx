import { createContext, useContext, useState, useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle } from "lucide-react";

const ConfirmContext = createContext(null);

// eslint-disable-next-line react-refresh/only-export-components
export function useConfirm() {
  return useContext(ConfirmContext);
}

export function ConfirmProvider({ children }) {
  const [confirmState, setConfirmState] = useState({
    isOpen: false,
    message: "",
    resolve: null,
  });

  const confirm = useCallback((message) => {
    return new Promise((resolve) => {
      setConfirmState({
        isOpen: true,
        message,
        resolve,
      });
    });
  }, []);

  const handleClose = (result) => {
    if (confirmState.resolve) {
      confirmState.resolve(result);
    }
    setConfirmState({ isOpen: false, message: "", resolve: null });
  };

  const okRef = useRef(null);

  useEffect(() => {
    if (!confirmState.isOpen) return;
    const onKey = (e) => {
      if (e.key === "Escape") handleClose(false);
    };
    window.addEventListener("keydown", onKey);
    const t = setTimeout(() => {
      if (okRef.current) okRef.current.focus();
    }, 50);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmState.isOpen]);

  const modalNode = confirmState.isOpen ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Konfirmasi"
      onClick={() => handleClose(false)}
      style={{
        position: "fixed",
        inset: 0,
        background: "var(--overlay-bg)",
        backdropFilter: "blur(8px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 10000,
        padding: "20px",
        animation: "modalFadeIn 0.16s var(--ease-out)",
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          background: "var(--card)",
          border: "1px solid var(--border)",
          borderRadius: "18px",
          width: "100%",
          maxWidth: "430px",
          display: "flex",
          flexDirection: "column",
          boxShadow: "var(--shadow-lg)",
          overflow: "hidden",
          animation: "modalScaleIn 0.2s var(--ease-spring)",
        }}
      >
        <div
          style={{
            padding: "24px 24px 20px",
            display: "flex",
            gap: "16px",
            alignItems: "flex-start",
          }}
        >
          <div
            style={{
              width: "44px",
              height: "44px",
              borderRadius: "12px",
              background: "var(--warning-soft)",
              border: "1px solid var(--warning-border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <AlertTriangle color="var(--warning)" size={20} aria-hidden="true" />
          </div>
          <div style={{ minWidth: 0, paddingTop: "2px" }}>
            <h3
              style={{
                fontSize: "16px",
                fontWeight: 600,
                color: "var(--text)",
                margin: "0 0 6px 0",
                letterSpacing: "-0.02em",
              }}
            >
              Konfirmasi
            </h3>
            <p
              style={{
                color: "var(--text-muted)",
                fontSize: "13.5px",
                lineHeight: 1.55,
                margin: 0,
              }}
            >
              {confirmState.message}
            </p>
          </div>
        </div>
        <div
          style={{
            padding: "14px 24px 18px",
            background: "var(--surface-tint-soft)",
            borderTop: "1px solid var(--border)",
            display: "flex",
            justifyContent: "flex-end",
            gap: "10px",
          }}
        >
          <button type="button" className="btn btn-outline" onClick={() => handleClose(false)}>
            Batal
          </button>
          <button
            ref={okRef}
            type="button"
            className="btn btn-primary"
            onClick={() => handleClose(true)}
          >
            Ya, Lanjutkan
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {modalNode &&
        (typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode)}
    </ConfirmContext.Provider>
  );
}

import { useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Loader2,
  PlugZap,
  Save,
  Trash2,
} from "lucide-react";
import { api } from "../../services/api";
import { isSafeHttpUrl } from "../../services/api/contentBank";
import { useToast } from "../ToastContext";
import { useConfirm } from "../ConfirmContext";
import styles from "./ApiIntegrationsPanel.module.css";

const SHORT_LABELS = {
  shopee: "Shopee",
  tiktok: "TikTok",
  youtube: "YouTube",
  ai: "AI",
  supabase: "Supabase",
};

const ADVANCED_KEYS = new Set([
  "SHOPEE_AFFILIATE_ENDPOINT",
  "TIKTOK_SHOP_API_BASE",
  "YOUTUBE_REDIRECT_URI",
]);

function buildInitialDrafts(groups) {
  const next = {};
  for (const group of groups || []) {
    for (const field of group.fields || []) {
      next[field.key] = field.isSecret ? "" : field.value || "";
    }
  }
  return next;
}

export default function ApiIntegrationsPanel({ initialGroup = "shopee", onSaved }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [groups, setGroups] = useState(null);
  const [activeGroupId, setActiveGroupId] = useState(initialGroup || "shopee");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [drafts, setDrafts] = useState({});
  const [revealed, setRevealed] = useState({});
  const [loadError, setLoadError] = useState("");
  const [savingGroup, setSavingGroup] = useState("");
  const [testingGroup, setTestingGroup] = useState("");
  const [testResult, setTestResult] = useState(null);
  const [deletingKey, setDeletingKey] = useState("");

  useEffect(() => {
    let active = true;
    api
      .getApiSecrets()
      .then((data) => {
        if (!active) return;
        const list = Array.isArray(data?.groups) ? data.groups : [];
        setGroups(list);
        setDrafts(buildInitialDrafts(list));
        setLoadError("");
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err?.message || "Gagal memuat konfigurasi API.");
      });
    return () => {
      active = false;
    };
  }, []);

  const handleFieldChange = (key, value) => {
    setDrafts((prev) => ({ ...prev, [key]: value }));
  };

  const handleToggleReveal = (key) => {
    setRevealed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSelectGroup = (id) => {
    setActiveGroupId(id);
    setShowAdvanced(false);
    setTestResult(null);
  };

  const handleTestGroup = async (group) => {
    if (testingGroup) return;
    setTestingGroup(group.id);
    setTestResult(null);
    try {
      const res = await api.testApiSecretGroup(group.id);
      setTestResult({
        groupId: group.id,
        ok: true,
        message: `${res?.message || "Terhubung"}${res?.latencyMs ? ` (${res.latencyMs}ms)` : ""}`,
      });
    } catch (err) {
      setTestResult({
        groupId: group.id,
        ok: false,
        message: err?.message || "Tes koneksi gagal.",
      });
    } finally {
      setTestingGroup("");
    }
  };

  const handleCopyText = async (value) => {
    try {
      await navigator.clipboard.writeText(value);
      toast?.success("Disalin");
    } catch {
      toast?.error("Gagal menyalin");
    }
  };

  const handleSaveGroup = async (event, group) => {
    event.preventDefault();
    if (savingGroup) return;
    setSavingGroup(group.id);
    try {
      const values = {};
      for (const field of group.fields || []) {
        const val = drafts[field.key] ?? "";
        if (field.isSecret && val.trim() === "") continue;
        values[field.key] = val;
      }

      const data = await api.saveApiSecrets({ values });
      const nextGroups = Array.isArray(data?.groups) ? data.groups : groups || [];
      setGroups(nextGroups);
      setDrafts((prev) => {
        const merged = { ...prev };
        const refreshed = buildInitialDrafts(nextGroups);
        for (const field of group.fields || []) {
          merged[field.key] = refreshed[field.key] ?? "";
        }
        return merged;
      });
      toast?.success("Tersimpan");
      onSaved?.();
    } catch (err) {
      toast?.error(err?.message || "Gagal menyimpan");
    } finally {
      setSavingGroup("");
    }
  };

  const handleDeleteSecret = async (field) => {
    const ok = await confirm(`Hapus ${field.label}?`);
    if (!ok) return;
    setDeletingKey(field.key);
    try {
      const data = await api.deleteApiSecret(field.key);
      const nextGroups = Array.isArray(data?.groups) ? data.groups : [];
      setGroups(nextGroups);
      setDrafts((prev) => ({ ...prev, [field.key]: "" }));
      toast?.success(`${field.label} dihapus`);
      onSaved?.();
    } catch (err) {
      toast?.error(err?.message || "Gagal menghapus");
    } finally {
      setDeletingKey("");
    }
  };

  if (loadError) {
    return (
      <div className={styles.shell}>
        <div className={styles.errorBar} role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{loadError}</span>
        </div>
      </div>
    );
  }

  if (!groups) {
    return (
      <div className={styles.shell} aria-busy="true">
        <div className={styles.skeletonBox} />
      </div>
    );
  }

  const activeGroup = groups.find((g) => g.id === activeGroupId) || groups[0];
  if (!activeGroup) return null;

  const isSaving = savingGroup === activeGroup.id;
  const primaryFields = (activeGroup.fields || []).filter((f) => !ADVANCED_KEYS.has(f.key));
  const advancedFields = (activeGroup.fields || []).filter((f) => ADVANCED_KEYS.has(f.key));
  const visibleFields = showAdvanced ? [...primaryFields, ...advancedFields] : primaryFields;

  return (
    <div className={styles.shell}>
      <div className={styles.pillBar} role="tablist" aria-label="Pilih integrasi API">
        {groups.map((group) => {
          const selected = group.id === activeGroup.id;
          return (
            <button
              key={group.id}
              type="button"
              role="tab"
              aria-selected={selected}
              className={`${styles.pillBtn} ${selected ? styles.pillBtnActive : ""}`}
              onClick={() => handleSelectGroup(group.id)}
            >
              <span
                className={`${styles.dot} ${group.configured ? styles.dotActive : ""}`}
                aria-hidden="true"
              />
              <span>{SHORT_LABELS[group.id] || group.title}</span>
            </button>
          );
        })}
      </div>

      <form className={styles.card} onSubmit={(event) => handleSaveGroup(event, activeGroup)}>
        <header className={styles.cardHead}>
          <div className={styles.titleRow}>
            <h3 className={styles.title}>{activeGroup.title}</h3>
            <span
              className={`${styles.statusPill} ${activeGroup.configured ? styles.statusPillReady : ""}`}
            >
              {activeGroup.configured ? (
                <>
                  <Check size={11} aria-hidden="true" />
                  <span>Aktif</span>
                </>
              ) : (
                <span>Belum aktif</span>
              )}
            </span>
          </div>

          {isSafeHttpUrl(activeGroup.docsUrl) && (
            <a
              href={activeGroup.docsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.portalLink}
            >
              <span>Portal</span>
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          )}
        </header>

        <div className={styles.fieldsStack}>
          {visibleFields.map((field) => {
            const inputId = `secret-${field.key}`;
            const isRevealed = Boolean(revealed[field.key]);
            const isDeleting = deletingKey === field.key;

            return (
              <div key={field.key} className={styles.field}>
                <div className={styles.fieldTop}>
                  <label htmlFor={inputId} className={styles.fieldLabel}>
                    {field.label}
                  </label>
                  {field.isSecret && field.configured && (
                    <span className={styles.maskedChip}>{field.maskedValue}</span>
                  )}
                </div>

                <div className={styles.inputRow}>
                  {Array.isArray(field.options) && field.options.length > 0 ? (
                    <select
                      id={inputId}
                      className={styles.select}
                      value={drafts[field.key] || field.options[0]}
                      onChange={(e) => handleFieldChange(field.key, e.target.value)}
                      disabled={isSaving}
                    >
                      {field.options.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id={inputId}
                      type={field.isSecret && !isRevealed ? "password" : "text"}
                      className={styles.input}
                      value={drafts[field.key] ?? ""}
                      onChange={(e) => handleFieldChange(field.key, e.target.value)}
                      placeholder={
                        field.isSecret && field.configured ? "Tersimpan" : field.placeholder
                      }
                      autoComplete="off"
                      spellCheck="false"
                      disabled={isSaving}
                    />
                  )}

                  {field.key === "YOUTUBE_REDIRECT_URI" && (
                    <button
                      type="button"
                      className={styles.iconAction}
                      onClick={() =>
                        handleCopyText(
                          drafts[field.key] || "http://127.0.0.1:3000/api/youtube/oauth/callback",
                        )
                      }
                      aria-label="Salin Redirect URI"
                      title="Salin Redirect URI"
                    >
                      <Copy size={15} aria-hidden="true" />
                    </button>
                  )}

                  {field.isSecret && (
                    <button
                      type="button"
                      className={styles.iconAction}
                      onClick={() => handleToggleReveal(field.key)}
                      aria-label={isRevealed ? "Sembunyikan" : "Tampilkan"}
                      title={isRevealed ? "Sembunyikan" : "Tampilkan"}
                    >
                      {isRevealed ? (
                        <EyeOff size={15} aria-hidden="true" />
                      ) : (
                        <Eye size={15} aria-hidden="true" />
                      )}
                    </button>
                  )}

                  {field.configured && !field.options && (
                    <button
                      type="button"
                      className={`${styles.iconAction} ${styles.iconActionDanger}`}
                      onClick={() => handleDeleteSecret(field)}
                      disabled={isSaving || Boolean(deletingKey)}
                      aria-label={`Hapus ${field.label}`}
                      title="Hapus"
                    >
                      {isDeleting ? (
                        <Loader2 size={15} className={styles.spin} aria-hidden="true" />
                      ) : (
                        <Trash2 size={15} aria-hidden="true" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {advancedFields.length > 0 && (
            <button
              type="button"
              className={styles.advancedToggle}
              onClick={() => setShowAdvanced((prev) => !prev)}
            >
              {showAdvanced ? (
                <ChevronUp size={14} aria-hidden="true" />
              ) : (
                <ChevronDown size={14} aria-hidden="true" />
              )}
              <span>Lanjutan</span>
            </button>
          )}
        </div>

        {testResult && testResult.groupId === activeGroup.id && (
          <div
            className={`${styles.testBanner} ${testResult.ok ? styles.testBannerOk : styles.testBannerErr}`}
            role="status"
          >
            {testResult.ok ? (
              <Check size={14} aria-hidden="true" />
            ) : (
              <AlertCircle size={14} aria-hidden="true" />
            )}
            <span>{testResult.message}</span>
          </div>
        )}

        <footer className={styles.cardFooter}>
          <button
            type="button"
            className={styles.testBtn}
            onClick={() => handleTestGroup(activeGroup)}
            disabled={isSaving || Boolean(testingGroup)}
          >
            {testingGroup === activeGroup.id ? (
              <Loader2 size={14} className={styles.spin} aria-hidden="true" />
            ) : (
              <PlugZap size={14} aria-hidden="true" />
            )}
            <span>Tes Koneksi</span>
          </button>
          <button type="submit" className={styles.saveBtn} disabled={isSaving}>
            {isSaving ? (
              <Loader2 size={14} className={styles.spin} aria-hidden="true" />
            ) : (
              <Save size={14} aria-hidden="true" />
            )}
            <span>Simpan</span>
          </button>
        </footer>
      </form>
    </div>
  );
}

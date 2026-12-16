import { useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Save,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { api } from "../../services/api";
import { isSafeHttpUrl } from "../../services/api/contentBank";
import { useToast } from "../ToastContext";
import { useConfirm } from "../ConfirmContext";
import styles from "./ApiIntegrationsPanel.module.css";

function buildInitialDrafts(groups) {
  const next = {};
  for (const group of groups || []) {
    for (const field of group.fields || []) {
      next[field.key] = field.isSecret ? "" : field.value || "";
    }
  }
  return next;
}

export default function ApiIntegrationsPanel({ onSaved }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [groups, setGroups] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [revealed, setRevealed] = useState({});
  const [loadError, setLoadError] = useState("");
  const [savingGroup, setSavingGroup] = useState("");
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
      toast?.success(`${group.title} tersimpan dan langsung aktif`);
      onSaved?.();
    } catch (err) {
      toast?.error(err?.message || `Gagal menyimpan ${group.title}`);
    } finally {
      setSavingGroup("");
    }
  };

  const handleDeleteSecret = async (field) => {
    const ok = await confirm(`Hapus kredensial ${field.label} (${field.key}) dari .env lokal?`);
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
      toast?.error(err?.message || "Gagal menghapus kredensial");
    } finally {
      setDeletingKey("");
    }
  };

  if (loadError) {
    return (
      <div className={styles.errorBar} role="alert">
        <AlertCircle size={16} aria-hidden="true" />
        <span>{loadError}</span>
      </div>
    );
  }

  if (!groups) {
    return (
      <div className={styles.stack} aria-busy="true">
        <div className={styles.skeletonBox} />
        <div className={styles.skeletonBox} />
      </div>
    );
  }

  return (
    <div className={styles.stack}>
      <div className={styles.notice}>
        <ShieldCheck size={16} aria-hidden="true" style={{ flexShrink: 0, marginTop: 2 }} />
        <div>
          <strong>Penyimpanan Lokal Aman:</strong> Semua key disimpan langsung ke file{" "}
          <code>.env</code> di komputer ini dan aktif seketika tanpa restart server. Nilai secret
          bersifat write-only (tidak dikirim balik ke browser). Kosongkan kolom secret bila tidak
          ingin mengganti nilainya.
        </div>
      </div>

      {groups.map((group) => {
        const isSaving = savingGroup === group.id;
        return (
          <form
            key={group.id}
            className={styles.groupCard}
            onSubmit={(event) => handleSaveGroup(event, group)}
          >
            <header className={styles.groupHead}>
              <div className={styles.groupTitleWrap}>
                <div className={styles.groupTitleRow}>
                  <h3 className={styles.groupTitle}>{group.title}</h3>
                  <span
                    className={`${styles.statusPill} ${group.configured ? styles.statusPillReady : ""}`}
                  >
                    {group.configured ? (
                      <>
                        <Check size={11} aria-hidden="true" />
                        <span>Terhubung</span>
                      </>
                    ) : (
                      <>
                        <KeyRound size={11} aria-hidden="true" />
                        <span>Belum Aktif</span>
                      </>
                    )}
                  </span>
                </div>
                <p className={styles.groupDesc}>{group.description}</p>
              </div>

              {isSafeHttpUrl(group.docsUrl) && (
                <a
                  href={group.docsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.portalLink}
                >
                  <span>Buka Portal</span>
                  <ExternalLink size={12} aria-hidden="true" />
                </a>
              )}
            </header>

            <div className={styles.fieldsGrid}>
              {(group.fields || []).map((field) => {
                const inputId = `secret-${field.key}`;
                const isRevealed = Boolean(revealed[field.key]);
                const isDeleting = deletingKey === field.key;

                return (
                  <div key={field.key} className={styles.field}>
                    <div className={styles.fieldTop}>
                      <label htmlFor={inputId} className={styles.fieldLabel}>
                        {field.label}
                      </label>
                      <span className={styles.envKeyTag}>{field.key}</span>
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
                            field.isSecret && field.configured
                              ? "Tersimpan (kosongkan bila tidak diganti)"
                              : field.placeholder
                          }
                          autoComplete="off"
                          spellCheck="false"
                          disabled={isSaving}
                        />
                      )}

                      {field.isSecret && (
                        <button
                          type="button"
                          className={styles.iconAction}
                          onClick={() => handleToggleReveal(field.key)}
                          aria-label={isRevealed ? "Sembunyikan input" : "Tampilkan input"}
                          title={isRevealed ? "Sembunyikan" : "Tampilkan"}
                        >
                          {isRevealed ? (
                            <EyeOff size={14} aria-hidden="true" />
                          ) : (
                            <Eye size={14} aria-hidden="true" />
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
                          title={`Hapus ${field.key}`}
                        >
                          {isDeleting ? (
                            <Loader2 size={14} className={styles.spin} aria-hidden="true" />
                          ) : (
                            <Trash2 size={14} aria-hidden="true" />
                          )}
                        </button>
                      )}
                    </div>

                    {field.isSecret && field.configured && (
                      <span className={styles.maskedHint}>
                        Aktif: <code className={styles.maskedCode}>{field.maskedValue}</code>
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            <div className={styles.groupFooter}>
              <button type="submit" className={styles.saveBtn} disabled={isSaving}>
                {isSaving ? (
                  <Loader2 size={14} className={styles.spin} aria-hidden="true" />
                ) : (
                  <Save size={14} aria-hidden="true" />
                )}
                <span>Simpan {group.title.split(" ")[0]}</span>
              </button>
            </div>
          </form>
        );
      })}
    </div>
  );
}

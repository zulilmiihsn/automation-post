import { useCallback, useEffect, useMemo, useState } from "react";
import { Bookmark, Check, Film, ImageOff, Loader2, Plus, Search, Trash2, X } from "lucide-react";
import Modal from "../ui/Modal";
import { FacebookIcon, InstagramIcon, ThreadsIcon, XIcon, YouTubeIcon } from "../ui/BrandIcons";
import { api } from "../../services/api";
import { contentBankApi } from "../../services/api/contentBank";
import { useToast } from "../ToastContext";
import styles from "./AccountTargetPickerModal.module.css";

const PLATFORMS = [
  { key: "threads", label: "Threads", Icon: ThreadsIcon },
  { key: "x", label: "X", Icon: XIcon },
  { key: "instagram", label: "Instagram", Icon: InstagramIcon },
  { key: "youtube", label: "YouTube", Icon: YouTubeIcon },
  { key: "facebook", label: "Facebook", Icon: FacebookIcon },
];

function targetKey(channel, accountId) {
  return `${String(channel || "").toLowerCase()}:${String(accountId || "")}`;
}

function normalizeTargets(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const channel = String(item?.channel || "").toLowerCase();
    const accountId = String(item?.accountId ?? item?.account_id ?? "").trim();
    if (!channel || !accountId) continue;
    const key = targetKey(channel, accountId);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ channel, accountId });
  }
  return out;
}

function normalizeAccountList(channel, rows) {
  if (!Array.isArray(rows)) return [];
  return rows.map((acc) => {
    const rawUsername = acc.username ? String(acc.username).trim().replace(/^@/, "") : "";
    const handle = rawUsername ? `@${rawUsername}` : "";
    const displayName = String(acc.fbName || acc.name || handle || acc.id || "").trim();
    return {
      channel,
      accountId: String(acc.id),
      name: displayName,
      handle,
      linked: Boolean(acc.linked),
      isActive: acc.isActive !== false && acc.is_active !== false,
    };
  });
}

function AccountTargetPickerBody({ initialTargets, hasImage, hasVideo, onApply, onClose }) {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState("threads");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [accountsByPlatform, setAccountsByPlatform] = useState({
    threads: [],
    x: [],
    instagram: [],
    youtube: [],
    facebook: [],
  });
  const [presets, setPresets] = useState([]);
  const [selected, setSelected] = useState(() => normalizeTargets(initialTargets));
  const [savingPresetMode, setSavingPresetMode] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [presetBusy, setPresetBusy] = useState(false);
  const [deletingPresetId, setDeletingPresetId] = useState("");

  useEffect(() => {
    let active = true;
    async function loadAll() {
      const [threadsRes, xRes, igRes, ytRes, fbRes, presetRes] = await Promise.allSettled([
        api.getThreadsAccounts(),
        api.getXAccounts(),
        api.getInstagramAccounts(),
        api.getYouTubeAccounts(),
        api.getAccounts(),
        contentBankApi.getAccountPresets(),
      ]);
      if (!active) return;

      setAccountsByPlatform({
        threads: normalizeAccountList(
          "threads",
          threadsRes.status === "fulfilled" ? threadsRes.value : [],
        ),
        x: normalizeAccountList("x", xRes.status === "fulfilled" ? xRes.value : []),
        instagram: normalizeAccountList(
          "instagram",
          igRes.status === "fulfilled" ? igRes.value : [],
        ),
        youtube: normalizeAccountList("youtube", ytRes.status === "fulfilled" ? ytRes.value : []),
        facebook: normalizeAccountList("facebook", fbRes.status === "fulfilled" ? fbRes.value : []),
      });

      const presetRows =
        presetRes.status === "fulfilled" && Array.isArray(presetRes.value) ? presetRes.value : [];
      setPresets(presetRows);
      setLoading(false);
    }

    loadAll();
    return () => {
      active = false;
    };
  }, []);

  const selectedKeys = useMemo(
    () => new Set(selected.map((t) => targetKey(t.channel, t.accountId))),
    [selected],
  );

  const countByPlatform = useMemo(() => {
    const counts = { threads: 0, x: 0, instagram: 0, youtube: 0, facebook: 0 };
    for (const item of selected) {
      if (counts[item.channel] !== undefined) {
        counts[item.channel] += 1;
      }
    }
    return counts;
  }, [selected]);

  const linkedAccountKeys = useMemo(() => {
    const set = new Set();
    for (const platform of PLATFORMS) {
      for (const acc of accountsByPlatform[platform.key] || []) {
        if (acc.linked && acc.isActive) {
          set.add(targetKey(acc.channel, acc.accountId));
        }
      }
    }
    return set;
  }, [accountsByPlatform]);

  const toggleTarget = useCallback(
    (acc) => {
      if (!acc.linked || !acc.isActive) return;
      const key = targetKey(acc.channel, acc.accountId);
      const exists = selectedKeys.has(key);
      if (!exists && acc.channel === "instagram" && !hasImage) {
        return;
      }
      if (!exists && acc.channel === "youtube" && !hasVideo) {
        return;
      }
      setSelected((prev) => {
        if (prev.some((item) => targetKey(item.channel, item.accountId) === key)) {
          return prev.filter((item) => targetKey(item.channel, item.accountId) !== key);
        }
        return [...prev, { channel: acc.channel, accountId: acc.accountId }];
      });
    },
    [hasImage, hasVideo, selectedKeys],
  );

  const applyPreset = useCallback(
    (preset) => {
      const normalized = normalizeTargets(preset?.targets);
      let skippedIg = 0;
      let skippedYt = 0;
      let skippedUnlinked = 0;
      const eligible = [];

      for (const item of normalized) {
        if (item.channel === "instagram" && !hasImage) {
          skippedIg += 1;
          continue;
        }
        if (item.channel === "youtube" && !hasVideo) {
          skippedYt += 1;
          continue;
        }
        const key = targetKey(item.channel, item.accountId);
        if (!loading && linkedAccountKeys.size > 0 && !linkedAccountKeys.has(key)) {
          skippedUnlinked += 1;
          continue;
        }
        eligible.push(item);
      }

      setSelected(eligible);
      if (skippedIg > 0) {
        toast?.info("Target Instagram dilewati karena konten belum punya foto");
      } else if (skippedYt > 0) {
        toast?.info("Target YouTube dilewati karena konten belum punya video");
      } else if (skippedUnlinked > 0) {
        toast?.info(`${skippedUnlinked} akun belum terhubung dilewati`);
      }
    },
    [hasImage, hasVideo, linkedAccountKeys, loading, toast],
  );

  const handleSavePreset = async (event) => {
    event.preventDefault();
    const trimmed = presetName.trim();
    if (!trimmed || selected.length === 0 || presetBusy) return;
    setPresetBusy(true);
    try {
      const created = await contentBankApi.createAccountPreset({
        name: trimmed,
        targets: selected,
      });
      if (created && created.id) {
        setPresets((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
      } else {
        const refreshed = await contentBankApi.getAccountPresets();
        setPresets(Array.isArray(refreshed) ? refreshed : []);
      }
      setPresetName("");
      setSavingPresetMode(false);
      toast?.success("Paket akun tersimpan");
    } catch (err) {
      toast?.error(err.message || "Gagal menyimpan paket akun");
    } finally {
      setPresetBusy(false);
    }
  };

  const handleDeletePreset = async (event, id) => {
    event.stopPropagation();
    if (!id || deletingPresetId) return;
    setDeletingPresetId(String(id));
    try {
      await contentBankApi.deleteAccountPreset(id);
      setPresets((prev) => prev.filter((item) => String(item.id) !== String(id)));
      toast?.success("Paket akun dihapus");
    } catch (err) {
      toast?.error(err.message || "Gagal menghapus paket akun");
    } finally {
      setDeletingPresetId("");
    }
  };

  const isPresetActive = (preset) => {
    const normalized = normalizeTargets(preset?.targets).filter(
      (t) => !(t.channel === "instagram" && !hasImage) && !(t.channel === "youtube" && !hasVideo),
    );
    if (normalized.length === 0 || normalized.length !== selected.length) return false;
    return normalized.every((t) => selectedKeys.has(targetKey(t.channel, t.accountId)));
  };

  const filteredAccounts = useMemo(() => {
    const list = accountsByPlatform[activeTab] || [];
    const query = search.trim().toLowerCase();
    if (!query) return list;
    return list.filter(
      (acc) => acc.name.toLowerCase().includes(query) || acc.handle.toLowerCase().includes(query),
    );
  }, [accountsByPlatform, activeTab, search]);

  const handleApply = () => {
    const valid = selected.filter(
      (item) =>
        (hasImage || item.channel !== "instagram") && (hasVideo || item.channel !== "youtube"),
    );
    onApply?.(valid);
    onClose?.();
  };

  return (
    <>
      <div className={styles.bodyStack}>
        <section className={styles.presetStrip} aria-label="Paket akun tersimpan">
          <div className={styles.presetLabel}>
            <Bookmark size={13} aria-hidden="true" />
            <span>Paket Akun</span>
          </div>

          <div className={styles.presetChips}>
            {presets.map((preset) => {
              const active = isPresetActive(preset);
              const targetCount = Array.isArray(preset.targets) ? preset.targets.length : 0;
              const isDeleting = deletingPresetId === String(preset.id);
              return (
                <div
                  key={preset.id}
                  className={`${styles.presetChip} ${active ? styles.presetChipActive : ""}`}
                >
                  <button
                    type="button"
                    className={styles.presetChipBtn}
                    onClick={() => applyPreset(preset)}
                    title={`Terapkan ${preset.name}`}
                  >
                    <span>{preset.name}</span>
                    <span className={styles.presetCount}>{targetCount}</span>
                  </button>
                  <button
                    type="button"
                    className={styles.presetDeleteBtn}
                    onClick={(e) => handleDeletePreset(e, preset.id)}
                    disabled={isDeleting}
                    aria-label={`Hapus preset ${preset.name}`}
                    title="Hapus preset"
                  >
                    {isDeleting ? (
                      <Loader2 size={11} className={styles.spin} aria-hidden="true" />
                    ) : (
                      <Trash2 size={11} aria-hidden="true" />
                    )}
                  </button>
                </div>
              );
            })}

            {savingPresetMode ? (
              <form className={styles.inlinePresetForm} onSubmit={handleSavePreset}>
                <input
                  type="text"
                  className={styles.inlinePresetInput}
                  placeholder="Nama paket akun..."
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  maxLength={40}
                  autoFocus
                  disabled={presetBusy}
                />
                <button
                  type="submit"
                  className={styles.inlineSaveBtn}
                  disabled={presetBusy || !presetName.trim() || selected.length === 0}
                >
                  {presetBusy ? (
                    <Loader2 size={12} className={styles.spin} aria-hidden="true" />
                  ) : (
                    "Simpan"
                  )}
                </button>
                <button
                  type="button"
                  className={styles.inlineCancelBtn}
                  onClick={() => {
                    setSavingPresetMode(false);
                    setPresetName("");
                  }}
                  aria-label="Batal simpan preset"
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </form>
            ) : (
              <button
                type="button"
                className={styles.addPresetBtn}
                onClick={() => setSavingPresetMode(true)}
                disabled={selected.length === 0}
                title={
                  selected.length === 0
                    ? "Centang minimal 1 akun buat disimpan jadi paket"
                    : "Simpan pilihan akun ini biar gampang dipakai lagi"
                }
              >
                <Plus size={12} aria-hidden="true" />
                <span>Simpan Paket</span>
              </button>
            )}
          </div>
        </section>

        <div className={styles.controlsRow}>
          <div className={styles.tabs} role="tablist" aria-label="Platform akun">
            {PLATFORMS.map((platform) => {
              const Icon = platform.Icon;
              const active = activeTab === platform.key;
              const count = countByPlatform[platform.key] || 0;
              const needsPhoto = platform.key === "instagram" && !hasImage;
              return (
                <button
                  key={platform.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  className={`${styles.tabBtn} ${active ? styles.tabBtnActive : ""}`}
                  onClick={() => setActiveTab(platform.key)}
                >
                  <Icon size={14} />
                  <span>{platform.label}</span>
                  {count > 0 && <span className={styles.tabBadge}>{count}</span>}
                  {needsPhoto && <span className={styles.photoReqChip}>Perlu foto</span>}
                  {platform.key === "youtube" && !hasVideo && (
                    <span className={styles.photoReqChip}>Perlu video</span>
                  )}
                </button>
              );
            })}
          </div>

          <div className={styles.searchWrap}>
            <Search size={14} className={styles.searchIcon} aria-hidden="true" />
            <input
              type="text"
              className={styles.searchInput}
              placeholder="Cari akun..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Cari akun"
            />
            {search && (
              <button
                type="button"
                className={styles.searchClear}
                onClick={() => setSearch("")}
                aria-label="Hapus pencarian"
              >
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {activeTab === "instagram" && !hasImage && (
          <div className={styles.photoNotice}>
            <ImageOff size={14} aria-hidden="true" />
            <span>Instagram perlu foto untuk diposting</span>
          </div>
        )}

        {activeTab === "youtube" && !hasVideo && (
          <div className={styles.photoNotice}>
            <Film size={14} aria-hidden="true" />
            <span>YouTube perlu video (.mp4 / .mov / .webm) untuk diupload</span>
          </div>
        )}

        <div className={styles.accountGrid} aria-busy={loading}>
          {loading ? (
            <>
              <div className={styles.skeletonCard} />
              <div className={styles.skeletonCard} />
              <div className={styles.skeletonCard} />
              <div className={styles.skeletonCard} />
            </>
          ) : filteredAccounts.length === 0 ? (
            <div className={styles.emptyState}>
              <span>
                {search
                  ? "Akun tidak ditemukan"
                  : `Belum ada akun ${PLATFORMS.find((p) => p.key === activeTab)?.label || ""}`}
              </span>
            </div>
          ) : (
            filteredAccounts.map((acc) => {
              const key = targetKey(acc.channel, acc.accountId);
              const checked = selectedKeys.has(key);
              const blockedByPhoto = acc.channel === "instagram" && !hasImage && !checked;
              const blockedByVideo = acc.channel === "youtube" && !hasVideo && !checked;
              const disabled = !acc.linked || !acc.isActive || blockedByPhoto || blockedByVideo;
              const primaryLabel = acc.handle || acc.name;
              const secondaryLabel = acc.handle && acc.name !== acc.handle ? acc.name : "";

              return (
                <button
                  key={key}
                  type="button"
                  role="checkbox"
                  aria-checked={checked}
                  disabled={disabled}
                  className={`${styles.accountCard} ${checked ? styles.accountCardSelected : ""}`}
                  onClick={() => toggleTarget(acc)}
                >
                  <span
                    className={`${styles.checkBox} ${checked ? styles.checkBoxChecked : ""}`}
                    aria-hidden="true"
                  >
                    {checked && <Check size={12} strokeWidth={2.8} />}
                  </span>

                  <span className={styles.accountInfo}>
                    <span className={styles.accountName}>{primaryLabel}</span>
                    {secondaryLabel && <span className={styles.accountSub}>{secondaryLabel}</span>}
                  </span>

                  <span className={styles.statusPill}>
                    <span
                      className={`${styles.statusDot} ${acc.linked ? styles.dotLinked : styles.dotUnlinked}`}
                      aria-hidden="true"
                    />
                    <span>
                      {acc.linked ? (acc.isActive ? "Terhubung" : "Tidak aktif") : "Belum login"}
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>

      <footer className={styles.modalFooter}>
        <div className={styles.footerLeft}>
          <span className={styles.selectedSummary}>{selected.length} dipilih</span>
          {selected.length > 0 && (
            <button type="button" className={styles.resetBtn} onClick={() => setSelected([])}>
              Reset
            </button>
          )}
        </div>
        <div className={styles.footerRight}>
          <button type="button" className={styles.secondaryBtn} onClick={onClose}>
            Batal
          </button>
          <button type="button" className={styles.primaryBtn} onClick={handleApply}>
            Pakai ({selected.length})
          </button>
        </div>
      </footer>
    </>
  );
}

export default function AccountTargetPickerModal({
  open,
  onClose,
  initialTargets = [],
  hasImage = false,
  hasVideo = false,
  onApply,
  title = "Pilih Tujuan Akun",
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} size="lg">
      {open && (
        <AccountTargetPickerBody
          initialTargets={initialTargets}
          hasImage={hasImage}
          hasVideo={hasVideo}
          onApply={onApply}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}

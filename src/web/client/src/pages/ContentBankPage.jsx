import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Clock,
  ExternalLink,
  FileText,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Upload,
  Users,
  X,
  XCircle,
} from "lucide-react";
import Modal from "../components/ui/Modal";
import {
  FacebookIcon,
  InstagramIcon,
  ThreadsIcon,
  XIcon,
  YouTubeIcon,
} from "../components/ui/BrandIcons";
import AccountTargetPickerModal from "../components/common/AccountTargetPickerModal";
import { useToast } from "../components/ToastContext";
import { useConfirm } from "../components/ConfirmContext";
import { api } from "../services/api";
import {
  contentBankApi,
  formatScheduleTime,
  isSafeHttpUrl,
  parseApiDate,
  resolveAssetUrl,
  toDatetimeLocalValue,
} from "../services/api/contentBank";
import { channelStatusTone, formatChannelStatus } from "../utils/channelStatus";
import styles from "./ContentBankPage.module.css";

const PLATFORM_META = {
  threads: { label: "Threads", short: "Threads", Icon: ThreadsIcon },
  x: { label: "X", short: "X", Icon: XIcon },
  instagram: { label: "Instagram", short: "IG", Icon: InstagramIcon },
  youtube: { label: "YouTube", short: "YT", Icon: YouTubeIcon },
  facebook: { label: "Facebook", short: "FB", Icon: FacebookIcon },
};

const PLATFORM_FILTERS = [
  { key: "threads", label: "Threads", Icon: ThreadsIcon },
  { key: "x", label: "X", Icon: XIcon },
  { key: "instagram", label: "IG", Icon: InstagramIcon, color: "#e1306c" },
  { key: "youtube", label: "YT", Icon: YouTubeIcon, color: "#ff0000" },
  { key: "facebook", label: "FB", Icon: FacebookIcon, color: "#1877f2" },
];

const STATUS_FILTERS = [
  { key: "draft", label: "Draft", tone: "muted" },
  { key: "scheduled", label: "Terjadwal", tone: "info" },
  { key: "verified", label: "Sudah Tayang", tone: "ok" },
  { key: "unverified", label: "Belum Dipastikan", tone: "warn" },
  { key: "failed", label: "Gagal", tone: "err" },
];

const VERIFIED_SET = new Set(["published", "submitted", "completed", "verified"]);
const SCHEDULED_SET = new Set(["scheduled", "pending", "running", "posting"]);
const UNVERIFIED_SET = new Set(["unverified", "uncertain"]);
const FAILED_SET = new Set(["failed", "error"]);

function accountKey(channel, accountId) {
  return `${String(channel || "").toLowerCase()}:${String(accountId || "")}`;
}

function normalizeStatus(status) {
  return String(status || "")
    .trim()
    .toLowerCase();
}

function deriveItemStatus(item) {
  const targets = Array.isArray(item?.targets) ? item.targets : [];
  if (targets.length === 0) {
    return normalizeStatus(item?.status) || "draft";
  }
  const statuses = targets.map((t) => normalizeStatus(t.status) || "draft");
  if (statuses.some((s) => FAILED_SET.has(s))) return "failed";
  if (statuses.some((s) => UNVERIFIED_SET.has(s))) return "unverified";
  if (statuses.some((s) => SCHEDULED_SET.has(s))) return "scheduled";
  if (statuses.every((s) => VERIFIED_SET.has(s))) return "verified";
  if (statuses.some((s) => VERIFIED_SET.has(s))) return "verified";
  return normalizeStatus(item?.status) || "draft";
}

function formatStatusLabel(status) {
  const norm = normalizeStatus(status);
  if (!norm || norm === "draft") return "Draft";
  return formatChannelStatus(norm);
}

function matchesStatusFilter(item, filterKey) {
  if (!filterKey) return true;
  const targets = Array.isArray(item?.targets) ? item.targets : [];
  const allStatuses = [
    deriveItemStatus(item),
    ...targets.map((t) => normalizeStatus(t.status) || "draft"),
  ];

  if (filterKey === "draft") {
    return (
      allStatuses.includes("draft") ||
      (targets.length === 0 && (!item.status || normalizeStatus(item.status) === "draft"))
    );
  }
  if (filterKey === "scheduled") return allStatuses.some((s) => SCHEDULED_SET.has(s));
  if (filterKey === "verified") return allStatuses.some((s) => VERIFIED_SET.has(s));
  if (filterKey === "unverified") return allStatuses.some((s) => UNVERIFIED_SET.has(s));
  if (filterKey === "failed") return allStatuses.some((s) => FAILED_SET.has(s));
  return true;
}

function pickEarliestSchedule(targets) {
  if (!Array.isArray(targets)) return null;
  let earliest = null;
  for (const t of targets) {
    const parsed = parseApiDate(t?.scheduled_at);
    if (!parsed) continue;
    const ms = parsed.getTime();
    if (!earliest || ms < earliest.ms) {
      earliest = { ms, raw: t.scheduled_at };
    }
  }
  return earliest ? earliest.raw : null;
}

function buildAccountCatalog(threads, x, instagram, facebook, youtube = []) {
  const map = new Map();
  const ingest = (channel, rows) => {
    if (!Array.isArray(rows)) return;
    for (const acc of rows) {
      const username = acc.username ? String(acc.username).trim().replace(/^@/, "") : "";
      const handle = username ? `@${username}` : "";
      const label =
        acc.channel_title || handle || String(acc.fbName || acc.name || acc.id || "").trim();
      map.set(accountKey(channel, acc.id), {
        channel,
        accountId: String(acc.id),
        label,
        linked: Boolean(acc.linked),
      });
    }
  };
  ingest("threads", threads);
  ingest("x", x);
  ingest("instagram", instagram);
  ingest("youtube", youtube);
  ingest("facebook", facebook);
  return map;
}

function canPublishTarget(status) {
  const norm = normalizeStatus(status);
  return !norm || norm === "draft" || SCHEDULED_SET.has(norm) || FAILED_SET.has(norm);
}

function canCancelTarget(status) {
  return SCHEDULED_SET.has(normalizeStatus(status));
}

function ContentEditorBody({ editingItem, accountCatalog, onSaved, onClose }) {
  const toast = useToast();
  const fileInputRef = useRef(null);
  const videoInputRef = useRef(null);

  const initialTargets = useMemo(() => {
    const raw = Array.isArray(editingItem?.targets) ? editingItem.targets : [];
    return raw.map((t) => ({
      channel: String(t.channel || "").toLowerCase(),
      accountId: String(t.account_id ?? t.accountId ?? ""),
    }));
  }, [editingItem]);

  const initialYtMeta = editingItem?.youtube_meta || {};
  const [title, setTitle] = useState(editingItem?.title || "");
  const [text, setText] = useState(editingItem?.text || "");
  const [imagePath, setImagePath] = useState(editingItem?.image_path || "");
  const [videoPath, setVideoPath] = useState(editingItem?.video_path || "");
  const [ytFormat, setYtFormat] = useState(initialYtMeta.format === "video" ? "video" : "shorts");
  const [ytPrivacy, setYtPrivacy] = useState(initialYtMeta.privacyStatus || "private");
  const [ytTags, setYtTags] = useState(
    Array.isArray(initialYtMeta.tags) ? initialYtMeta.tags.join(", ") : "",
  );
  const [targets, setTargets] = useState(initialTargets);
  const [scheduleAt, setScheduleAt] = useState(() =>
    toDatetimeLocalValue(pickEarliestSchedule(editingItem?.targets)),
  );
  const [uploading, setUploading] = useState(false);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  const hasX = targets.some((t) => t.channel === "x");
  const hasThreads = targets.some((t) => t.channel === "threads");
  const hasYouTube = targets.some((t) => t.channel === "youtube");
  const charCount = text.length;
  const xOverflow = hasX && charCount > 280;
  const threadsOverflow = hasThreads && charCount > 500;

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("photos", file);
      const data = await api.uploadPhotos(formData);
      const firstFile = data?.files?.[0];
      if (!firstFile) {
        throw new Error("Gagal upload foto");
      }
      setImagePath(`/assets/${firstFile}`);
    } catch (err) {
      toast?.error(err.message || "Gagal upload foto");
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveImage = () => {
    setImagePath("");
    const hadIg = targets.some((t) => t.channel === "instagram");
    if (hadIg) {
      setTargets((prev) => prev.filter((t) => t.channel !== "instagram"));
      toast?.info("Target Instagram dilepas karena foto dihapus");
    }
  };

  const handleVideoChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setUploadingVideo(true);
    try {
      const formData = new FormData();
      formData.append("video", file);
      const data = await api.uploadVideoFile(formData);
      if (!data?.path) {
        throw new Error("Gagal upload video");
      }
      setVideoPath(data.path);
      toast?.success("Video berhasil diunggah");
    } catch (err) {
      toast?.error(err.message || "Gagal upload video");
    } finally {
      setUploadingVideo(false);
    }
  };

  const handleRemoveVideo = () => {
    setVideoPath("");
    const hadYt = targets.some((t) => t.channel === "youtube");
    if (hadYt) {
      setTargets((prev) => prev.filter((t) => t.channel !== "youtube"));
      toast?.info("Target YouTube dilepas karena video dihapus");
    }
  };

  const handleRemoveTarget = (channel, accountId) => {
    const key = accountKey(channel, accountId);
    setTargets((prev) => prev.filter((t) => accountKey(t.channel, t.accountId) !== key));
  };

  const handleSave = async (withSchedule) => {
    const trimmedText = text.trim();
    if (!trimmedText && !imagePath && !videoPath) {
      toast?.error("Tulis teks, pilih foto, atau upload video dulu ya");
      return;
    }
    if (hasYouTube && !videoPath) {
      toast?.error("Target YouTube wajib menyertakan file video (.mp4 / .mov / .webm)");
      return;
    }
    if (withSchedule && !scheduleAt) {
      toast?.error("Pilih jam jadwal dulu ya");
      return;
    }
    if (withSchedule && targets.length === 0) {
      toast?.error("Pilih minimal 1 akun tujuan dulu");
      return;
    }

    let scheduledIso = null;
    if (withSchedule && scheduleAt) {
      const parsed = new Date(scheduleAt);
      if (Number.isNaN(parsed.getTime())) {
        toast?.error("Format jadwal tidak valid");
        return;
      }
      scheduledIso = parsed.toISOString();
    }

    setSaving(true);
    try {
      const payload = {
        space: "growth",
        title: title.trim() || null,
        text: trimmedText || title.trim() || "Video YouTube",
        imagePath: imagePath || null,
        videoPath: videoPath || null,
        youtubeMeta:
          videoPath || hasYouTube
            ? {
                format: ytFormat,
                privacyStatus: ytPrivacy,
                tags: ytTags
                  .split(",")
                  .map((t) => t.trim())
                  .filter(Boolean),
              }
            : null,
        targets: targets.map((t) => ({
          channel: t.channel,
          accountId: t.accountId,
          scheduledAt: scheduledIso,
        })),
      };

      if (editingItem?.id) {
        await contentBankApi.updateContentItem(editingItem.id, payload);
        toast?.success(withSchedule ? "Konten dijadwalkan" : "Konten diperbarui");
      } else {
        await contentBankApi.createContentItem(payload);
        toast?.success(withSchedule ? "Konten dijadwalkan" : "Draft tersimpan");
      }

      onSaved?.();
      onClose?.();
    } catch (err) {
      toast?.error(err.message || "Gagal menyimpan konten");
    } finally {
      setSaving(false);
    }
  };

  const resolveChipLabel = (t) => {
    const found = accountCatalog.get(accountKey(t.channel, t.accountId));
    const meta = PLATFORM_META[t.channel];
    return `${found?.label || t.accountId} · ${meta?.label || t.channel}`;
  };

  return (
    <>
      <div className={styles.editorStack}>
        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel} htmlFor="cb-title">
            Judul (opsional)
          </label>
          <input
            id="cb-title"
            type="text"
            className={styles.input}
            placeholder="Kasih judul biar gampang dicari..."
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={120}
            disabled={saving}
          />
        </div>

        <div className={styles.fieldGroup}>
          <div className={styles.fieldLabelRow}>
            <label className={styles.fieldLabel} htmlFor="cb-text">
              Isi postingan
            </label>
            <div className={styles.charBadges}>
              <span className={styles.charCount}>{charCount} karakter</span>
              {hasX && (
                <span className={`${styles.limitPill} ${xOverflow ? styles.limitOverflow : ""}`}>
                  X {charCount}/280
                </span>
              )}
              {hasThreads && (
                <span
                  className={`${styles.limitPill} ${threadsOverflow ? styles.limitOverflow : ""}`}
                >
                  Threads {charCount}/500
                </span>
              )}
            </div>
          </div>
          <textarea
            id="cb-text"
            className={styles.textarea}
            rows={5}
            placeholder="Tulis isi postingan di sini..."
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={saving}
          />
        </div>

        <div className={styles.mediaUploadGrid}>
          <div className={styles.fieldGroup}>
            <span className={styles.fieldLabel}>Foto / Thumbnail</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className={styles.hiddenInput}
              onChange={handleFileChange}
            />
            {imagePath ? (
              <div className={styles.photoPreviewRow}>
                <img
                  src={resolveAssetUrl(imagePath)}
                  alt="Preview konten"
                  className={styles.photoThumb}
                />
                <div className={styles.photoActions}>
                  <button
                    type="button"
                    className={styles.smallBtn}
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading || saving}
                  >
                    <Upload size={13} aria-hidden="true" />
                    <span>Ganti</span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.smallBtn} ${styles.dangerText}`}
                    onClick={handleRemoveImage}
                    disabled={uploading || saving}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                    <span>Hapus</span>
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className={styles.uploadZone}
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading || saving}
              >
                {uploading ? (
                  <Loader2 size={16} className={styles.spin} aria-hidden="true" />
                ) : (
                  <Upload size={16} aria-hidden="true" />
                )}
                <span>{uploading ? "Mengupload..." : "Pilih Foto"}</span>
              </button>
            )}
          </div>

          <div className={styles.fieldGroup}>
            <span className={styles.fieldLabel}>Video (YouTube / Shorts)</span>
            <input
              ref={videoInputRef}
              type="file"
              accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
              className={styles.hiddenInput}
              onChange={handleVideoChange}
            />
            {videoPath ? (
              <div className={styles.photoPreviewRow}>
                <video
                  src={resolveAssetUrl(videoPath)}
                  className={styles.videoThumb}
                  muted
                  playsInline
                  preload="metadata"
                />
                <div className={styles.videoMetaCol}>
                  <span className={styles.videoFileLabel}>
                    <Film size={13} aria-hidden="true" />
                    <span>{videoPath.split("/").pop()}</span>
                  </span>
                  <div className={styles.photoActions}>
                    <button
                      type="button"
                      className={styles.smallBtn}
                      onClick={() => videoInputRef.current?.click()}
                      disabled={uploadingVideo || saving}
                    >
                      <Upload size={13} aria-hidden="true" />
                      <span>Ganti</span>
                    </button>
                    <button
                      type="button"
                      className={`${styles.smallBtn} ${styles.dangerText}`}
                      onClick={handleRemoveVideo}
                      disabled={uploadingVideo || saving}
                    >
                      <Trash2 size={13} aria-hidden="true" />
                      <span>Hapus</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className={styles.uploadZone}
                onClick={() => videoInputRef.current?.click()}
                disabled={uploadingVideo || saving}
              >
                {uploadingVideo ? (
                  <Loader2 size={16} className={styles.spin} aria-hidden="true" />
                ) : (
                  <Film size={16} aria-hidden="true" />
                )}
                <span>{uploadingVideo ? "Mengupload..." : "Pilih Video"}</span>
              </button>
            )}
          </div>
        </div>

        {(videoPath || hasYouTube) && (
          <div className={styles.youtubeBox}>
            <div className={styles.youtubeBoxTitle}>
              <YouTubeIcon size={14} />
              <span>Pengaturan YouTube</span>
            </div>
            <div className={styles.youtubeRow}>
              <label className={styles.youtubeSubField}>
                <span className={styles.fieldLabel}>Format</span>
                <select
                  className={styles.input}
                  value={ytFormat}
                  onChange={(e) => setYtFormat(e.target.value)}
                  disabled={saving}
                >
                  <option value="shorts">YouTube Shorts (vertikal 9:16)</option>
                  <option value="video">Video Reguler (horizontal 16:9)</option>
                </select>
              </label>
              <label className={styles.youtubeSubField}>
                <span className={styles.fieldLabel}>Privasi</span>
                <select
                  className={styles.input}
                  value={ytPrivacy}
                  onChange={(e) => setYtPrivacy(e.target.value)}
                  disabled={saving}
                >
                  <option value="private">Private (aman / unverified API)</option>
                  <option value="unlisted">Unlisted (hanya lewat link)</option>
                  <option value="public">Public (langsung publik)</option>
                </select>
              </label>
            </div>
            <label className={styles.youtubeSubField}>
              <span className={styles.fieldLabel}>Tags (opsional, pisah koma)</span>
              <input
                type="text"
                className={styles.input}
                placeholder="review, rekomendasi, tips"
                value={ytTags}
                onChange={(e) => setYtTags(e.target.value)}
                disabled={saving}
              />
            </label>
          </div>
        )}

        <div className={styles.fieldGroup}>
          <div className={styles.fieldLabelRow}>
            <span className={styles.fieldLabel}>Mau dipost ke akun mana?</span>
            <button
              type="button"
              className={styles.smallBtn}
              onClick={() => setPickerOpen(true)}
              disabled={saving}
            >
              <Plus size={13} aria-hidden="true" />
              <span>Pilih Akun</span>
            </button>
          </div>

          {targets.length === 0 ? (
            <button
              type="button"
              className={styles.emptyTargetBtn}
              onClick={() => setPickerOpen(true)}
              disabled={saving}
            >
              <Users size={14} aria-hidden="true" />
              <span>+ Pilih akun tujuan</span>
            </button>
          ) : (
            <div className={styles.selectedTargets}>
              {targets.map((t) => {
                const Icon = PLATFORM_META[t.channel]?.Icon;
                const key = accountKey(t.channel, t.accountId);
                return (
                  <span key={key} className={styles.selectedChip}>
                    {Icon && <Icon size={12} />}
                    <span>{resolveChipLabel(t)}</span>
                    <button
                      type="button"
                      className={styles.chipRemove}
                      onClick={() => handleRemoveTarget(t.channel, t.accountId)}
                      aria-label={`Lepas ${resolveChipLabel(t)}`}
                    >
                      <X size={11} aria-hidden="true" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}
        </div>

        <div className={styles.fieldGroup}>
          <div className={styles.fieldLabelRow}>
            <label className={styles.fieldLabel} htmlFor="cb-schedule">
              Jadwal posting (opsional)
            </label>
            {scheduleAt && (
              <button type="button" className={styles.clearLink} onClick={() => setScheduleAt("")}>
                Reset
              </button>
            )}
          </div>
          <input
            id="cb-schedule"
            type="datetime-local"
            className={styles.input}
            value={scheduleAt}
            onChange={(e) => setScheduleAt(e.target.value)}
            disabled={saving}
          />
        </div>
      </div>

      <footer className={styles.editorFooter}>
        <button type="button" className={styles.secondaryBtn} onClick={onClose} disabled={saving}>
          Batal
        </button>
        <button
          type="button"
          className={scheduleAt ? styles.secondaryBtn : styles.primaryBtn}
          onClick={() => handleSave(false)}
          disabled={saving || uploading || uploadingVideo}
        >
          {saving && !scheduleAt && (
            <Loader2 size={14} className={styles.spin} aria-hidden="true" />
          )}
          <span>Simpan Draft</span>
        </button>
        {scheduleAt && (
          <button
            type="button"
            className={styles.primaryBtn}
            onClick={() => handleSave(true)}
            disabled={saving || uploading || uploadingVideo}
          >
            {saving ? (
              <Loader2 size={14} className={styles.spin} aria-hidden="true" />
            ) : (
              <Calendar size={14} aria-hidden="true" />
            )}
            <span>Jadwalkan</span>
          </button>
        )}
      </footer>

      <AccountTargetPickerModal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        initialTargets={targets}
        hasImage={Boolean(imagePath)}
        hasVideo={Boolean(videoPath)}
        onApply={(nextTargets) => setTargets(nextTargets)}
      />
    </>
  );
}

export default function ContentBankPage() {
  const toast = useToast();
  const confirm = useConfirm();

  const [items, setItems] = useState([]);
  const [accountCatalog, setAccountCatalog] = useState(() => new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [platformFilter, setPlatformFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [busyTargetKey, setBusyTargetKey] = useState("");
  const [deletingId, setDeletingId] = useState("");

  const loadData = useCallback(async () => {
    setError("");
    const [bankRes, threadsRes, xRes, igRes, ytRes, fbRes] = await Promise.allSettled([
      contentBankApi.getContentBank("growth"),
      api.getThreadsAccounts(),
      api.getXAccounts(),
      api.getInstagramAccounts(),
      api.getYouTubeAccounts(),
      api.getAccounts(),
    ]);

    if (bankRes.status === "fulfilled") {
      setItems(Array.isArray(bankRes.value) ? bankRes.value : []);
    } else {
      setError(bankRes.reason?.message || "Gagal memuat bank konten");
    }

    setAccountCatalog(
      buildAccountCatalog(
        threadsRes.status === "fulfilled" ? threadsRes.value : [],
        xRes.status === "fulfilled" ? xRes.value : [],
        igRes.status === "fulfilled" ? igRes.value : [],
        fbRes.status === "fulfilled" ? fbRes.value : [],
        ytRes.status === "fulfilled" ? ytRes.value : [],
      ),
    );
    setLoading(false);
  }, []);

  useEffect(() => {
    let active = true;
    async function init() {
      const [bankRes, threadsRes, xRes, igRes, ytRes, fbRes] = await Promise.allSettled([
        contentBankApi.getContentBank("growth"),
        api.getThreadsAccounts(),
        api.getXAccounts(),
        api.getInstagramAccounts(),
        api.getYouTubeAccounts(),
        api.getAccounts(),
      ]);
      if (!active) return;

      if (bankRes.status === "fulfilled") {
        setItems(Array.isArray(bankRes.value) ? bankRes.value : []);
      } else {
        setError(bankRes.reason?.message || "Gagal memuat bank konten");
      }

      setAccountCatalog(
        buildAccountCatalog(
          threadsRes.status === "fulfilled" ? threadsRes.value : [],
          xRes.status === "fulfilled" ? xRes.value : [],
          igRes.status === "fulfilled" ? igRes.value : [],
          fbRes.status === "fulfilled" ? fbRes.value : [],
          ytRes.status === "fulfilled" ? ytRes.value : [],
        ),
      );
      setLoading(false);
    }
    init();
    return () => {
      active = false;
    };
  }, []);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (platformFilter) {
        const targets = Array.isArray(item.targets) ? item.targets : [];
        const hasPlatform = targets.some(
          (t) => String(t.channel || "").toLowerCase() === platformFilter,
        );
        if (!hasPlatform) return false;
      }
      if (statusFilter && !matchesStatusFilter(item, statusFilter)) {
        return false;
      }
      return true;
    });
  }, [items, platformFilter, statusFilter]);

  const statusTone = STATUS_FILTERS.find((st) => st.key === statusFilter)?.tone || "muted";

  const openCreateModal = () => {
    setEditingItem(null);
    setModalOpen(true);
  };

  const openEditModal = (item) => {
    setEditingItem(item);
    setModalOpen(true);
  };

  const handlePublishTarget = async (targetId) => {
    const key = `pub:${targetId}`;
    if (busyTargetKey) return;
    setBusyTargetKey(key);
    try {
      const res = await contentBankApi.publishContentTarget(targetId);
      toast?.success(
        res?.status === "unverified"
          ? "Sudah diposting (cek profil untuk pastikan tayang)"
          : "Berhasil diposting",
      );
      await loadData();
    } catch (err) {
      toast?.error(err.message || "Gagal memposting");
    } finally {
      setBusyTargetKey("");
    }
  };

  const handleCancelTarget = async (targetId) => {
    const key = `cancel:${targetId}`;
    if (busyTargetKey) return;
    setBusyTargetKey(key);
    try {
      await contentBankApi.cancelContentTarget(targetId);
      toast?.success("Jadwal dibatalkan");
      await loadData();
    } catch (err) {
      toast?.error(err.message || "Gagal membatalkan jadwal");
    } finally {
      setBusyTargetKey("");
    }
  };

  const handleDeleteItem = async (item) => {
    const ok = await confirm(`Hapus konten "${item.title || "tanpa judul"}"?`);
    if (!ok) return;
    setDeletingId(String(item.id));
    try {
      await contentBankApi.deleteContentItem(item.id);
      setItems((prev) => prev.filter((row) => String(row.id) !== String(item.id)));
      toast?.success("Konten dihapus");
    } catch (err) {
      toast?.error(err.message || "Gagal menghapus konten");
    } finally {
      setDeletingId("");
    }
  };

  const resolveTargetLabel = (target) => {
    const ch = String(target.channel || "").toLowerCase();
    const id = String(target.account_id ?? target.accountId ?? "");
    const found = accountCatalog.get(accountKey(ch, id));
    const platformName = PLATFORM_META[ch]?.label || ch;
    return `${found?.label || id} · ${platformName}`;
  };

  return (
    <section className={styles.page} aria-label="Bank Konten">
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <div className={styles.filterGroup} role="group" aria-label="Filter platform">
            {PLATFORM_FILTERS.map((plat) => {
              const Icon = plat.Icon;
              const active = platformFilter === plat.key;
              return (
                <button
                  key={plat.key}
                  type="button"
                  aria-pressed={active}
                  className={`${styles.filterPill} ${active ? styles.filterPillActive : ""}`}
                  onClick={() => setPlatformFilter(active ? "" : plat.key)}
                >
                  <Icon size={13} style={plat.color ? { color: plat.color } : undefined} />
                  <span>{plat.label}</span>
                </button>
              );
            })}
          </div>

          <div className={styles.filterDivider} aria-hidden="true" />

          <span className={styles.statusWrap}>
            <span
              className={`${styles.statusDot} ${styles[`dot_${statusTone}`]}`}
              aria-hidden="true"
            />
            <select
              className={`${styles.statusSelect} ${styles[`status_${statusTone}`]}`}
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              aria-label="Filter status"
            >
              <option value="" className={styles.opt_all}>
                Semua Status
              </option>
              {STATUS_FILTERS.map((st) => (
                <option key={st.key} value={st.key} className={styles[`opt_${st.tone}`]}>
                  {st.label}
                </option>
              ))}
            </select>
          </span>

          <span
            className={`${styles.countPill} ${
              statusFilter || platformFilter ? styles.countPillActive : ""
            }`}
            aria-label="Jumlah konten"
            title={
              filteredItems.length === items.length
                ? `${items.length} post tersimpan`
                : `${filteredItems.length} dari ${items.length} post cocok dengan filter`
            }
          >
            <Layers size={12} aria-hidden="true" />
            <strong>
              {filteredItems.length === items.length
                ? items.length
                : `${filteredItems.length}/${items.length}`}
            </strong>
            <span className={styles.countLabel}>post</span>
          </span>
        </div>

        <div className={styles.toolbarActions}>
          <button
            type="button"
            className={styles.iconBtn}
            onClick={loadData}
            aria-label="Muat ulang"
            title="Muat ulang"
          >
            <RefreshCw size={15} aria-hidden="true" />
          </button>
          <button type="button" className={styles.primaryBtn} onClick={openCreateModal}>
            <Plus size={15} aria-hidden="true" />
            <span>Buat Post</span>
          </button>
        </div>
      </div>

      {error && (
        <div className={styles.errorBar} role="alert">
          <AlertCircle size={15} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className={styles.smallBtn} onClick={loadData}>
            Coba lagi
          </button>
        </div>
      )}

      {loading ? (
        <div className={styles.grid}>
          <div className={styles.skeletonCard} />
          <div className={styles.skeletonCard} />
          <div className={styles.skeletonCard} />
          <div className={styles.skeletonCard} />
        </div>
      ) : filteredItems.length === 0 ? (
        <div className={styles.emptyCard}>
          <span className={styles.emptyIcon} aria-hidden="true">
            <Layers size={22} />
          </span>
          <strong className={styles.emptyTitle}>
            {items.length === 0
              ? "Belum ada postingan tersimpan"
              : "Tidak ada postingan yang cocok"}
          </strong>
          {items.length === 0 ? (
            <button type="button" className={styles.primaryBtn} onClick={openCreateModal}>
              <Plus size={15} aria-hidden="true" />
              <span>Buat Post</span>
            </button>
          ) : (
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => {
                setPlatformFilter("");
                setStatusFilter("");
              }}
            >
              Reset Filter
            </button>
          )}
        </div>
      ) : (
        <div className={styles.grid}>
          {filteredItems.map((item) => {
            const targets = Array.isArray(item.targets) ? item.targets : [];
            const itemStatus = deriveItemStatus(item);
            const tone = channelStatusTone(itemStatus);
            const hasImage = Boolean(item.image_path);
            const hasVideo = Boolean(item.video_path);
            const ytFormatLabel = item.youtube_meta?.format === "video" ? "Video" : "Shorts";
            const earliestSchedule = pickEarliestSchedule(targets);
            const isDeleting = deletingId === String(item.id);

            return (
              <article key={item.id} className={styles.card}>
                <div
                  className={`${styles.mediaHeader} ${hasImage || hasVideo ? styles.mediaImageWrap : styles.mediaQuoteWrap}`}
                >
                  <span className={styles.mediaTagTop}>
                    {hasVideo ? (
                      <Film size={11} aria-hidden="true" />
                    ) : hasImage ? (
                      <ImageIcon size={11} aria-hidden="true" />
                    ) : (
                      <FileText size={11} aria-hidden="true" />
                    )}
                    <span>{hasVideo ? ytFormatLabel : hasImage ? "1 Foto" : "Teks"}</span>
                  </span>

                  <span
                    className={`${styles.statusBadge} ${tone ? styles[`tone_${tone}`] : styles.tone_draft}`}
                  >
                    {formatStatusLabel(itemStatus)}
                  </span>

                  {hasVideo && !hasImage ? (
                    <video
                      src={resolveAssetUrl(item.video_path)}
                      className={styles.mediaImg}
                      muted
                      playsInline
                      preload="metadata"
                    />
                  ) : hasImage ? (
                    <img
                      src={resolveAssetUrl(item.image_path)}
                      alt={item.title || "Media konten"}
                      className={styles.mediaImg}
                      loading="lazy"
                    />
                  ) : (
                    <div className={styles.quoteCanvas}>
                      <span className={styles.quoteAccent} aria-hidden="true" />
                      {item.title && <h3 className={styles.quoteTitle}>{item.title}</h3>}
                      <p className={styles.quoteText}>{item.text || "-"}</p>
                    </div>
                  )}
                </div>

                <div className={styles.cardBody}>
                  {(hasImage || hasVideo) && (item.title || item.text) && (
                    <div className={styles.captionBlock}>
                      {item.title && <h3 className={styles.cardTitle}>{item.title}</h3>}
                      {item.text && <p className={styles.cardExcerpt}>{item.text}</p>}
                    </div>
                  )}

                  <div className={styles.targetList}>
                    {targets.length === 0 ? (
                      <span className={styles.noTargetPill}>Belum pilih akun</span>
                    ) : (
                      targets.map((target) => {
                        const ch = String(target.channel || "").toLowerCase();
                        const Icon = PLATFORM_META[ch]?.Icon;
                        const tTone = channelStatusTone(target.status);
                        const pubBusy = busyTargetKey === `pub:${target.id}`;
                        const cancelBusy = busyTargetKey === `cancel:${target.id}`;
                        const safePostUrl = isSafeHttpUrl(target.post_url) ? target.post_url : "";

                        return (
                          <div
                            key={target.id || accountKey(ch, target.account_id)}
                            className={styles.targetRow}
                            title={target.error || formatStatusLabel(target.status)}
                          >
                            <span className={styles.targetIdentity}>
                              <span
                                className={`${styles.dot} ${tTone ? styles[`dot_${tTone}`] : styles.dot_draft}`}
                                aria-hidden="true"
                              />
                              {Icon && <Icon size={12} />}
                              <span className={styles.targetLabel}>
                                {resolveTargetLabel(target)}
                              </span>
                            </span>

                            <span className={styles.targetControls}>
                              {safePostUrl && (
                                <a
                                  href={safePostUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={styles.targetLinkBtn}
                                  aria-label="Buka post"
                                  title="Buka post"
                                >
                                  <ExternalLink size={12} aria-hidden="true" />
                                </a>
                              )}
                              {canCancelTarget(target.status) && target.id && (
                                <button
                                  type="button"
                                  className={styles.targetActionBtn}
                                  onClick={() => handleCancelTarget(target.id)}
                                  disabled={Boolean(busyTargetKey)}
                                >
                                  {cancelBusy ? (
                                    <Loader2 size={11} className={styles.spin} aria-hidden="true" />
                                  ) : (
                                    <XCircle size={11} aria-hidden="true" />
                                  )}
                                  <span>Batal</span>
                                </button>
                              )}
                              {canPublishTarget(target.status) && target.id && (
                                <button
                                  type="button"
                                  className={`${styles.targetActionBtn} ${styles.targetPostBtn}`}
                                  onClick={() => handlePublishTarget(target.id)}
                                  disabled={Boolean(busyTargetKey)}
                                >
                                  {pubBusy ? (
                                    <Loader2 size={11} className={styles.spin} aria-hidden="true" />
                                  ) : (
                                    <Send size={11} aria-hidden="true" />
                                  )}
                                  <span>Post</span>
                                </button>
                              )}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <div className={styles.metaRow}>
                    <span className={styles.metaItem}>
                      <Clock size={12} aria-hidden="true" />
                      <span>{formatScheduleTime(earliestSchedule)}</span>
                    </span>
                    <span className={styles.metaItem}>
                      {hasImage ? (
                        <ImageIcon size={12} aria-hidden="true" />
                      ) : (
                        <FileText size={12} aria-hidden="true" />
                      )}
                      <span>{hasImage ? "1 Foto" : "Teks"}</span>
                    </span>
                  </div>

                  <div className={styles.cardFooter}>
                    <button
                      type="button"
                      className={styles.cardBtn}
                      onClick={() => openEditModal(item)}
                    >
                      <Pencil size={13} aria-hidden="true" />
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      className={`${styles.cardBtn} ${styles.dangerText}`}
                      onClick={() => handleDeleteItem(item)}
                      disabled={isDeleting}
                    >
                      {isDeleting ? (
                        <Loader2 size={13} className={styles.spin} aria-hidden="true" />
                      ) : (
                        <Trash2 size={13} aria-hidden="true" />
                      )}
                      <span>Hapus</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingItem ? "Edit Post" : "Buat Post Baru"}
        size="md"
      >
        {modalOpen && (
          <ContentEditorBody
            editingItem={editingItem}
            accountCatalog={accountCatalog}
            onSaved={loadData}
            onClose={() => setModalOpen(false)}
          />
        )}
      </Modal>
    </section>
  );
}

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Calendar,
  Check,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Link2,
  Loader2,
  Mail,
  MessageSquare,
  Pencil,
  Plus,
  Quote,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  Users,
  X,
  XCircle,
} from "lucide-react";
import Modal from "../components/ui/Modal";
import { FacebookIcon, InstagramIcon, ThreadsIcon, XIcon } from "../components/ui/BrandIcons";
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
} from "../services/api/contentBank";
import { channelStatusTone, formatChannelStatus } from "../utils/channelStatus";
import styles from "./AffiliatePage.module.css";

const ThreadsDashboard = lazy(() => import("./ThreadsDashboard"));
const XDashboard = lazy(() => import("./XDashboard"));

const AFFILIATE_THREADS_TABS = ["agent", "history"];
const AFFILIATE_X_TABS = ["search"];

const PROGRAMS = [
  { value: "shopee", label: "Shopee" },
  { value: "tiktok", label: "TikTok" },
  { value: "tokopedia", label: "Tokopedia" },
  { value: "lazada", label: "Lazada" },
  { value: "other", label: "Lainnya" },
];

const PROGRAM_LABELS = Object.fromEntries(PROGRAMS.map((p) => [p.value, p.label]));

function formatProgramLabel(program) {
  const key = String(program || "")
    .trim()
    .toLowerCase();
  return PROGRAM_LABELS[key] || String(program || "").trim();
}

const PLAYBOOKS = [
  { key: "post", label: "Post", Icon: FileText },
  { key: "comment", label: "Komentar", Icon: MessageSquare },
  { key: "quote", label: "Quote", Icon: Quote },
  { key: "dm", label: "DM", Icon: Mail },
];

const DRAFT_CHANNELS = [
  { key: "threads", label: "Threads", Icon: ThreadsIcon, defaultMax: 500 },
  { key: "x", label: "X", Icon: XIcon, defaultMax: 280 },
  { key: "instagram", label: "Instagram", Icon: InstagramIcon, defaultMax: 2200 },
];

const PLATFORM_META = {
  threads: { label: "Threads", Icon: ThreadsIcon },
  x: { label: "X", Icon: XIcon },
  instagram: { label: "Instagram", Icon: InstagramIcon },
  facebook: { label: "Facebook", Icon: FacebookIcon },
};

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
  if (targets.length === 0) return normalizeStatus(item?.status) || "draft";
  const statuses = targets.map((t) => normalizeStatus(t.status) || "draft");
  if (statuses.some((s) => FAILED_SET.has(s))) return "failed";
  if (statuses.some((s) => UNVERIFIED_SET.has(s))) return "unverified";
  if (statuses.some((s) => SCHEDULED_SET.has(s))) return "scheduled";
  if (statuses.some((s) => VERIFIED_SET.has(s))) return "verified";
  return normalizeStatus(item?.status) || "draft";
}

function formatStatusLabel(status) {
  const norm = normalizeStatus(status);
  if (!norm || norm === "draft") return "Draft";
  return formatChannelStatus(norm);
}

function extractDomain(rawUrl) {
  if (!rawUrl) return "-";
  try {
    return new URL(String(rawUrl).trim()).hostname.replace(/^www\./, "");
  } catch {
    return String(rawUrl).slice(0, 32);
  }
}

function clampScore(value) {
  const num = Number(value);
  if (Number.isNaN(num)) return 0;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function formatCommission(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  return /^komisi/i.test(raw) ? raw : `Komisi ${raw}`;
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

function buildAccountCatalog(threads, x, instagram, facebook) {
  const map = new Map();
  const ingest = (channel, rows) => {
    if (!Array.isArray(rows)) return;
    for (const acc of rows) {
      const username = acc.username ? String(acc.username).trim().replace(/^@/, "") : "";
      const handle = username ? `@${username}` : "";
      const label = handle || String(acc.fbName || acc.name || acc.id || "").trim();
      map.set(accountKey(channel, acc.id), {
        channel,
        accountId: String(acc.id),
        label,
      });
    }
  };
  ingest("threads", threads);
  ingest("x", x);
  ingest("instagram", instagram);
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

function VaultPlaceholderGraphic() {
  return (
    <svg className={styles.placeholderSvg} viewBox="0 0 240 120" fill="none" aria-hidden="true">
      <rect
        x="18"
        y="16"
        width="204"
        height="88"
        rx="12"
        stroke="currentColor"
        strokeOpacity="0.16"
        strokeDasharray="4 4"
      />
      <circle cx="96" cy="60" r="22" stroke="currentColor" strokeOpacity="0.24" strokeWidth="1.5" />
      <circle
        cx="144"
        cy="60"
        r="22"
        stroke="currentColor"
        strokeOpacity="0.24"
        strokeWidth="1.5"
      />
      <path
        d="M108 60h24"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="96" cy="60" r="4" fill="currentColor" fillOpacity="0.4" />
      <circle cx="144" cy="60" r="4" fill="currentColor" fillOpacity="0.4" />
    </svg>
  );
}

function AffiliateItemFormBody({ editingItem, onSaved, onClose }) {
  const toast = useToast();
  const fileInputRef = useRef(null);

  const [name, setName] = useState(editingItem?.name || "");
  const [url, setUrl] = useState(editingItem?.url || "");
  const [program, setProgram] = useState(() => {
    const raw = String(editingItem?.program || "shopee")
      .trim()
      .toLowerCase();
    return PROGRAM_LABELS[raw] ? raw : "shopee";
  });
  const [commission, setCommission] = useState(editingItem?.commission || "");
  const [score, setScore] = useState(
    editingItem?.score !== undefined && editingItem?.score !== null
      ? String(editingItem.score)
      : "80",
  );
  const [keywords, setKeywords] = useState(editingItem?.keywords || "");
  const [talkingPoints, setTalkingPoints] = useState(
    editingItem?.talking_points ?? editingItem?.talkingPoints ?? "",
  );
  const [disclosure, setDisclosure] = useState(editingItem?.disclosure || "#ad");
  const [imagePath, setImagePath] = useState(editingItem?.image_path || "");
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleUpload = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("photos", file);
      const data = await api.uploadPhotos(formData);
      const firstFile = data?.files?.[0];
      if (!firstFile) throw new Error("Upload foto gagal");
      setImagePath(`/assets/${firstFile}`);
    } catch (err) {
      toast?.error(err.message || "Gagal mengunggah foto");
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedUrl = url.trim();

    if (!trimmedName) {
      toast?.error("Nama produk wajib diisi");
      return;
    }
    if (!trimmedUrl.toLowerCase().startsWith("https://") || !isSafeHttpUrl(trimmedUrl)) {
      toast?.error("Link affiliate harus pakai https:// yang valid");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: trimmedName,
        url: trimmedUrl,
        program,
        commission: commission.trim(),
        keywords: keywords.trim(),
        talkingPoints: talkingPoints.trim(),
        disclosure: disclosure.trim() || "#ad",
        imagePath: imagePath || null,
        score: clampScore(score),
      };

      if (editingItem?.id) {
        await contentBankApi.updateAffiliateItem(editingItem.id, payload);
        toast?.success("Link affiliate diperbarui");
      } else {
        await contentBankApi.createAffiliateItem(payload);
        toast?.success("Link affiliate tersimpan");
      }

      onSaved?.();
      onClose?.();
    } catch (err) {
      toast?.error(err.message || "Gagal menyimpan link affiliate");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className={styles.formStack} onSubmit={handleSubmit}>
      <div className={styles.fieldGroup}>
        <label className={styles.fieldLabel} htmlFor="aff-name">
          Nama produk
        </label>
        <input
          id="aff-name"
          type="text"
          className={styles.input}
          placeholder="Contoh: Lampu Meja LED Minimalis"
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={saving}
          required
        />
      </div>

      <div className={styles.fieldGroup}>
        <label className={styles.fieldLabel} htmlFor="aff-url">
          Link Affiliate (HTTPS)
        </label>
        <input
          id="aff-url"
          type="url"
          className={styles.input}
          placeholder="https://s.shopee.co.id/..."
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          disabled={saving}
          required
        />
      </div>

      <div className={styles.twoCol}>
        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel} htmlFor="aff-program">
            Marketplace / Platform
          </label>
          <select
            id="aff-program"
            className={styles.select}
            value={program}
            onChange={(e) => setProgram(e.target.value)}
            disabled={saving}
          >
            {PROGRAMS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel} htmlFor="aff-commission">
            Komisi
          </label>
          <input
            id="aff-commission"
            type="text"
            className={styles.input}
            placeholder="12%"
            value={commission}
            onChange={(e) => setCommission(e.target.value)}
            disabled={saving}
          />
        </div>
      </div>

      <div className={styles.twoCol}>
        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel} htmlFor="aff-score">
            Prioritas (0-100)
          </label>
          <input
            id="aff-score"
            type="number"
            min={0}
            max={100}
            className={styles.input}
            value={score}
            onChange={(e) => setScore(e.target.value)}
            disabled={saving}
          />
        </div>

        <div className={styles.fieldGroup}>
          <label className={styles.fieldLabel} htmlFor="aff-disclosure">
            Tag Iklan (#ad)
          </label>
          <input
            id="aff-disclosure"
            type="text"
            className={styles.input}
            placeholder="#ad"
            value={disclosure}
            onChange={(e) => setDisclosure(e.target.value)}
            disabled={saving}
          />
        </div>
      </div>

      <div className={styles.fieldGroup}>
        <label className={styles.fieldLabel} htmlFor="aff-keywords">
          Kata kunci produk
        </label>
        <input
          id="aff-keywords"
          type="text"
          className={styles.input}
          placeholder="lampu meja, setup kerja, estetik"
          value={keywords}
          onChange={(e) => setKeywords(e.target.value)}
          disabled={saving}
        />
      </div>

      <div className={styles.fieldGroup}>
        <label className={styles.fieldLabel} htmlFor="aff-points">
          Kelebihan / poin jual
        </label>
        <textarea
          id="aff-points"
          className={styles.textarea}
          rows={3}
          placeholder="Tahan lama, hemat listrik, cahaya hangat..."
          value={talkingPoints}
          onChange={(e) => setTalkingPoints(e.target.value)}
          disabled={saving}
        />
      </div>

      <div className={styles.fieldGroup}>
        <span className={styles.fieldLabel}>Foto produk (opsional)</span>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className={styles.hiddenInput}
          onChange={handleUpload}
        />
        {imagePath ? (
          <div className={styles.photoPreviewRow}>
            <img
              src={resolveAssetUrl(imagePath)}
              alt="Preview produk"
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
                onClick={() => setImagePath("")}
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
              <Loader2 size={15} className={styles.spin} aria-hidden="true" />
            ) : (
              <Upload size={15} aria-hidden="true" />
            )}
            <span>{uploading ? "Mengupload..." : "Pilih Foto"}</span>
          </button>
        )}
      </div>

      <footer className={styles.modalFooter}>
        <button type="button" className={styles.secondaryBtn} onClick={onClose} disabled={saving}>
          Batal
        </button>
        <button type="submit" className={styles.primaryBtn} disabled={saving || uploading}>
          {saving && <Loader2 size={14} className={styles.spin} aria-hidden="true" />}
          <span>Simpan</span>
        </button>
      </footer>
    </form>
  );
}

function PlaybookModalBody({ item, initialPlaybook, accountCatalog, onQueued, onClose }) {
  const toast = useToast();

  const [playbook, setPlaybook] = useState(initialPlaybook || "post");
  const [channel, setChannel] = useState("threads");
  const [contextText, setContextText] = useState("");
  const [draft, setDraft] = useState("");
  const [maxChars, setMaxChars] = useState(500);
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [targets, setTargets] = useState([]);
  const [scheduleAt, setScheduleAt] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [saveAfterPick, setSaveAfterPick] = useState(false);
  const [savingQueue, setSavingQueue] = useState(false);

  const needsContext = playbook === "comment" || playbook === "quote";
  const charCount = draft.length;
  const effectiveMax = maxChars || DRAFT_CHANNELS.find((c) => c.key === channel)?.defaultMax || 500;
  const overLimit = charCount > effectiveMax;

  const handleChannelChange = (nextChannel) => {
    setChannel(nextChannel);
    const meta = DRAFT_CHANNELS.find((c) => c.key === nextChannel);
    if (meta) setMaxChars(meta.defaultMax);
  };

  const handleGenerate = async () => {
    if (!item?.id || generating) return;
    setGenerating(true);
    try {
      const res = await contentBankApi.draftAffiliatePlaybook({
        affiliateItemId: item.id,
        playbook,
        channel,
        contextText: contextText.trim() || undefined,
      });
      setDraft(res?.draft ?? res?.reply ?? "");
      if (res?.maxChars) setMaxChars(Number(res.maxChars));
    } catch (err) {
      toast?.error(err.message || "Gagal membuat draft AI");
    } finally {
      setGenerating(false);
    }
  };

  const handleCopy = async () => {
    if (!draft.trim()) return;
    try {
      await navigator.clipboard.writeText(draft);
      setCopied(true);
      toast?.success("Draft disalin");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast?.error("Gagal menyalin teks");
    }
  };

  const persistToAffiliateQueue = useCallback(
    async (chosenTargets) => {
      const trimmed = draft.trim();
      if (!trimmed) {
        toast?.error("Tulis atau bikin teks AI dulu ya");
        return;
      }

      let scheduledIso = null;
      if (scheduleAt) {
        const parsed = new Date(scheduleAt);
        if (Number.isNaN(parsed.getTime())) {
          toast?.error("Format jadwal tidak valid");
          return;
        }
        scheduledIso = parsed.toISOString();
      }

      setSavingQueue(true);
      try {
        const playbookLabel = PLAYBOOKS.find((p) => p.key === playbook)?.label || playbook;
        await contentBankApi.createContentItem({
          space: "affiliate",
          title: `${item.name} · ${playbookLabel}`,
          text: trimmed,
          imagePath: item.image_path || null,
          affiliateItemId: item.id,
          pillar: playbook,
          targets: chosenTargets.map((t) => ({
            channel: t.channel,
            accountId: t.accountId,
            scheduledAt: scheduledIso,
          })),
        });
        toast?.success("Masuk ke Antrean Post Affiliate");
        onQueued?.();
        onClose?.();
      } catch (err) {
        toast?.error(err.message || "Gagal menyimpan ke antrean");
      } finally {
        setSavingQueue(false);
      }
    },
    [draft, item, onClose, onQueued, playbook, scheduleAt, toast],
  );

  const handleQueueClick = () => {
    if (!draft.trim()) {
      toast?.error("Buat atau tulis draft terlebih dahulu");
      return;
    }
    if (targets.length === 0) {
      setSaveAfterPick(true);
      setPickerOpen(true);
      return;
    }
    persistToAffiliateQueue(targets);
  };

  const handleTargetsApplied = (nextTargets) => {
    setTargets(nextTargets);
    if (saveAfterPick) {
      setSaveAfterPick(false);
      if (nextTargets.length > 0) {
        persistToAffiliateQueue(nextTargets);
      }
    }
  };

  const resolveChipLabel = (t) => {
    const found = accountCatalog.get(accountKey(t.channel, t.accountId));
    const platformName = PLATFORM_META[t.channel]?.label || t.channel;
    return `${found?.label || t.accountId} · ${platformName}`;
  };

  return (
    <>
      <div className={styles.playbookStack}>
        <div className={styles.playbookItemBanner}>
          <Tag size={14} aria-hidden="true" />
          <span className={styles.playbookItemName}>{item.name}</span>
          {item.commission && (
            <span className={styles.commissionInline}>{formatCommission(item.commission)}</span>
          )}
        </div>

        <div className={styles.segmentedRow} role="tablist" aria-label="Jenis konten affiliate">
          {PLAYBOOKS.map((pb) => {
            const Icon = pb.Icon;
            const active = playbook === pb.key;
            return (
              <button
                key={pb.key}
                type="button"
                role="tab"
                aria-selected={active}
                className={`${styles.segBtn} ${active ? styles.segBtnActive : ""}`}
                onClick={() => setPlaybook(pb.key)}
              >
                <Icon size={13} aria-hidden="true" />
                <span>{pb.label}</span>
              </button>
            );
          })}
        </div>

        <div className={styles.channelRow}>
          <span className={styles.fieldLabel}>Mau dipost ke</span>
          <div className={styles.channelPills}>
            {DRAFT_CHANNELS.map((ch) => {
              const Icon = ch.Icon;
              const active = channel === ch.key;
              return (
                <button
                  key={ch.key}
                  type="button"
                  aria-pressed={active}
                  className={`${styles.channelPill} ${active ? styles.channelPillActive : ""}`}
                  onClick={() => handleChannelChange(ch.key)}
                >
                  <Icon size={13} />
                  <span>{ch.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {needsContext && (
          <div className={styles.fieldGroup}>
            <label className={styles.fieldLabel} htmlFor="pb-context">
              Isi postingan yang mau dibalas / di-quote (opsional)
            </label>
            <textarea
              id="pb-context"
              className={styles.textarea}
              rows={2}
              placeholder="Tempel isi postingan target di sini biar AI nyambung..."
              value={contextText}
              onChange={(e) => setContextText(e.target.value)}
              disabled={generating || savingQueue}
            />
          </div>
        )}

        <div className={styles.aiActionRow}>
          <button
            type="button"
            className={styles.aiGenerateBtn}
            onClick={handleGenerate}
            disabled={generating || savingQueue}
          >
            {generating ? (
              <Loader2 size={14} className={styles.spin} aria-hidden="true" />
            ) : (
              <Sparkles size={14} aria-hidden="true" />
            )}
            <span>{generating ? "Menyusun..." : "Buatkan Teks AI"}</span>
          </button>

          <span className={`${styles.charCounter} ${overLimit ? styles.charOver : ""}`}>
            {charCount} / {effectiveMax}
          </span>
        </div>

        <textarea
          className={styles.textarea}
          rows={5}
          placeholder="Hasil teks AI muncul di sini, atau ketik sendiri..."
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={savingQueue}
          aria-label="Draft konten affiliate"
        />

        <div className={styles.queueOptionsRow}>
          <div className={styles.targetChipSection}>
            <button
              type="button"
              className={styles.smallBtn}
              onClick={() => {
                setSaveAfterPick(false);
                setPickerOpen(true);
              }}
              disabled={savingQueue}
            >
              <Users size={13} aria-hidden="true" />
              <span>{targets.length > 0 ? `Akun (${targets.length})` : "+ Pilih Akun"}</span>
            </button>
            {targets.slice(0, 3).map((t) => {
              const Icon = PLATFORM_META[t.channel]?.Icon;
              const key = accountKey(t.channel, t.accountId);
              return (
                <span key={key} className={styles.miniChip}>
                  {Icon && <Icon size={11} />}
                  <span>{resolveChipLabel(t)}</span>
                  <button
                    type="button"
                    className={styles.miniChipRemove}
                    onClick={() =>
                      setTargets((prev) =>
                        prev.filter((row) => accountKey(row.channel, row.accountId) !== key),
                      )
                    }
                    aria-label="Hapus tujuan"
                  >
                    <X size={10} aria-hidden="true" />
                  </button>
                </span>
              );
            })}
            {targets.length > 3 && <span className={styles.miniChip}>+{targets.length - 3}</span>}
          </div>

          <div className={styles.scheduleInline}>
            <Calendar size={13} className={styles.scheduleIcon} aria-hidden="true" />
            <input
              type="datetime-local"
              className={styles.scheduleInput}
              value={scheduleAt}
              onChange={(e) => setScheduleAt(e.target.value)}
              aria-label="Jadwal antrean affiliate"
              disabled={savingQueue}
            />
          </div>
        </div>
      </div>

      <footer className={styles.modalFooter}>
        <button
          type="button"
          className={styles.secondaryBtn}
          onClick={handleCopy}
          disabled={!draft.trim()}
        >
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          <span>{copied ? "Disalin" : "Salin"}</span>
        </button>

        <button
          type="button"
          className={styles.primaryBtn}
          onClick={handleQueueClick}
          disabled={savingQueue || !draft.trim()}
        >
          {savingQueue ? (
            <Loader2 size={14} className={styles.spin} aria-hidden="true" />
          ) : (
            <Plus size={14} aria-hidden="true" />
          )}
          <span>Masukkan ke Antrean</span>
        </button>
      </footer>

      <AccountTargetPickerModal
        open={pickerOpen}
        onClose={() => {
          setPickerOpen(false);
          setSaveAfterPick(false);
        }}
        initialTargets={targets}
        hasImage={Boolean(item?.image_path)}
        onApply={handleTargetsApplied}
        title="Pilih Akun untuk Affiliate Ini"
      />
    </>
  );
}

export default function AffiliatePage({ automation = null, onManageAccounts = null }) {
  const toast = useToast();
  const confirm = useConfirm();

  const [vaultItems, setVaultItems] = useState([]);
  const [queueItems, setQueueItems] = useState([]);
  const [activeSection, setActiveSection] = useState("vault");
  const [targetChannel, setTargetChannel] = useState("threads");
  const [accountCatalog, setAccountCatalog] = useState(() => new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState(null);

  const [playbookModal, setPlaybookModal] = useState({
    open: false,
    item: null,
    playbook: "post",
  });

  const [busyKey, setBusyKey] = useState("");

  const loadAll = useCallback(async () => {
    setError("");
    const [vaultRes, queueRes, threadsRes, xRes, igRes, fbRes] = await Promise.allSettled([
      contentBankApi.getAffiliateItems(),
      contentBankApi.getContentBank("affiliate"),
      api.getThreadsAccounts(),
      api.getXAccounts(),
      api.getInstagramAccounts(),
      api.getAccounts(),
    ]);

    if (vaultRes.status === "fulfilled") {
      setVaultItems(Array.isArray(vaultRes.value) ? vaultRes.value : []);
    } else {
      setError(vaultRes.reason?.message || "Gagal memuat data affiliate");
    }

    if (queueRes.status === "fulfilled") {
      setQueueItems(Array.isArray(queueRes.value) ? queueRes.value : []);
    }

    setAccountCatalog(
      buildAccountCatalog(
        threadsRes.status === "fulfilled" ? threadsRes.value : [],
        xRes.status === "fulfilled" ? xRes.value : [],
        igRes.status === "fulfilled" ? igRes.value : [],
        fbRes.status === "fulfilled" ? fbRes.value : [],
      ),
    );
    setLoading(false);
  }, []);

  useEffect(() => {
    let active = true;
    async function init() {
      const [vaultRes, queueRes, threadsRes, xRes, igRes, fbRes] = await Promise.allSettled([
        contentBankApi.getAffiliateItems(),
        contentBankApi.getContentBank("affiliate"),
        api.getThreadsAccounts(),
        api.getXAccounts(),
        api.getInstagramAccounts(),
        api.getAccounts(),
      ]);
      if (!active) return;

      if (vaultRes.status === "fulfilled") {
        setVaultItems(Array.isArray(vaultRes.value) ? vaultRes.value : []);
      } else {
        setError(vaultRes.reason?.message || "Gagal memuat data affiliate");
      }

      if (queueRes.status === "fulfilled") {
        setQueueItems(Array.isArray(queueRes.value) ? queueRes.value : []);
      }

      setAccountCatalog(
        buildAccountCatalog(
          threadsRes.status === "fulfilled" ? threadsRes.value : [],
          xRes.status === "fulfilled" ? xRes.value : [],
          igRes.status === "fulfilled" ? igRes.value : [],
          fbRes.status === "fulfilled" ? fbRes.value : [],
        ),
      );
      setLoading(false);
    }
    init();
    return () => {
      active = false;
    };
  }, []);

  const openAddModal = () => {
    setEditingItem(null);
    setItemModalOpen(true);
  };

  const openEditModal = (item) => {
    setEditingItem(item);
    setItemModalOpen(true);
  };

  const openPlaybookModal = (item, playbook) => {
    setPlaybookModal({ open: true, item, playbook });
  };

  const handleDeleteVaultItem = async (item) => {
    const ok = await confirm(`Hapus link affiliate "${item.name}"?`);
    if (!ok) return;
    setBusyKey(`delVault:${item.id}`);
    try {
      await contentBankApi.deleteAffiliateItem(item.id);
      setVaultItems((prev) => prev.filter((row) => String(row.id) !== String(item.id)));
      toast?.success("Link affiliate dihapus");
    } catch (err) {
      toast?.error(err.message || "Gagal menghapus link affiliate");
    } finally {
      setBusyKey("");
    }
  };

  const handlePublishQueueTarget = async (targetId) => {
    if (busyKey) return;
    setBusyKey(`pub:${targetId}`);
    try {
      const res = await contentBankApi.publishContentTarget(targetId);
      toast?.success(
        res?.status === "unverified" ? "Terkirim (belum pasti, cek profil)" : "Berhasil diposting",
      );
      await loadAll();
    } catch (err) {
      toast?.error(err.message || "Gagal memposting target");
    } finally {
      setBusyKey("");
    }
  };

  const handleCancelQueueTarget = async (targetId) => {
    if (busyKey) return;
    setBusyKey(`cancel:${targetId}`);
    try {
      await contentBankApi.cancelContentTarget(targetId);
      toast?.success("Jadwal dibatalkan");
      await loadAll();
    } catch (err) {
      toast?.error(err.message || "Gagal membatalkan jadwal");
    } finally {
      setBusyKey("");
    }
  };

  const handleDeleteQueueItem = async (item) => {
    const ok = await confirm(`Hapus antrean "${item.title || "affiliate"}"?`);
    if (!ok) return;
    setBusyKey(`delQueue:${item.id}`);
    try {
      await contentBankApi.deleteContentItem(item.id);
      setQueueItems((prev) => prev.filter((row) => String(row.id) !== String(item.id)));
      toast?.success("Antrean dihapus");
    } catch (err) {
      toast?.error(err.message || "Gagal menghapus antrean");
    } finally {
      setBusyKey("");
    }
  };

  const resolveTargetLabel = (target) => {
    const ch = String(target.channel || "").toLowerCase();
    const id = String(target.account_id ?? target.accountId ?? "");
    const found = accountCatalog.get(accountKey(ch, id));
    const platformName = PLATFORM_META[ch]?.label || ch;
    return `${found?.label || id} · ${platformName}`;
  };

  const sortedVault = useMemo(
    () => [...vaultItems].sort((a, b) => clampScore(b.score) - clampScore(a.score)),
    [vaultItems],
  );

  return (
    <section className={styles.page} aria-label="Affiliate">
      <div className={styles.toolbar}>
        <div className={styles.toolbarPills} role="group" aria-label="Menu Affiliate">
          <button
            type="button"
            aria-pressed={activeSection === "vault"}
            className={`${styles.sectionPill} ${activeSection === "vault" ? styles.sectionPillActive : ""}`}
            onClick={() => setActiveSection("vault")}
          >
            <span>Daftar Link</span>
            <span className={styles.pillCount}>{vaultItems.length}</span>
          </button>
          <button
            type="button"
            aria-pressed={activeSection === "queue"}
            className={`${styles.sectionPill} ${activeSection === "queue" ? styles.sectionPillActive : ""}`}
            onClick={() => setActiveSection("queue")}
          >
            <span>Antrean Post</span>
            <span className={styles.pillCount}>{queueItems.length}</span>
          </button>
          <button
            type="button"
            aria-pressed={activeSection === "target"}
            className={`${styles.sectionPill} ${activeSection === "target" ? styles.sectionPillActive : ""}`}
            onClick={() => setActiveSection("target")}
          >
            <Search size={13} aria-hidden="true" />
            <span>Cari Target</span>
          </button>
        </div>

        <div className={styles.toolbarActions}>
          {activeSection === "target" ? (
            <div className={styles.targetChannelSwitch} role="group" aria-label="Kanal Cari Target">
              <button
                type="button"
                aria-pressed={targetChannel === "threads"}
                className={styles.targetChannelBtn}
                onClick={() => setTargetChannel("threads")}
              >
                <ThreadsIcon size={14} />
                <span>Threads</span>
              </button>
              <button
                type="button"
                aria-pressed={targetChannel === "x"}
                className={styles.targetChannelBtn}
                onClick={() => setTargetChannel("x")}
              >
                <XIcon size={14} />
                <span>X</span>
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={loadAll}
                aria-label="Muat ulang"
                title="Muat ulang"
              >
                <RefreshCw size={15} aria-hidden="true" />
              </button>
              <button type="button" className={styles.primaryBtn} onClick={openAddModal}>
                <Plus size={15} aria-hidden="true" />
                <span>Tambah Link</span>
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className={styles.errorBar} role="alert">
          <AlertCircle size={15} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className={styles.smallBtn} onClick={loadAll}>
            Coba lagi
          </button>
        </div>
      )}

      {activeSection === "vault" &&
        (loading ? (
          <div className={styles.grid}>
            <div className={styles.skeletonCard} />
            <div className={styles.skeletonCard} />
            <div className={styles.skeletonCard} />
            <div className={styles.skeletonCard} />
          </div>
        ) : sortedVault.length === 0 ? (
          <div className={styles.emptyCard}>
            <span className={styles.emptyIcon} aria-hidden="true">
              <Link2 size={22} />
            </span>
            <strong className={styles.emptyTitle}>Belum ada link affiliate</strong>
            <button type="button" className={styles.primaryBtn} onClick={openAddModal}>
              <Plus size={15} aria-hidden="true" />
              <span>Tambah Link</span>
            </button>
          </div>
        ) : (
          <div className={styles.grid}>
            {sortedVault.map((item) => {
              const hasImage = Boolean(item.image_path);
              const score = clampScore(item.score);
              const commissionLabel = formatCommission(item.commission);
              const safeUrl = isSafeHttpUrl(item.url) ? item.url : "";
              const isDeleting = busyKey === `delVault:${item.id}`;

              return (
                <article key={item.id} className={styles.vaultCard}>
                  <div
                    className={`${styles.vaultVisual} ${hasImage ? styles.vaultVisualImg : styles.vaultVisualSvg}`}
                  >
                    {item.program && (
                      <span className={styles.programBadge}>
                        {formatProgramLabel(item.program)}
                      </span>
                    )}
                    {commissionLabel && (
                      <span className={styles.commissionPill}>{commissionLabel}</span>
                    )}

                    {hasImage ? (
                      <img
                        src={resolveAssetUrl(item.image_path)}
                        alt={item.name}
                        className={styles.vaultImg}
                        loading="lazy"
                      />
                    ) : (
                      <VaultPlaceholderGraphic />
                    )}
                  </div>

                  <div className={styles.vaultBody}>
                    <div className={styles.vaultHeadRow}>
                      <h3 className={styles.vaultName}>{item.name}</h3>
                      <div className={styles.vaultIconActions}>
                        <button
                          type="button"
                          className={styles.tinyIconBtn}
                          onClick={() => openEditModal(item)}
                          aria-label={`Edit ${item.name}`}
                          title="Edit"
                        >
                          <Pencil size={13} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className={`${styles.tinyIconBtn} ${styles.dangerIcon}`}
                          onClick={() => handleDeleteVaultItem(item)}
                          disabled={isDeleting}
                          aria-label={`Hapus ${item.name}`}
                          title="Hapus"
                        >
                          {isDeleting ? (
                            <Loader2 size={13} className={styles.spin} aria-hidden="true" />
                          ) : (
                            <Trash2 size={13} aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className={styles.vaultMetaRow}>
                      {safeUrl ? (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={styles.domainChip}
                        >
                          <Link2 size={11} aria-hidden="true" />
                          <span>{extractDomain(item.url)}</span>
                          <ExternalLink size={10} aria-hidden="true" />
                        </a>
                      ) : (
                        <span className={styles.domainChip}>
                          <Link2 size={11} aria-hidden="true" />
                          <span>{extractDomain(item.url)}</span>
                        </span>
                      )}

                      {item.disclosure && (
                        <span className={styles.disclosureTag}>{item.disclosure}</span>
                      )}
                    </div>

                    <div className={styles.scoreRow} aria-label={`Skor ${score} dari 100`}>
                      <div className={styles.scoreTrack}>
                        <div className={styles.scoreFill} style={{ width: `${score}%` }} />
                      </div>
                      <span className={styles.scoreValue}>{score}</span>
                    </div>

                    <div className={styles.playbookBar}>
                      {PLAYBOOKS.map((pb) => {
                        const Icon = pb.Icon;
                        return (
                          <button
                            key={pb.key}
                            type="button"
                            className={styles.playbookBtn}
                            onClick={() => openPlaybookModal(item, pb.key)}
                          >
                            <Icon size={13} aria-hidden="true" />
                            <span>{pb.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ))}

      {activeSection === "queue" && (
        <section className={styles.queueSection} aria-label="Antrean Affiliate">
          {loading ? (
            <div className={styles.grid}>
              <div className={styles.skeletonQueue} />
              <div className={styles.skeletonQueue} />
            </div>
          ) : queueItems.length === 0 ? (
            <div className={styles.queueEmpty}>
              <span>Belum ada antrean affiliate</span>
            </div>
          ) : (
            <div className={styles.grid}>
              {queueItems.map((item) => {
                const targets = Array.isArray(item.targets) ? item.targets : [];
                const status = deriveItemStatus(item);
                const tone = channelStatusTone(status);
                const hasImage = Boolean(item.image_path);
                const schedule = pickEarliestSchedule(targets);
                const isDeleting = busyKey === `delQueue:${item.id}`;

                return (
                  <article key={item.id} className={styles.queueCard}>
                    <div className={styles.queueTop}>
                      {hasImage ? (
                        <img
                          src={resolveAssetUrl(item.image_path)}
                          alt={item.title || "Affiliate"}
                          className={styles.queueThumb}
                          loading="lazy"
                        />
                      ) : (
                        <div className={styles.queueThumbFallback} aria-hidden="true">
                          <FileText size={16} />
                        </div>
                      )}

                      <div className={styles.queueHeadline}>
                        <div className={styles.queueTitleRow}>
                          <strong className={styles.queueTitle}>
                            {item.title || "Konten Affiliate"}
                          </strong>
                          <span
                            className={`${styles.statusBadge} ${tone ? styles[`tone_${tone}`] : styles.tone_draft}`}
                          >
                            {formatStatusLabel(status)}
                          </span>
                        </div>
                        <p className={styles.queueExcerpt}>{item.text || "-"}</p>
                      </div>
                    </div>

                    <div className={styles.targetList}>
                      {targets.length === 0 ? (
                        <span className={styles.noTargetPill}>Belum pilih akun</span>
                      ) : (
                        targets.map((target) => {
                          const ch = String(target.channel || "").toLowerCase();
                          const Icon = PLATFORM_META[ch]?.Icon;
                          const tTone = channelStatusTone(target.status);
                          const pubBusy = busyKey === `pub:${target.id}`;
                          const cancelBusy = busyKey === `cancel:${target.id}`;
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
                                    onClick={() => handleCancelQueueTarget(target.id)}
                                    disabled={Boolean(busyKey)}
                                  >
                                    {cancelBusy ? (
                                      <Loader2
                                        size={11}
                                        className={styles.spin}
                                        aria-hidden="true"
                                      />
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
                                    onClick={() => handlePublishQueueTarget(target.id)}
                                    disabled={Boolean(busyKey)}
                                  >
                                    {pubBusy ? (
                                      <Loader2
                                        size={11}
                                        className={styles.spin}
                                        aria-hidden="true"
                                      />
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

                    <div className={styles.queueFooter}>
                      <span className={styles.metaItem}>
                        <Clock size={12} aria-hidden="true" />
                        <span>{formatScheduleTime(schedule)}</span>
                      </span>

                      <div className={styles.queueFooterRight}>
                        <span className={styles.metaItem}>
                          {hasImage ? (
                            <ImageIcon size={12} aria-hidden="true" />
                          ) : (
                            <FileText size={12} aria-hidden="true" />
                          )}
                          <span>{hasImage ? "1 Foto" : "Teks"}</span>
                        </span>

                        <button
                          type="button"
                          className={`${styles.smallBtn} ${styles.dangerText}`}
                          onClick={() => handleDeleteQueueItem(item)}
                          disabled={isDeleting}
                        >
                          {isDeleting ? (
                            <Loader2 size={12} className={styles.spin} aria-hidden="true" />
                          ) : (
                            <Trash2 size={12} aria-hidden="true" />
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
        </section>
      )}

      {activeSection === "target" && (
        <section className={styles.targetSection} aria-label="Cari Target Affiliate">
          <Suspense fallback={<div className="suspense-fallback">Memuat pencarian target...</div>}>
            {targetChannel === "threads" && (
              <ThreadsDashboard
                automation={automation}
                onManageAccounts={onManageAccounts}
                initialTab="agent"
                allowedTabs={AFFILIATE_THREADS_TABS}
              />
            )}
            {targetChannel === "x" && (
              <XDashboard
                automation={automation}
                onManageAccounts={onManageAccounts}
                initialTab="search"
                allowedTabs={AFFILIATE_X_TABS}
              />
            )}
          </Suspense>
        </section>
      )}

      <Modal
        open={itemModalOpen}
        onClose={() => setItemModalOpen(false)}
        title={editingItem ? "Edit Link Affiliate" : "Tambah Link Affiliate"}
        size="md"
      >
        {itemModalOpen && (
          <AffiliateItemFormBody
            editingItem={editingItem}
            onSaved={loadAll}
            onClose={() => setItemModalOpen(false)}
          />
        )}
      </Modal>

      <Modal
        open={playbookModal.open}
        onClose={() => setPlaybookModal((prev) => ({ ...prev, open: false }))}
        title="Bikin Konten Affiliate"
        size="md"
      >
        {playbookModal.open && playbookModal.item && (
          <PlaybookModalBody
            item={playbookModal.item}
            initialPlaybook={playbookModal.playbook}
            accountCatalog={accountCatalog}
            onQueued={loadAll}
            onClose={() => setPlaybookModal((prev) => ({ ...prev, open: false }))}
          />
        )}
      </Modal>
    </section>
  );
}

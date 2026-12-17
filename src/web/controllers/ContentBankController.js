const DataService = require("../services/dataService");
const QueueService = require("../services/queueService");
const Logger = require("../../utils/logger");
const chatReplyService = require("../../services/chatReplyService");
const { publishContentBankTarget } = require("../../services/contentBankPublisher");

const logger = new Logger("CONTENT-BANK-WEB");

const ALLOWED_SPACES = new Set(["growth", "affiliate"]);
const ALLOWED_PLAYBOOKS = new Set(["post", "comment", "quote", "dm"]);
const PLAYBOOK_CHANNEL_LIMITS = {
  x: 280,
  threads: 500,
  instagram: 2200,
  facebook: 2000,
  youtube: 5000,
};

let publishLockBusy = false;

function tryAcquirePublishLock() {
  if (publishLockBusy || QueueService.isAnyRunning()) return false;
  publishLockBusy = true;
  if (typeof QueueService.setExternalBusy === "function") {
    QueueService.setExternalBusy(true);
  }
  return true;
}

function releasePublishLock() {
  publishLockBusy = false;
  if (typeof QueueService.setExternalBusy === "function") {
    QueueService.setExternalBusy(false);
  }
}

function badRequest(res, error) {
  return res.status(400).json({ error });
}

function busyResponse(res) {
  return res
    .status(409)
    .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
}

function parsePositiveId(value) {
  const numeric = Number(value);
  if (!Number.isSafeInteger(numeric) || numeric <= 0) return null;
  return numeric;
}

function handleControllerError(res, error, fallbackMessage) {
  const statusCode =
    Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 600
      ? error.statusCode
      : 500;
  return res.status(statusCode).json({
    error: error?.message || fallbackMessage,
    ...(error?.code ? { code: error.code } : {}),
  });
}

function trimToMaxChars(value, maxChars) {
  const clean = String(value || "")
    .replace(/\r\n/g, "\n")
    .trim();
  if (clean.length <= maxChars) return clean;
  const chars = Array.from(clean);
  if (chars.length <= maxChars) return clean;
  const sliced = chars.slice(0, maxChars).join("").trim();
  const lastSpace = sliced.lastIndexOf(" ");
  if (lastSpace > Math.floor(maxChars * 0.6)) {
    return sliced.slice(0, lastSpace).trim();
  }
  return sliced;
}

function applyDisclosureWithinLimit(rawText, disclosure, maxChars) {
  const cleanText = String(rawText || "")
    .replace(/\r\n/g, "\n")
    .trim();
  const cleanDisclosure = String(disclosure || "").trim();
  if (!cleanDisclosure) {
    return trimToMaxChars(cleanText, maxChars);
  }
  const alreadyHasDisclosure = cleanText.toLowerCase().includes(cleanDisclosure.toLowerCase());
  if (alreadyHasDisclosure) {
    if (cleanText.length <= maxChars) return cleanText;
    const withoutDisclosure = cleanText
      .replace(new RegExp(cleanDisclosure.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig"), "")
      .replace(/\s+/g, " ")
      .trim();
    const budget = Math.max(1, maxChars - cleanDisclosure.length - 1);
    const trimmedBody = trimToMaxChars(withoutDisclosure, budget);
    return trimmedBody ? `${trimmedBody} ${cleanDisclosure}` : cleanDisclosure.slice(0, maxChars);
  }

  const budget = maxChars - cleanDisclosure.length - 1;
  if (budget <= 0) return cleanDisclosure.slice(0, maxChars);
  const trimmedBody = trimToMaxChars(cleanText, budget);
  return trimmedBody ? `${trimmedBody} ${cleanDisclosure}` : cleanDisclosure;
}

class ContentBankController {
  // ---- Account Presets ----

  static async listPresets(_req, res) {
    try {
      const presets = await DataService.listAccountPresets();
      return res.json(presets);
    } catch (error) {
      return handleControllerError(res, error, "Gagal memuat preset akun.");
    }
  }

  static async createPreset(req, res) {
    try {
      const { name, targets } = req.body || {};
      const created = await DataService.createAccountPreset({ name, targets });
      return res.json(created);
    } catch (error) {
      return handleControllerError(res, error, "Gagal membuat preset akun.");
    }
  }

  static async updatePreset(req, res) {
    const id = parsePositiveId(req.params?.id);
    if (!id) return badRequest(res, "ID preset tidak valid.");
    try {
      const { name, targets } = req.body || {};
      const updated = await DataService.updateAccountPreset(id, { name, targets });
      if (!updated) return res.status(404).json({ error: "Preset akun tidak ditemukan." });
      return res.json(updated);
    } catch (error) {
      return handleControllerError(res, error, "Gagal memperbarui preset akun.");
    }
  }

  static async deletePreset(req, res) {
    const id = parsePositiveId(req.params?.id);
    if (!id) return badRequest(res, "ID preset tidak valid.");
    try {
      const deleted = await DataService.deleteAccountPreset(id);
      if (!deleted) return res.status(404).json({ error: "Preset akun tidak ditemukan." });
      return res.json({ success: true });
    } catch (error) {
      return handleControllerError(res, error, "Gagal menghapus preset akun.");
    }
  }

  // ---- Bank Konten ----

  static async listItems(req, res) {
    const rawSpace =
      typeof req.query?.space === "string" ? req.query.space.trim().toLowerCase() : "";
    if (!ALLOWED_SPACES.has(rawSpace)) {
      return badRequest(res, "Parameter space wajib 'growth' atau 'affiliate'.");
    }
    try {
      const items = await DataService.listContentBankItems({
        space: rawSpace,
        status: typeof req.query?.status === "string" ? req.query.status : null,
        channel: typeof req.query?.channel === "string" ? req.query.channel : null,
        limit: req.query?.limit,
      });
      return res.json(items);
    } catch (error) {
      return handleControllerError(res, error, "Gagal memuat Bank Konten.");
    }
  }

  static async createItem(req, res) {
    const body = req.body || {};
    const rawSpace = typeof body.space === "string" ? body.space.trim().toLowerCase() : "";
    if (!ALLOWED_SPACES.has(rawSpace)) {
      return badRequest(res, "Parameter space wajib 'growth' atau 'affiliate'.");
    }
    try {
      const created = await DataService.createContentBankItem({
        ...body,
        space: rawSpace,
      });
      return res.json(created);
    } catch (error) {
      return handleControllerError(res, error, "Gagal membuat item Bank Konten.");
    }
  }

  static async updateItem(req, res) {
    const id = parsePositiveId(req.params?.id);
    if (!id) return badRequest(res, "ID konten tidak valid.");
    const body = req.body || {};
    if (body.space !== undefined) {
      const rawSpace = typeof body.space === "string" ? body.space.trim().toLowerCase() : "";
      if (!ALLOWED_SPACES.has(rawSpace)) {
        return badRequest(res, "Parameter space wajib 'growth' atau 'affiliate'.");
      }
    }
    try {
      const updated = await DataService.updateContentBankItem(id, body);
      if (!updated) return res.status(404).json({ error: "Item Bank Konten tidak ditemukan." });
      return res.json(updated);
    } catch (error) {
      return handleControllerError(res, error, "Gagal memperbarui item Bank Konten.");
    }
  }

  static async deleteItem(req, res) {
    const id = parsePositiveId(req.params?.id);
    if (!id) return badRequest(res, "ID konten tidak valid.");
    try {
      const deleted = await DataService.deleteContentBankItem(id);
      if (!deleted) return res.status(404).json({ error: "Item Bank Konten tidak ditemukan." });
      return res.json({ success: true });
    } catch (error) {
      return handleControllerError(res, error, "Gagal menghapus item Bank Konten.");
    }
  }

  static async publishTarget(req, res) {
    const targetId = parsePositiveId(req.params?.targetId ?? req.params?.id);
    if (!targetId) return badRequest(res, "ID target tidak valid.");

    const previewTarget = DataService.getContentBankTarget(targetId);
    const needsBrowserLock = String(previewTarget?.channel || "").toLowerCase() !== "youtube";
    if (needsBrowserLock && !tryAcquirePublishLock()) {
      return busyResponse(res);
    }

    try {
      const result = await publishContentBankTarget(targetId, { log: logger });
      return res.json(result);
    } catch (error) {
      return handleControllerError(res, error, "Gagal mempublish target Bank Konten.");
    } finally {
      if (needsBrowserLock) releasePublishLock();
    }
  }

  static async cancelTarget(req, res) {
    const targetId = parsePositiveId(req.params?.targetId ?? req.params?.id);
    if (!targetId) return badRequest(res, "ID target tidak valid.");
    try {
      const cancelled = await DataService.cancelContentBankTarget(targetId);
      if (!cancelled) {
        return res
          .status(404)
          .json({ error: "Target tidak ditemukan atau tidak dalam status terjadwal." });
      }
      return res.json({ success: true });
    } catch (error) {
      return handleControllerError(res, error, "Gagal membatalkan jadwal target.");
    }
  }

  // ---- Affiliate Vault ----

  static async listAffiliateItems(req, res) {
    try {
      const items = await DataService.listAffiliateItems({
        status: typeof req.query?.status === "string" ? req.query.status : null,
        program: typeof req.query?.program === "string" ? req.query.program : null,
        limit: req.query?.limit,
      });
      return res.json(items);
    } catch (error) {
      return handleControllerError(res, error, "Gagal memuat Affiliate Vault.");
    }
  }

  static async createAffiliateItem(req, res) {
    try {
      const created = await DataService.createAffiliateItem(req.body || {});
      return res.json(created);
    } catch (error) {
      return handleControllerError(res, error, "Gagal menambahkan item affiliate.");
    }
  }

  static async updateAffiliateItem(req, res) {
    const id = parsePositiveId(req.params?.id);
    if (!id) return badRequest(res, "ID item affiliate tidak valid.");
    try {
      const updated = await DataService.updateAffiliateItem(id, req.body || {});
      if (!updated) return res.status(404).json({ error: "Item affiliate tidak ditemukan." });
      return res.json(updated);
    } catch (error) {
      return handleControllerError(res, error, "Gagal memperbarui item affiliate.");
    }
  }

  static async deleteAffiliateItem(req, res) {
    const id = parsePositiveId(req.params?.id);
    if (!id) return badRequest(res, "ID item affiliate tidak valid.");
    try {
      const deleted = await DataService.deleteAffiliateItem(id);
      if (!deleted) return res.status(404).json({ error: "Item affiliate tidak ditemukan." });
      return res.json({ success: true });
    } catch (error) {
      return handleControllerError(res, error, "Gagal menghapus item affiliate.");
    }
  }

  static async draftAffiliatePlaybook(req, res) {
    const body = req.body || {};
    const affiliateItemId = parsePositiveId(body.affiliateItemId);
    if (!affiliateItemId) {
      return badRequest(res, "affiliateItemId wajib berupa angka positif.");
    }
    const playbook = typeof body.playbook === "string" ? body.playbook.trim().toLowerCase() : "";
    if (!ALLOWED_PLAYBOOKS.has(playbook)) {
      return badRequest(res, "playbook wajib salah satu dari: post, comment, quote, dm.");
    }
    const channel =
      body.channel === undefined || body.channel === null || body.channel === ""
        ? "threads"
        : typeof body.channel === "string"
          ? body.channel.trim().toLowerCase()
          : "";
    if (!Object.prototype.hasOwnProperty.call(PLAYBOOK_CHANNEL_LIMITS, channel)) {
      return badRequest(
        res,
        "channel wajib salah satu dari: threads, x, instagram, facebook, youtube.",
      );
    }
    const contextText =
      body.contextText === undefined || body.contextText === null
        ? ""
        : String(body.contextText).trim();
    if (contextText.length > 1000) {
      return badRequest(res, "contextText maksimal 1000 karakter.");
    }

    try {
      const item = await DataService.getAffiliateItem(affiliateItemId);
      if (!item) {
        return res.status(404).json({ error: "Item affiliate tidak ditemukan." });
      }

      const maxChars = PLAYBOOK_CHANNEL_LIMITS[channel];
      const promptParts = [
        `Buatkan draf ${playbook} untuk channel ${channel} (maksimal ${maxChars} karakter).`,
        `Produk: ${item.name} (${item.program}).`,
        item.talking_points ? `Poin utama: ${item.talking_points}.` : "",
        item.keywords ? `Kata kunci: ${item.keywords}.` : "",
        contextText ? `Konteks: ${contextText}` : "",
        item.disclosure ? `Sertakan disclosure: ${item.disclosure}.` : "",
      ].filter(Boolean);

      const generated = await chatReplyService.generateReply({
        buyerMessage: promptParts.join(" "),
        listingContext: {
          title: item.name,
          program: item.program,
          url: item.url,
          commission: item.commission,
          keywords: item.keywords,
          talkingPoints: item.talking_points,
          disclosure: item.disclosure,
          playbook,
          channel,
          maxChars,
        },
        history: [],
      });

      const draft = applyDisclosureWithinLimit(generated?.reply || "", item.disclosure, maxChars);
      if (!draft) {
        return res.status(502).json({ error: "AI tidak menghasilkan draf affiliate." });
      }

      return res.json({
        draft,
        charCount: draft.length,
        maxChars,
        playbook,
        channel,
        disclosure: item.disclosure || "",
        affiliateItemId: item.id,
        engine: generated?.engine || "api",
      });
    } catch (error) {
      return res.status(502).json({
        error: error?.message || "Gagal membuat draf playbook affiliate.",
      });
    }
  }
}

module.exports = ContentBankController;

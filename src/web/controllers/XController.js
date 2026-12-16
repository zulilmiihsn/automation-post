const crypto = require("node:crypto");
const DataService = require("../services/dataService");
const QueueService = require("../services/queueService");
const Logger = require("../../utils/logger");
const {
  buildXPostText,
  getXContentFingerprint,
  resolveXImage,
} = require("../../services/xContent");
const {
  getXUsername,
  isValidXUsername,
  normalizeXPostUrl,
  normalizeXUsername,
  openXSession,
  replyToXPost,
  searchXBuyerPosts,
} = require("../../services/xBrowser");
const { generateReply } = require("../../services/chatReplyService");

const xLogger = new Logger("X-WEB");
const MAX_X_POST_CHARS = 280;
const MIN_SEARCH_QUERY_CHARS = 2;
const MAX_SEARCH_QUERY_CHARS = 140;
const CONTROL_CHAR_PATTERN = /[\r\n\x00-\x1f]/;

const PRE_SUBMIT_REPLY_ERROR_CODES = new Set([
  "X_REPLY_PRE_SUBMIT_FAILED",
  "X_REPLY_COMPOSER_MISSING",
  "X_REPLY_COMPOSER_NOT_EMPTY",
  "X_REPLY_URL_MISMATCH",
  "X_REPLY_BLOCKED_BEFORE_SUBMIT",
  "X_REPLY_TEXT_INVALID",
  "X_REPLY_BASELINE_UNREADABLE",
  "X_ACCOUNT_IDENTITY_MISMATCH",
  "X_USERNAME_UNRESOLVED",
]);

const hashText = (text) => crypto.createHash("sha256").update(String(text), "utf8").digest("hex");

let xOperationBusy = false;

function tryAcquireXOperation() {
  if (xOperationBusy) return false;
  xOperationBusy = true;
  if (typeof QueueService.setExternalBusy === "function") QueueService.setExternalBusy(true);
  return true;
}

function releaseXOperation() {
  xOperationBusy = false;
  if (typeof QueueService.setExternalBusy === "function") QueueService.setExternalBusy(false);
}

function badRequest(res, error) {
  return res.status(400).json({ error });
}

function busyResponse(res) {
  return res
    .status(409)
    .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
}

function parseOptionalAccountIdQuery(req) {
  const raw = req?.query?.accountId;
  if (raw === undefined || raw === null || raw === "") {
    return { valid: true, accountId: null };
  }
  if (typeof raw !== "string" || !raw.trim() || raw.trim().length > 100) {
    return { valid: false, accountId: null };
  }
  return { valid: true, accountId: raw.trim() };
}

function parseLimit(raw, fallback, max) {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, max);
}

function parseScheduledAt(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  const withOffset = /\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[+-]\d{2}:?\d{2}|Z)$/i.test(raw)
    ? raw
    : `${raw}+08:00`;
  const time = Date.parse(withOffset);
  if (!Number.isFinite(time)) return null;
  return time;
}

function normalizeScheduleDate(time) {
  return new Date(time).toISOString().replace("T", " ").slice(0, 19);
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

function safeDeleteXReplyAttempt(accountId, postUrl, replyHash) {
  if (typeof DataService.deleteXReplyAttempt !== "function") return;
  if (!accountId || !postUrl || !replyHash) return;
  try {
    DataService.deleteXReplyAttempt(accountId, postUrl, replyHash);
  } catch (_error) {
    // Best-effort rollback for explicitly unsubmitted attempts.
  }
}

function isExplicitPreSubmitError(error) {
  if (!error) return false;
  if (error.submitted === false) return true;
  const code = String(error.code || error.message || "");
  return PRE_SUBMIT_REPLY_ERROR_CODES.has(code);
}

async function openLinkedXSession(account) {
  if (!account || !account.linked || !account.is_active) {
    throw new Error("Akun X tidak aktif atau belum login.");
  }
  return openXSession({
    profileDir: account.profile,
    accountName: account.name,
    retryLogin: false,
  });
}

class XController {
  static async listAccounts(_req, res) {
    try {
      const accounts = await DataService.listXAccounts();
      return res.json(accounts);
    } catch (error) {
      return res.status(500).json({ error: error?.message || "Gagal memuat akun X." });
    }
  }

  static async createAccount(req, res) {
    const name = String(req.body?.name || "").trim();
    if (!name || name.length > 100) {
      return badRequest(res, "Nama akun wajib diisi, maksimal 100 karakter.");
    }
    try {
      const account = await DataService.addXAccount(name);
      return res.json(account);
    } catch (error) {
      return res.status(500).json({ error: error?.message || "Gagal menambah akun X." });
    }
  }

  static async deleteAccount(req, res) {
    if (QueueService.isAnyRunning()) return busyResponse(res);
    const id = String(req.params?.id || "").trim();
    if (!id || id.length > 100) {
      return res.status(404).json({ error: "Akun X tidak ditemukan." });
    }
    try {
      const account = await DataService.getXAccount(id);
      if (!account) {
        return res.status(404).json({ error: "Akun X tidak ditemukan." });
      }
      await DataService.deleteXAccount(id);
      return res.json({ success: true });
    } catch (error) {
      return res.status(500).json({ error: error?.message || "Gagal menghapus akun X." });
    }
  }

  static async toggleAccount(req, res) {
    const id = String(req.params?.id || "").trim();
    if (!id || id.length > 100) {
      return res.status(404).json({ error: "Akun X tidak ditemukan." });
    }
    try {
      const updated = await DataService.toggleXAccount(id, Boolean(req.body?.isActive));
      if (!updated) return res.status(404).json({ error: "Akun X tidak ditemukan." });
      return res.json({ success: true, account: updated });
    } catch (error) {
      return res.status(500).json({ error: error?.message || "Gagal mengubah status akun X." });
    }
  }

  static async logoutAccount(req, res) {
    if (QueueService.isAnyRunning()) return busyResponse(res);
    const id = String(req.params?.id || "").trim();
    if (!id || id.length > 100) {
      return res.status(404).json({ error: "Akun X tidak ditemukan." });
    }
    try {
      const updated = await DataService.logoutXAccount(id);
      if (!updated) return res.status(404).json({ error: "Akun X tidak ditemukan." });
      return res.json({ success: true, account: updated });
    } catch (error) {
      return res.status(500).json({ error: error?.message || "Gagal keluar dari akun X." });
    }
  }

  static async preview(req, res) {
    const id = Number(req.query?.listingId);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return badRequest(res, "listingId tidak valid.");
    }
    try {
      const listings = await DataService.getListings();
      const listing = (listings || []).find((item) => Number(item.id) === id);
      if (!listing) {
        return res.status(404).json({ error: "Listing tidak ditemukan." });
      }
      const text = String(buildXPostText(listing) || "");
      const imagePath = resolveXImage(listing) || null;
      const expectedHash = getXContentFingerprint(listing) || null;
      return res.json({
        listingId: Number(listing.id),
        title: listing.title,
        text,
        charCount: text.length,
        maxChars: MAX_X_POST_CHARS,
        imagePath,
        expectedHash,
      });
    } catch (error) {
      return res.status(500).json({ error: error?.message || "Gagal membuat preview X." });
    }
  }

  static async listPosts(req, res) {
    const parsed = parseOptionalAccountIdQuery(req);
    if (!parsed.valid) {
      return badRequest(res, "Filter akun tidak valid.");
    }
    const limit = parseLimit(req.query?.limit, 50, 200);
    try {
      const posts = await DataService.listXPosts({ accountId: parsed.accountId, limit });
      return res.json(posts);
    } catch (error) {
      return res.status(500).json({ error: error?.message || "Gagal memuat riwayat post X." });
    }
  }

  static async listSchedules(req, res) {
    const accountId = typeof req.query?.accountId === "string" ? req.query.accountId.trim() : "";
    if (!accountId || accountId.length > 100) {
      return badRequest(res, "accountId wajib diisi.");
    }
    try {
      const schedules = await DataService.listXSchedules(accountId);
      return res.json(schedules);
    } catch (error) {
      return res.status(500).json({ error: error?.message || "Gagal memuat jadwal X." });
    }
  }

  static async createSchedule(req, res) {
    const { accountId, listingId, scheduledAt, expectedHash, previewHash } = req.body || {};
    const trimmedAccountId = typeof accountId === "string" ? accountId.trim() : "";
    if (!trimmedAccountId || trimmedAccountId.length > 100) {
      return badRequest(res, "Akun X wajib dipilih.");
    }
    try {
      const account = await DataService.getXAccount(trimmedAccountId);
      if (!account || !account.linked || !account.is_active) {
        return badRequest(res, "Akun X tidak valid, tidak aktif, atau belum login.");
      }
      const numericListingId = Number(listingId);
      if (!Number.isSafeInteger(numericListingId) || numericListingId <= 0) {
        return badRequest(res, "Listing tidak valid.");
      }
      const listings = await DataService.getListings();
      const listing = (listings || []).find((item) => Number(item.id) === numericListingId);
      if (!listing) {
        return badRequest(res, "Listing tidak ditemukan.");
      }
      const time = parseScheduledAt(scheduledAt);
      if (!time || time < Date.now() + 30_000) {
        return badRequest(res, "Jadwal harus lebih dari 30 detik di masa depan.");
      }
      const fingerprint = getXContentFingerprint(listing);
      const providedHash = String(expectedHash || previewHash || "").trim();
      if (!fingerprint || !providedHash || providedHash !== fingerprint) {
        return res.status(409).json({
          error: "Preview berubah sejak dipilih. Muat ulang preview sebelum menjadwalkan.",
        });
      }
      const text = String(buildXPostText(listing) || "");
      const normalizedDate = normalizeScheduleDate(time);
      const created = await DataService.createXSchedule({
        accountId: account.id,
        listingId: Number(listing.id),
        text,
        scheduledAt: normalizedDate,
        expectedHash: fingerprint,
      });
      if (!created) {
        return res.status(409).json({ error: "Listing ini sudah memiliki jadwal aktif." });
      }
      if (typeof created === "object") {
        return res.json(created);
      }
      if (typeof DataService.getXSchedule === "function") {
        const stored = await DataService.getXSchedule(created);
        if (stored) return res.json(stored);
      }
      return res.json({
        id: created,
        account_id: account.id,
        listing_id: Number(listing.id),
        text,
        scheduled_at: normalizedDate,
        expected_hash: fingerprint,
        status: "scheduled",
      });
    } catch (error) {
      return res.status(500).json({ error: error?.message || "Gagal membuat jadwal X." });
    }
  }

  static async cancelSchedule(req, res) {
    const id = Number(req.params?.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return badRequest(res, "ID jadwal tidak valid.");
    }
    try {
      const cancelled = await DataService.cancelXSchedule(id);
      if (!cancelled) {
        return res
          .status(404)
          .json({ error: "Jadwal tidak ditemukan atau tidak dapat dibatalkan." });
      }
      return res.json({ success: true });
    } catch (error) {
      return res.status(500).json({ error: error?.message || "Gagal membatalkan jadwal X." });
    }
  }

  static async searchPosts(req, res) {
    const rawAccountId = typeof req.body?.accountId === "string" ? req.body.accountId.trim() : "";
    const query = typeof req.body?.query === "string" ? req.body.query.trim() : "";
    const limit = parseLimit(req.body?.limit, 20, 50);

    if (!rawAccountId || rawAccountId.length > 100) {
      return badRequest(res, "Akun X wajib dipilih.");
    }
    if (
      query.length < MIN_SEARCH_QUERY_CHARS ||
      query.length > MAX_SEARCH_QUERY_CHARS ||
      CONTROL_CHAR_PATTERN.test(query)
    ) {
      return badRequest(
        res,
        `Kata kunci pencarian wajib ${MIN_SEARCH_QUERY_CHARS}-${MAX_SEARCH_QUERY_CHARS} karakter.`,
      );
    }

    const account = await DataService.getXAccount(rawAccountId);
    if (!account || !account.linked || !account.is_active) {
      return badRequest(res, "Akun X tidak valid, tidak aktif, atau belum login.");
    }

    if (QueueService.isAnyRunning() || !tryAcquireXOperation()) {
      return busyResponse(res);
    }

    let searchId = null;
    let session = null;
    try {
      searchId = await DataService.createXSearch({ accountId: account.id, query });
      session = await openLinkedXSession(account);
      const rawResults = await searchXBuyerPosts(session.page, {
        query,
        limit,
        ownUsername: account.username || "",
        log: xLogger,
      });
      const results = Array.isArray(rawResults) ? rawResults : [];
      await DataService.saveXSearchResults(searchId, results);
      await DataService.finishXSearch(searchId, {
        status: "completed",
        resultCount: results.length,
        error: null,
      });
      return res.json({ searchId, query, results });
    } catch (error) {
      const message = error?.message || "Gagal mencari postingan buyer di X.";
      if (searchId !== null && searchId !== undefined) {
        try {
          await DataService.finishXSearch(searchId, {
            status: "failed",
            resultCount: 0,
            error: message,
          });
        } catch (_finishError) {
          // Preserve original search error.
        }
      }
      return res.status(502).json({ error: message });
    } finally {
      if (session?.browser) {
        await session.browser.close().catch(() => {});
      }
      releaseXOperation();
    }
  }

  static async listSearches(req, res) {
    const parsed = parseOptionalAccountIdQuery(req);
    if (!parsed.valid) {
      return badRequest(res, "Filter akun pencarian tidak valid.");
    }
    const limit = parseLimit(req.query?.limit, 20, 100);
    try {
      const rows = await DataService.listXSearches({ accountId: parsed.accountId, limit });
      return res.json(rows);
    } catch (error) {
      return res.status(500).json({ error: error?.message || "Gagal memuat riwayat pencarian X." });
    }
  }

  static async getSearchResults(req, res) {
    const id = Number(req.params?.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return badRequest(res, "ID pencarian tidak valid.");
    }
    try {
      const results = await DataService.getXSearchResults(id);
      return res.json(results);
    } catch (error) {
      return res.status(500).json({ error: error?.message || "Gagal memuat hasil pencarian X." });
    }
  }

  static async generateReplyDraft(req, res) {
    const buyerMessage = String(req.body?.buyerMessage || "").trim();
    const author = String(req.body?.author || "").trim();
    const query = String(req.body?.query || "").trim();

    if (!buyerMessage || buyerMessage.length > 1000) {
      return badRequest(res, "Teks postingan buyer wajib diisi (maksimal 1000 karakter).");
    }

    try {
      const draft = await generateReply({
        buyerMessage,
        username: author,
        listingContext: query ? { query } : {},
        history: [],
      });
      const reply = trimToMaxChars(draft?.reply || "", MAX_X_POST_CHARS);
      if (!reply) {
        return res.status(502).json({ error: "AI tidak menghasilkan draf balasan." });
      }
      return res.json({
        reply,
        charCount: reply.length,
        maxChars: MAX_X_POST_CHARS,
        engine: draft?.engine || "api",
      });
    } catch (error) {
      return res.status(502).json({ error: error?.message || "Gagal membuat draf balasan AI." });
    }
  }

  static async replyToPost(req, res) {
    const rawAccountId = typeof req.body?.accountId === "string" ? req.body.accountId.trim() : "";
    const postUrl = normalizeXPostUrl(req.body?.postUrl || "");
    const text = String(req.body?.text || "").trim();

    if (!rawAccountId || rawAccountId.length > 100) {
      return badRequest(res, "Akun X wajib dipilih.");
    }
    if (!postUrl) {
      return badRequest(res, "URL postingan X tidak valid.");
    }
    if (!text || text.length > MAX_X_POST_CHARS) {
      return badRequest(res, `Balasan wajib diisi, maksimal ${MAX_X_POST_CHARS} karakter.`);
    }

    const account = await DataService.getXAccount(rawAccountId);
    if (!account || !account.linked || account.is_active === false) {
      return badRequest(res, "Akun X tidak valid, tidak aktif, atau belum login.");
    }
    const expectedUsername = normalizeXUsername(account.username || "");
    if (!expectedUsername || !isValidXUsername(expectedUsername)) {
      return badRequest(
        res,
        "Username akun X belum terverifikasi. Login ulang akun X terlebih dahulu.",
      );
    }

    if (QueueService.isAnyRunning() || !tryAcquireXOperation()) {
      return busyResponse(res);
    }

    const replyHash = hashText(`${postUrl}\0${text}`);
    let reserved = false;
    let submitted = false;
    let session = null;

    try {
      session = await openLinkedXSession(account);
      const liveUsername = normalizeXUsername(await getXUsername(session.page, xLogger));
      if (!liveUsername || liveUsername !== expectedUsername) {
        const mismatchError = /** @type {Error & { code?: string, submitted?: boolean }} */ (
          new Error(
            `Identitas sesi X (@${liveUsername || "-"}) tidak cocok dengan akun tersimpan (@${expectedUsername}).`,
          )
        );
        mismatchError.code = "X_ACCOUNT_IDENTITY_MISMATCH";
        mismatchError.submitted = false;
        throw mismatchError;
      }
      const outcome = await replyToXPost(session.page, {
        postUrl,
        text,
        username: liveUsername,
        log: xLogger,
        beforeSubmit: async () => {
          const ok = Boolean(await DataService.reserveXReply(account.id, postUrl, replyHash, text));
          if (ok) reserved = true;
          return ok;
        },
        onSubmitted: async (info, extra) => {
          submitted = true;
          const deliveryVerified =
            typeof info === "boolean" ? info : Boolean(info?.deliveryVerified);
          const replyUrl =
            (typeof extra === "object" && extra ? extra.replyUrl : null) ||
            (typeof info === "object" && info ? info.replyUrl : null) ||
            null;
          return DataService.updateXReplyAttempt(account.id, postUrl, replyHash, {
            status: deliveryVerified ? "submitted" : "unverified",
            replyUrl,
            error: null,
          });
        },
      });

      const deliveryVerified = Boolean(outcome?.deliveryVerified);
      const replyUrl = outcome?.replyUrl || null;
      if (reserved && !submitted) {
        submitted = true;
        await DataService.updateXReplyAttempt(account.id, postUrl, replyHash, {
          status: deliveryVerified ? "submitted" : "unverified",
          replyUrl,
          error: null,
        });
      }

      return res.json({
        success: true,
        deliveryVerified,
        replyUrl,
      });
    } catch (error) {
      if (reserved && !submitted && isExplicitPreSubmitError(error)) {
        safeDeleteXReplyAttempt(account.id, postUrl, replyHash);
      } else if (reserved && !submitted) {
        try {
          await DataService.updateXReplyAttempt(account.id, postUrl, replyHash, {
            status: "unverified",
            replyUrl: null,
            error: String(error?.code || error?.message || "X_REPLY_FAILED"),
          });
        } catch (_updateError) {
          // Keep original failure code.
        }
      }
      return res
        .status(409)
        .json({ error: error?.code || error?.message || "Gagal mengirim balasan X." });
    } finally {
      if (session?.browser) {
        await session.browser.close().catch(() => {});
      }
      releaseXOperation();
    }
  }

  static async listReplies(req, res) {
    const parsed = parseOptionalAccountIdQuery(req);
    if (!parsed.valid) {
      return badRequest(res, "Filter akun balasan tidak valid.");
    }
    const limit = parseLimit(req.query?.limit, 50, 200);
    try {
      const rows = await DataService.listXReplies({ accountId: parsed.accountId, limit });
      return res.json(rows);
    } catch (error) {
      return res.status(500).json({ error: error?.message || "Gagal memuat riwayat balasan X." });
    }
  }
}

module.exports = XController;

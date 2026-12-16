const crypto = require("node:crypto");
const DataService = require("../services/dataService");
const QueueService = require("../services/queueService");
const {
  buildInstagramCaption,
  getInstagramContentFingerprint,
  resolveInstagramImage,
} = require("../../services/instagramContent");
const {
  getInstagramUsername,
  isInstagramLoggedIn,
  normalizeInstagramPostUrl,
  normalizeInstagramThreadUrl,
  openInstagramSession,
  readInstagramMetrics,
} = require("../../services/instagramBrowser");
const {
  readInstagramInbox,
  readInstagramThread,
  sendInstagramText,
} = require("../../services/instagramDm");
const { generateReply } = require("../../services/chatReplyService");
const Logger = require("../../utils/logger");

const logger = new Logger("INSTAGRAM-WEB");
const hashText = (text) => crypto.createHash("sha256").update(String(text), "utf8").digest("hex");

function badRequest(res, error) {
  return res.status(400).json({ error });
}

function busy(res) {
  return res
    .status(409)
    .json({ error: "Ada otomasi yang sedang berjalan. Tunggu sampai selesai." });
}

function parseScheduledAt(value) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  const withOffset = /\d{2}:\d{2}(?:[+-]\d{2}:?\d{2}|Z)$/i.test(raw) ? raw : `${raw}+08:00`;
  const time = Date.parse(withOffset);
  if (!Number.isFinite(time)) return null;
  return time;
}

function normalizeSchedulesDate(time) {
  return new Date(time).toISOString().replace("T", " ").slice(0, 19);
}

let instagramOperationBusy = false;

function tryAcquireInstagramOperation() {
  if (instagramOperationBusy) return false;
  instagramOperationBusy = true;
  if (typeof QueueService.setExternalBusy === "function") QueueService.setExternalBusy(true);
  return true;
}

function releaseInstagramOperation() {
  instagramOperationBusy = false;
  if (typeof QueueService.setExternalBusy === "function") QueueService.setExternalBusy(false);
}

function parseOptionalAccountId(req) {
  const raw = req?.body?.accountId;
  if (raw === undefined || raw === null || raw === "") {
    return { valid: true, accountId: null };
  }
  if (typeof raw !== "string" || !raw.trim() || raw.length > 100) {
    return { valid: false, accountId: null };
  }
  return { valid: true, accountId: raw.trim() };
}

function normalizeInstagramUsername(value) {
  return String(value || "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase();
}

function isValidInstagramUsername(value) {
  return /^[a-z0-9._]{1,30}$/i.test(String(value || ""));
}

function createCodedError(code, message) {
  const error = /** @type {Error & { code?: string }} */ (new Error(message || code));
  error.code = code;
  return error;
}

async function verifyInstagramSessionIdentity(
  page,
  account,
  { requireStoredUsername = false } = {},
) {
  const expectedUsername = normalizeInstagramUsername(account?.username || "");
  if (requireStoredUsername && !isValidInstagramUsername(expectedUsername)) {
    throw createCodedError(
      "INSTAGRAM_ACCOUNT_USERNAME_MISSING",
      "Username akun Instagram belum terverifikasi. Login ulang akun Instagram terlebih dahulu.",
    );
  }
  let rawLive;
  try {
    rawLive = await getInstagramUsername(page, logger);
  } catch (error) {
    throw createCodedError(
      "INSTAGRAM_ACCOUNT_IDENTITY_UNREADABLE",
      `Identitas sesi Instagram tidak terbaca dari browser: ${error?.message || error}`,
    );
  }
  const liveUsername = normalizeInstagramUsername(rawLive);
  if (!isValidInstagramUsername(liveUsername)) {
    throw createCodedError(
      "INSTAGRAM_ACCOUNT_IDENTITY_UNREADABLE",
      "Identitas sesi Instagram tidak valid.",
    );
  }
  if (expectedUsername && liveUsername !== expectedUsername) {
    throw createCodedError(
      "INSTAGRAM_ACCOUNT_IDENTITY_MISMATCH",
      `Identitas sesi Instagram (@${liveUsername}) tidak cocok dengan akun tersimpan (@${expectedUsername}). Login ulang secara manual.`,
    );
  }
  return liveUsername;
}

async function withSession(account, fn, { requireStoredUsername = false } = {}) {
  if (!account || !account.linked || !account.is_active) {
    throw createCodedError(
      "INSTAGRAM_ACCOUNT_INACTIVE",
      "Akun Instagram tidak aktif atau belum login.",
    );
  }
  const expectedUsername = normalizeInstagramUsername(account.username || "");
  if (requireStoredUsername && !isValidInstagramUsername(expectedUsername)) {
    throw createCodedError(
      "INSTAGRAM_ACCOUNT_USERNAME_MISSING",
      "Username akun Instagram belum terverifikasi. Login ulang akun Instagram terlebih dahulu.",
    );
  }
  if (!tryAcquireInstagramOperation()) {
    throw Object.assign(new Error("Ada operasi Instagram lain yang sedang berjalan."), {
      code: "INSTAGRAM_BUSY",
    });
  }
  let session = null;
  try {
    session = await openInstagramSession({
      profileDir: account.profile,
      accountName: account.name,
    });
    if (!(await isInstagramLoggedIn(session.page))) throw new Error("Sesi Instagram tidak valid.");
    const liveUsername = await verifyInstagramSessionIdentity(session.page, account, {
      requireStoredUsername,
    });
    return await fn(session.page, liveUsername);
  } finally {
    if (session?.browser) await session.browser.close().catch(() => {});
    releaseInstagramOperation();
  }
}

class InstagramController {
  static listAccounts(_req, res) {
    return res.json(DataService.listInstagramAccounts());
  }

  static createAccount(req, res) {
    const name = String(req.body?.name || "").trim();
    if (!name || name.length > 100)
      return badRequest(res, "Nama akun wajib, maksimal 100 karakter.");
    const account = DataService.addInstagramAccount(name, req.body?.accountType || "personal");
    return res.json(account);
  }

  static deleteAccount(req, res) {
    if (QueueService.isAnyRunning()) return busy(res);
    const id = String(req.params?.id || "");
    if (!DataService.getInstagramAccount(id))
      return res.status(404).json({ error: "Akun tidak ditemukan." });
    DataService.deleteInstagramAccount(id);
    return res.json({ success: true });
  }

  static toggleAccount(req, res) {
    const id = String(req.params?.id || "");
    const updated = DataService.toggleInstagramAccount(id, Boolean(req.body?.isActive));
    if (!updated) return res.status(404).json({ error: "Akun Instagram tidak ditemukan." });
    return res.json({ success: true, account: updated });
  }

  static logoutAccount(req, res) {
    if (QueueService.isAnyRunning()) return busy(res);
    const id = String(req.params?.id || "");
    const updated = DataService.logoutInstagramAccount(id);
    if (!updated) return res.status(404).json({ error: "Akun Instagram tidak ditemukan." });
    return res.json({ success: true, account: updated });
  }

  static async preview(req, res) {
    const id = Number(req.query?.listingId);
    const listings = await DataService.getListings();
    const listing = listings.find((item) => Number(item.id) === id);
    if (!listing) return badRequest(res, "Listing tidak ditemukan.");
    const imagePath = resolveInstagramImage(listing);
    return res.json({
      listingId: Number(listing.id),
      title: listing.title,
      caption: buildInstagramCaption(listing),
      imagePath,
      fingerprint: getInstagramContentFingerprint(listing),
    });
  }

  static listPosts(req, res) {
    const accountId = req.query?.accountId ? String(req.query.accountId) : null;
    return res.json(DataService.listInstagramPosts({ accountId }));
  }

  static listSchedules(req, res) {
    const accountId = req.query?.accountId ? String(req.query.accountId) : null;
    if (!accountId) return badRequest(res, "accountId wajib diisi.");
    return res.json(DataService.listInstagramSchedules(accountId));
  }

  static async createSchedule(req, res) {
    const { accountId, listingId, scheduledAt, previewHash } = req.body || {};
    const account = DataService.getInstagramAccount(String(accountId || ""));
    if (!account || !account.linked || !account.is_active)
      return badRequest(res, "Akun Instagram tidak valid, tidak aktif, atau belum login.");
    const listings = await DataService.getListings();
    const listing = listings.find((item) => Number(item.id) === Number(listingId));
    if (!listing) return badRequest(res, "Listing tidak ditemukan.");
    const time = parseScheduledAt(scheduledAt);
    if (!time || time < Date.now() + 30_000)
      return badRequest(res, "Jadwal harus lebih dari 30 detik di masa depan (WITA).");
    const fingerprint = getInstagramContentFingerprint(listing);
    if (!fingerprint || !previewHash || fingerprint !== String(previewHash))
      return badRequest(
        res,
        "Preview berubah sejak dipilih. Perbarui preview lalu jadwalkan ulang.",
      );
    const id = DataService.createInstagramSchedule({
      accountId: account.id,
      listingId: Number(listing.id),
      caption: buildInstagramCaption(listing),
      scheduledAt: normalizeSchedulesDate(time),
      expectedHash: fingerprint,
    });
    if (!id) return res.status(409).json({ error: "Listing ini sudah memiliki jadwal aktif." });
    return res.json(DataService.getInstagramSchedule(id));
  }

  static cancelSchedule(req, res) {
    const id = Number(req.params?.id);
    if (!DataService.cancelInstagramSchedule(id))
      return res.status(409).json({ error: "Jadwal tidak dapat dibatalkan." });
    return res.json({ success: true });
  }

  static analytics(req, res) {
    const accountId = req.query?.accountId ? String(req.query.accountId) : null;
    return res.json(DataService.getInstagramAnalytics({ accountId }));
  }

  static async captureMetrics(req, res) {
    if (QueueService.isAnyRunning()) return busy(res);
    const account = DataService.getInstagramAccount(String(req.body?.accountId || ""));
    if (!account) return badRequest(res, "Akun tidak ditemukan.");
    const post = DataService.getInstagramPost(Number(req.body?.postId));
    if (!post || post.account_id !== account.id || !post.post_url)
      return badRequest(res, "Postingan dengan permalink tidak ditemukan.");
    try {
      const metrics = await withSession(account, (page) =>
        readInstagramMetrics(page, post.post_url, { log: logger }),
      );
      DataService.saveInstagramMetrics(account.id, post.id, metrics);
      return res.json({ success: true, metrics });
    } catch (error) {
      return res.status(502).json({ error: error.message || "Gagal membaca insight Instagram." });
    }
  }

  static listThreads(req, res) {
    const accountId = req.query?.accountId ? String(req.query.accountId) : null;
    return res.json(DataService.listInstagramThreads({ accountId }));
  }

  static getThreadMessages(req, res) {
    const key = String(req.params?.key || "");
    return res.json(DataService.getInstagramMessages(key));
  }

  static async syncThreads(req, res) {
    const parsed = parseOptionalAccountId(req);
    if (!parsed.valid) return badRequest(res, "Akun Instagram tidak valid.");
    if (QueueService.isAnyRunning()) return busy(res);
    let accounts;
    if (parsed.accountId) {
      const account = DataService.getInstagramAccount(parsed.accountId);
      if (!account) return res.status(404).json({ error: "Akun Instagram tidak ditemukan." });
      if (!account.linked || !account.is_active) {
        return res.status(409).json({ error: "Akun Instagram tidak aktif atau belum login." });
      }
      accounts = [account];
    } else {
      accounts = DataService.listInstagramAccounts().filter(
        (item) => item.linked && item.is_active,
      );
    }
    let threads = 0;
    let messages = 0;
    let succeeded = 0;
    const errors = [];
    try {
      for (const account of accounts) {
        try {
          await withSession(account, async (page, username) => {
            const inbox = await readInstagramInbox(page, { log: logger });
            for (const row of inbox.slice(0, 10)) {
              const key = DataService.upsertInstagramThread({
                accountId: account.id,
                buyer: row.buyer,
                href: row.href,
              });
              const rows = await readInstagramThread(page, {
                threadUrl: row.href,
                username,
                log: logger,
              });
              for (const item of rows) {
                const saved = DataService.addInstagramMessage(
                  key,
                  item.isOutgoing === true
                    ? "bot"
                    : item.isOutgoing === false
                      ? "human"
                      : "unknown",
                  item.text,
                  {
                    messageId: item.messageId,
                    directionVerified: item.directionVerified,
                  },
                );
                if (saved) messages += 1;
              }
              threads += 1;
            }
          });
          succeeded += 1;
        } catch (accountError) {
          const message = accountError?.message || "Gagal menyinkronkan DM Instagram.";
          logger.warn(`Sync DM Instagram gagal untuk ${account.name || account.id}: ${message}`);
          errors.push({
            accountId: account.id,
            accountName: account.name || account.id,
            error: message,
          });
        }
      }
      if (accounts.length > 0 && succeeded === 0) {
        const primaryError = errors[0]?.error || "Gagal menyinkronkan DM Instagram.";
        return res
          .status(502)
          .json(errors.length > 1 ? { error: primaryError, errors } : { error: primaryError });
      }
      if (errors.length > 0) {
        return res.json({ success: true, threads, messages, errors });
      }
      return res.json({ success: true, threads, messages });
    } catch (error) {
      return res.status(502).json({ error: error.message || "Gagal menyinkronkan DM Instagram." });
    }
  }

  static async sendMessage(req, res) {
    if (QueueService.isAnyRunning()) return busy(res);
    const account = DataService.getInstagramAccount(String(req.body?.accountId || ""));
    if (!account || !account.linked || !account.is_active)
      return badRequest(res, "Akun Instagram tidak valid, tidak aktif, atau belum login.");
    if (!isValidInstagramUsername(normalizeInstagramUsername(account.username || "")))
      return badRequest(
        res,
        "Username akun Instagram belum terverifikasi. Login ulang akun Instagram terlebih dahulu.",
      );
    const threadUrl = normalizeInstagramThreadUrl(req.body?.threadUrl);
    if (!threadUrl) return badRequest(res, "URL thread Instagram tidak valid.");
    const text = String(req.body?.text || "").trim();
    if (!text || text.length > 1000) return badRequest(res, "Pesan maksimal 1000 karakter.");

    try {
      const result = await withSession(
        account,
        async (page, username) => {
          const before = await readInstagramThread(page, { threadUrl, username, log: logger });
          const last = before[before.length - 1];
          if (before.some((item) => !item.directionVerified))
            return {
              skipped: "Ada pesan yang arahnya tidak terverifikasi; kirim diblokir.",
            };
          if (!last || !last.directionVerified || !last.messageId || last.isOutgoing)
            return { skipped: "Pesan terakhir bukan pembeli yang terverifikasi." };
          const incomingHash = hashText(`${last.messageId}\0${last.text}`);
          const threadId = new URL(threadUrl).pathname.split("/").filter(Boolean).pop();
          const key = DataService.upsertInstagramThread({
            accountId: account.id,
            buyer: threadId,
            href: threadUrl,
            lastMessage: last.text,
          });
          const outcome = await sendInstagramText(page, "api", text, {
            threadUrl,
            username,
            beforeSubmit: async () => {
              const current = await readInstagramThread(page, { threadUrl, username, log: logger });
              const latest = current[current.length - 1];
              if (current.some((item) => !item.directionVerified)) return false;
              if (!latest || latest.messageId !== last.messageId || latest.text !== last.text)
                return false;
              return DataService.reserveInstagramDm(account.id, threadUrl, incomingHash);
            },
            onSubmitted: (deliveryVerified) =>
              DataService.updateInstagramDmAttempt(
                account.id,
                threadUrl,
                incomingHash,
                deliveryVerified ? "submitted" : "unverified",
              ),
            log: logger,
          });
          const deliveryVerified = Boolean(outcome?.deliveryVerified);
          DataService.addInstagramMessage(key, "bot", text, {
            messageId: deliveryVerified ? outcome.messageId || null : null,
            directionVerified: deliveryVerified,
          });
          return outcome;
        },
        { requireStoredUsername: true },
      );
      if (result.skipped) return res.status(409).json({ error: result.skipped });
      return res.json({
        ...result,
        message: result.deliveryVerified
          ? "Terkirim dan terverifikasi di layar."
          : "Submit diamati; pengiriman belum terverifikasi.",
      });
    } catch (error) {
      const code = error?.code || error?.message || "INSTAGRAM_DM_FAILED";
      return res.status(409).json({ error: code });
    }
  }

  static async runFollowup(req, res) {
    const parsed = parseOptionalAccountId(req);
    if (!parsed.valid) return badRequest(res, "Akun Instagram tidak valid.");
    if (QueueService.isAnyRunning()) return busy(res);
    if (parsed.accountId) {
      const explicitAccount = DataService.getInstagramAccount(parsed.accountId);
      if (!explicitAccount) {
        return res.status(404).json({ error: "Akun Instagram tidak ditemukan." });
      }
      if (!explicitAccount.linked || !explicitAccount.is_active) {
        return res.status(409).json({ error: "Akun Instagram tidak aktif atau belum login." });
      }
      if (!isValidInstagramUsername(normalizeInstagramUsername(explicitAccount.username || ""))) {
        return res.status(409).json({
          error:
            "Username akun Instagram belum terverifikasi. Login ulang akun Instagram terlebih dahulu.",
        });
      }
    }
    const candidates = DataService.getInstagramFollowupCandidates(
      parsed.accountId ? { accountId: parsed.accountId } : undefined,
    );
    if (!candidates.length) return res.json({ success: true, handled: 0 });
    if (!tryAcquireInstagramOperation()) return busy(res);
    let handled = 0;
    let uncertain = false;
    let session = null;
    let sessionAccountId = null;
    let sessionUsername = "";
    try {
      for (const thread of candidates) {
        const account = DataService.getInstagramAccount(thread.account_id);
        if (!account || !account.linked || !account.is_active) continue;
        if (!isValidInstagramUsername(normalizeInstagramUsername(account.username || ""))) {
          throw createCodedError(
            "INSTAGRAM_ACCOUNT_USERNAME_MISSING",
            "Username akun Instagram belum terverifikasi. Login ulang akun Instagram terlebih dahulu.",
          );
        }
        if (sessionAccountId !== account.id) {
          if (session?.browser) await session.browser.close().catch(() => {});
          session = null;
          sessionAccountId = null;
          sessionUsername = "";
          const opened = await openInstagramSession({
            profileDir: account.profile,
            accountName: account.name,
          });
          try {
            if (!(await isInstagramLoggedIn(opened.page)))
              throw new Error("Sesi Instagram tidak valid.");
            sessionUsername = await verifyInstagramSessionIdentity(opened.page, account, {
              requireStoredUsername: true,
            });
          } catch (identityError) {
            await opened.browser.close().catch(() => {});
            throw identityError;
          }
          session = opened;
          sessionAccountId = account.id;
        }
        const threadUrl = normalizeInstagramThreadUrl(thread.href);
        if (!threadUrl) continue;
        const username = sessionUsername;
        const rows = await readInstagramThread(session.page, {
          threadUrl,
          username,
          log: logger,
        });
        const last = rows[rows.length - 1];
        if (!last || !last.directionVerified || !last.isOutgoing || !last.messageId) continue;
        if (rows.some((item) => !item.directionVerified)) continue;
        const previousHash = hashText(`followup\0${last.text}`);
        const draft = await generateReply({
          buyerMessage: last.text,
          history: rows.slice(-5).map((row) => ({ text: row.text, isOutgoing: row.isOutgoing })),
          followup: true,
          username,
        });
        const text = String(draft.reply || "").trim();
        if (!text) continue;
        const outcome = await sendInstagramText(session.page, draft.engine || "api", text, {
          threadUrl,
          username,
          beforeSubmit: async () => {
            const current = await readInstagramThread(session.page, {
              threadUrl,
              username,
              log: logger,
            });
            const latest = current[current.length - 1];
            if (current.some((item) => !item.directionVerified)) return false;
            if (!latest || latest.messageId !== last.messageId) return false;
            return DataService.reserveInstagramDm(account.id, threadUrl, previousHash);
          },
          onSubmitted: (deliveryVerified) =>
            DataService.updateInstagramDmAttempt(
              account.id,
              threadUrl,
              previousHash,
              deliveryVerified ? "submitted" : "unverified",
            ),
          log: logger,
        });
        const deliveryVerified = Boolean(outcome?.deliveryVerified);
        DataService.addInstagramMessage(thread.key, "bot", text, {
          messageId: deliveryVerified ? outcome.messageId || null : null,
          directionVerified: deliveryVerified,
        });
        if (deliveryVerified) {
          DataService.bumpInstagramFollowup(thread.key);
          handled += 1;
        } else {
          uncertain = true;
          break;
        }
      }
      if (uncertain) {
        return res.status(409).json({
          success: false,
          error: "Follow-up Instagram dihentikan karena pengiriman belum terverifikasi.",
          handled,
          uncertain: true,
        });
      }
      return res.json({ success: true, handled, uncertain: false });
    } catch (error) {
      uncertain = true;
      return res.status(409).json({
        success: false,
        error: error.message || "Follow-up Instagram terhenti.",
        handled,
        uncertain: true,
      });
    } finally {
      if (session?.browser) await session.browser.close().catch(() => {});
      releaseInstagramOperation();
    }
  }
}

module.exports = InstagramController;

const DataService = require("../web/services/dataService");
const { computeContentBankHash } = require("../web/services/contentBankStore");
const { resolveAssetPath } = require("../utils/assetFiles");
const Logger = require("../utils/logger");
const threadsBrowser = require("./threadsBrowser");
const threadsReplies = require("./threadsReplies");
const instagramBrowser = require("./instagramBrowser");
const xBrowser = require("./xBrowser");

const defaultLogger = new Logger("CONTENT-BANK-PUB");

const CHANNEL_LIMITS = {
  x: 280,
  threads: 500,
  instagram: 2200,
};

/**
 * @param {string} code
 * @param {string} message
 * @param {number} [statusCode]
 */
function createPublisherError(code, message, statusCode = 400) {
  /** @type {Error & { code?: string, statusCode?: number }} */
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

/**
 * Validates target payload strictly against channel constraints before claiming or opening a browser.
 * @param {{ channel?: string, text?: string, imagePath?: string | null }} input
 */
function validateTargetForChannel({ channel, text, imagePath } = {}) {
  const ch = String(channel || "")
    .trim()
    .toLowerCase();
  const cleanText = String(text || "").trim();
  const cleanImage = String(imagePath || "").trim();

  if (ch === "facebook") {
    return {
      ok: false,
      code: "CHANNEL_UNSUPPORTED",
      error: "Auto-publish Bank Konten belum mendukung channel Facebook.",
    };
  }

  if (!Object.prototype.hasOwnProperty.call(CHANNEL_LIMITS, ch)) {
    return {
      ok: false,
      code: "INVALID_CHANNEL",
      error: `Channel tidak didukung: ${ch || "-"}.`,
    };
  }

  if (!cleanText) {
    return {
      ok: false,
      code: "TEXT_EMPTY",
      error: "Teks konten wajib diisi sebelum publish.",
    };
  }

  const maxChars = CHANNEL_LIMITS[ch];
  if (cleanText.length > maxChars) {
    const codeByChannel = {
      x: "X_TEXT_TOO_LONG",
      threads: "THREADS_TEXT_TOO_LONG",
      instagram: "INSTAGRAM_TEXT_TOO_LONG",
    };
    return {
      ok: false,
      code: codeByChannel[ch],
      error: `Teks untuk ${ch} melebihi batas ${maxChars} karakter (${cleanText.length} karakter).`,
    };
  }

  let resolvedImagePath = null;
  if (ch === "instagram") {
    if (!cleanImage) {
      return {
        ok: false,
        code: "INSTAGRAM_IMAGE_REQUIRED",
        error: "Instagram wajib menyertakan file gambar di dalam folder assets/.",
      };
    }
    resolvedImagePath = resolveAssetPath(cleanImage, { mustExist: true, imageOnly: true });
    if (!resolvedImagePath) {
      return {
        ok: false,
        code: "INSTAGRAM_IMAGE_INVALID",
        error: "File gambar Instagram tidak ditemukan atau di luar folder assets/.",
      };
    }
  } else if (cleanImage) {
    resolvedImagePath = resolveAssetPath(cleanImage, { mustExist: true, imageOnly: true });
    if (!resolvedImagePath) {
      return {
        ok: false,
        code: "IMAGE_INVALID",
        error: "File gambar tidak ditemukan atau di luar folder assets/.",
      };
    }
  }

  return {
    ok: true,
    channel: ch,
    text: cleanText,
    resolvedImagePath,
  };
}

function normalizeUsername(value) {
  return String(value || "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase();
}

function assertLiveUsernameMatches(expectedUsername, liveUsername, channel) {
  const expected = normalizeUsername(expectedUsername);
  const live = normalizeUsername(liveUsername);
  if (!live) {
    throw createPublisherError(
      "ACCOUNT_IDENTITY_UNREADABLE",
      `Identitas sesi ${channel} tidak terbaca dari browser; publish dibatalkan.`,
      409,
    );
  }
  if (live !== expected) {
    throw createPublisherError(
      "ACCOUNT_IDENTITY_MISMATCH",
      `Identitas sesi ${channel} (@${live}) tidak cocok dengan akun tersimpan (@${expected}); publish dibatalkan.`,
      409,
    );
  }
  return live;
}

function resolveChannelAccount(channel, accountId) {
  const cleanId = String(accountId || "").trim();
  if (!cleanId) {
    throw createPublisherError("ACCOUNT_ID_MISSING", "account_id target tidak valid.", 400);
  }

  let account = null;
  if (channel === "threads") account = DataService.getThreadsAccount(cleanId);
  else if (channel === "x") account = DataService.getXAccount(cleanId);
  else if (channel === "instagram") account = DataService.getInstagramAccount(cleanId);
  else throw createPublisherError("CHANNEL_UNSUPPORTED", `Channel ${channel} tidak didukung.`, 400);

  if (!account) {
    throw createPublisherError(
      "ACCOUNT_NOT_FOUND",
      `Akun ${channel} (${cleanId}) tidak ditemukan.`,
      400,
    );
  }
  if (!account.linked) {
    throw createPublisherError(
      "ACCOUNT_NOT_LINKED",
      `Akun ${channel} (${account.name || cleanId}) belum login.`,
      400,
    );
  }
  if (account.is_active === false) {
    throw createPublisherError(
      "ACCOUNT_INACTIVE",
      `Akun ${channel} (${account.name || cleanId}) sedang nonaktif.`,
      400,
    );
  }
  if (!account.profile) {
    throw createPublisherError(
      "ACCOUNT_PROFILE_MISSING",
      `Profile browser untuk akun ${channel} (${cleanId}) tidak tersedia.`,
      400,
    );
  }
  if (!normalizeUsername(account.username)) {
    throw createPublisherError(
      channel === "instagram" ? "INSTAGRAM_USERNAME_MISSING" : "ACCOUNT_USERNAME_MISSING",
      `Username akun ${channel} (${account.name || cleanId}) belum terverifikasi. Login ulang dulu.`,
      400,
    );
  }

  return account;
}

async function runSingleChannelPublish({
  channel,
  account,
  text,
  resolvedImagePath,
  beforeReserve = null,
  log,
}) {
  let session = null;
  let reserved = false;
  try {
    if (channel === "threads") {
      session = await threadsBrowser.openThreadsSession({
        profileDir: account.profile,
        headless: false,
        accountName: account.name || account.id,
        retryLogin: false,
      });
      let liveUsername;
      try {
        liveUsername = await threadsReplies.getThreadsReplyAccountUsername(session.page);
      } catch (err) {
        throw createPublisherError(
          "ACCOUNT_IDENTITY_UNREADABLE",
          `Identitas sesi threads tidak terbaca: ${err?.message || String(err)}`,
          409,
        );
      }
      const verifiedUsername = assertLiveUsernameMatches(account.username, liveUsername, "threads");
      if (typeof beforeReserve === "function") {
        beforeReserve();
        reserved = true;
      }
      const result = /** @type {any} */ (
        await threadsBrowser.publishThread(session.page, {
          text,
          imagePath: resolvedImagePath,
          session: { username: verifiedUsername },
          log,
        })
      );
      const status =
        result?.status === "published"
          ? "published"
          : result?.status === "failed"
            ? "failed"
            : "unverified";
      return {
        status,
        postUrl: result?.postUrl || null,
        error:
          status === "published"
            ? null
            : String(result?.reason || "Publish Threads tidak terverifikasi."),
      };
    }

    if (channel === "x") {
      session = await xBrowser.openXSession({
        profileDir: account.profile,
        accountName: account.name || account.id,
        headless: false,
        retryLogin: false,
        log,
      });
      let liveUsername;
      try {
        liveUsername = await xBrowser.getXUsername(session.page, log);
      } catch (err) {
        throw createPublisherError(
          "ACCOUNT_IDENTITY_UNREADABLE",
          `Identitas sesi x tidak terbaca: ${err?.message || String(err)}`,
          409,
        );
      }
      const verifiedUsername = assertLiveUsernameMatches(account.username, liveUsername, "x");
      if (typeof beforeReserve === "function") {
        beforeReserve();
        reserved = true;
      }
      const result = await xBrowser.publishXPost(session.page, {
        text,
        imagePath: resolvedImagePath,
        username: verifiedUsername,
        log,
      });
      if (result?.deliveryVerified && result?.postUrl) {
        return {
          status: "published",
          postUrl: result.postUrl,
          error: null,
        };
      }
      return {
        status: "unverified",
        postUrl: result?.postUrl || null,
        error: result?.delivered
          ? "Post X terkirim tetapi permalink belum terverifikasi; periksa riwayat X sebelum mencoba lagi."
          : "Status pengiriman X tidak terkonfirmasi; periksa riwayat X sebelum mencoba lagi.",
      };
    }

    if (channel === "instagram") {
      session = await instagramBrowser.openInstagramSession({
        profileDir: account.profile,
        headless: false,
        accountName: account.name || account.id,
      });
      let liveUsername;
      try {
        liveUsername = await instagramBrowser.getInstagramUsername(session.page, log);
      } catch (err) {
        throw createPublisherError(
          "ACCOUNT_IDENTITY_UNREADABLE",
          `Identitas sesi instagram tidak terbaca: ${err?.message || String(err)}`,
          409,
        );
      }
      const verifiedUsername = assertLiveUsernameMatches(account.username, liveUsername, "instagram");
      if (typeof beforeReserve === "function") {
        beforeReserve();
        reserved = true;
      }
      const result = await instagramBrowser.publishInstagramPost(session.page, {
        caption: text,
        imagePath: resolvedImagePath,
        username: verifiedUsername,
        log,
      });
      if (result?.status === "published" && result?.postUrl) {
        return {
          status: "published",
          postUrl: result.postUrl,
          error: null,
        };
      }
      return {
        status: "unverified",
        postUrl: result?.postUrl || null,
        error: String(
          result?.reason ||
            "Publish Instagram tidak terverifikasi; periksa profil sebelum mencoba lagi.",
        ),
      };
    }

    throw createPublisherError("CHANNEL_UNSUPPORTED", `Channel ${channel} tidak didukung.`, 400);
  } catch (error) {
    if (!reserved) throw error;
    const code = error && /** @type {Error & { code?: string }} */ (error).code;
    const isUncertainSubmit = code === "X_POST_SUBMIT_UNCERTAIN";
    return {
      status: isUncertainSubmit ? "unverified" : "failed",
      postUrl: null,
      error: String(error?.message || code || "Gagal mempublish target Bank Konten."),
    };
  } finally {
    if (session?.browser) {
      await session.browser.close().catch(() => {});
    }
  }
}

/**
 * Publishes a single Content Bank target with strict fail-closed validation and zero post-submit retries.
 * Caller is responsible for enforcing QueueService single-browser lock.
 * @param {number | string} targetId
 * @param {{ log?: any }} [options]
 */
async function publishContentBankTarget(targetId, { log = defaultLogger } = {}) {
  const numericId = Number(targetId);
  if (!Number.isSafeInteger(numericId) || numericId <= 0) {
    throw createPublisherError("CONTENT_BANK_TARGET_INVALID", "ID target tidak valid.", 400);
  }

  const target = DataService.getContentBankTarget(numericId);
  if (!target) {
    throw createPublisherError(
      "CONTENT_BANK_TARGET_NOT_FOUND",
      "Target konten tidak ditemukan.",
      404,
    );
  }

  const actualHash = computeContentBankHash(target.text, target.image_path);
  if (!target.expected_hash || actualHash !== target.expected_hash) {
    throw createPublisherError(
      "CONTENT_BANK_HASH_MISMATCH",
      "Konten berubah sejak target disiapkan (hash tidak cocok); publish dibatalkan.",
      409,
    );
  }

  const validation = validateTargetForChannel({
    channel: target.channel,
    text: target.text,
    imagePath: target.image_path,
  });
  if (!validation.ok) {
    throw createPublisherError(validation.code, validation.error, 400);
  }

  const account = resolveChannelAccount(validation.channel, target.account_id);

  if (target.status !== "draft" && target.status !== "scheduled") {
    throw createPublisherError(
      "CONTENT_BANK_TARGET_NOT_CLAIMABLE",
      "Target sudah berjalan, terkirim, atau tidak dalam status yang dapat dipublish.",
      409,
    );
  }

  const outcome = await runSingleChannelPublish({
    channel: validation.channel,
    account,
    text: validation.text,
    resolvedImagePath: validation.resolvedImagePath,
    beforeReserve: () => {
      const claimed = DataService.claimContentBankTarget(numericId);
      if (!claimed) {
        throw createPublisherError(
          "CONTENT_BANK_TARGET_NOT_CLAIMABLE",
          "Target sudah berjalan, terkirim, atau tidak dalam status yang dapat dipublish.",
          409,
        );
      }
    },
    log,
  });

  DataService.finishContentBankTarget(numericId, {
    status: outcome.status,
    postUrl: outcome.postUrl,
    error: outcome.error,
  });

  return {
    ok: outcome.status === "published",
    targetId: numericId,
    itemId: target.item_id,
    channel: validation.channel,
    accountId: account.id,
    status: outcome.status,
    postUrl: outcome.postUrl,
    error: outcome.error,
  };
}

module.exports = {
  CHANNEL_LIMITS,
  publishContentBankTarget,
  validateTargetForChannel,
};

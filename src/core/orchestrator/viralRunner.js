// @ts-check
const DataService = require("../../web/services/dataService");
const RateLimiter = require("../../services/rateLimiter");
const { evictPooledBot } = require("./botPool");

/**
 * Pick up to `limit` photos with the lowest recorded usage count.
 *
 * @param {string[]} [photos]
 * @param {Record<string, number>} [photoUsage]
 * @param {number} [limit]
 * @returns {string[]}
 */
function selectLeastUsedPhotos(photos = [], photoUsage = {}, limit = 2) {
  if (!Array.isArray(photos) || photos.length === 0) return [];
  return [...photos].sort((a, b) => (photoUsage[a] || 0) - (photoUsage[b] || 0)).slice(0, limit);
}

/**
 * Post a listing to Facebook Feed with reservation and telemetry support.
 *
 * @param {import("../orchestrator")} ctx
 * @param {any} bot
 * @param {import("../../types").Account} account
 * @param {import("../../types").Listing} listing
 * @param {Record<string, any>} [options]
 * @returns {Promise<{ success: boolean, url: string | null, uncertain?: boolean }>}
 */
async function postToFeed(ctx, bot, account, listing, options = {}) {
  const displayName = account.fbName || account.name;
  ctx.logger.info(`[${displayName}] Memulai posting baru ke Feed...`);
  let publishReserved = false;
  try {
    const feedContent = {
      text: listing.description || "",
      photos: listing.photos || [],
    };
    const feedOptions = options.beforePublish
      ? {
          ...options,
          expectedActor: account.fbName || "",
          beforePublish: async () => {
            publishReserved = await options.beforePublish();
            return publishReserved;
          },
        }
      : { ...options, expectedActor: account.fbName || "" };
    const feedResult = await bot.postToFeed(feedContent, feedOptions);

    if (options.beforePublish && feedResult.success && !feedResult.postUrl) {
      ctx.logger.warn(
        `[${displayName}] Feed dikirim tetapi permalink belum terverifikasi; tidak diulang.`,
      );
      return { success: false, url: null, uncertain: true };
    }
    if (feedResult.success) {
      DataService.recordAutomationEvent({
        actionType: "feed_post",
        runId: ctx.runId,
        mode: ctx.runMode,
        accountId: account.id,
        listingId: listing.id,
        result: "success",
        message: `Post Feed berhasil dibuat: ${listing.title}`,
        metadata: { postUrl: feedResult.postUrl || null },
      });
      if (feedResult.postUrl) {
        ctx.logger.success(
          `[${displayName}] Berhasil posting ke Feed. Link: ${feedResult.postUrl}`,
        );
      } else {
        ctx.logger.info(
          `[${displayName}] Post Feed baru berhasil. Menggunakan postingan di halaman saat ini.`,
        );
      }
      return { success: true, url: feedResult.postUrl || null };
    }
  } catch (feedError) {
    ctx.logger.error(`[${displayName}] Gagal posting ke Feed`, feedError);
    if (
      publishReserved ||
      ["FEED_PUBLISH_UNCERTAIN", "MASTER_FEED_PENDING"].includes(feedError.code)
    ) {
      return { success: false, url: null, uncertain: true };
    }
  }
  DataService.recordAutomationEvent({
    actionType: "feed_post",
    runId: ctx.runId,
    mode: ctx.runMode,
    accountId: account.id,
    listingId: listing.id,
    result: "failed",
    message: `Post Feed gagal: ${listing.title}`,
  });
  return { success: false, url: null };
}

/**
 * Share a source post into matching Facebook groups with atomic reservation and budget enforcement.
 *
 * @param {import("../orchestrator")} ctx
 * @param {any} bot
 * @param {import("../../types").Account} account
 * @param {import("../../types").Listing} listing
 * @param {string | null | undefined} shareUrl
 * @param {Array<Record<string, any>> | null} [summary]
 * @returns {Promise<boolean>} True if account hit a Facebook restriction.
 */
async function shareToGroups(ctx, bot, account, listing, shareUrl, summary = null) {
  const displayName = account.fbName || account.name;
  ctx.logger.info(
    `[${displayName}] Memulai proses share ke grup dengan kata kunci: ${listing.targetGroup}`,
  );
  try {
    const shareResults = await bot.sharePostToGroups(
      shareUrl,
      listing.targetGroup,
      listing.maxGroups || 20,
      listing.description || "",
      {
        actorName: account.fbName || "",
        wasAttempted: (postKey, groupId) => DataService.hasViralShareAttempt(postKey, groupId),
        reserve: (postKey, groupId, groupName) =>
          RateLimiter.canAct(account.id, "share") &&
          DataService.reserveViralShare(
            account.id,
            postKey,
            groupId,
            groupName,
            RateLimiter.getBudget("share"),
          ),
        record: (postKey, groupId, status) =>
          DataService.updateViralShareAttempt(account.id, postKey, groupId, String(status)),
      },
    );
    if (summary) summary.push(...(Array.isArray(shareResults) ? shareResults : []));
    for (const result of Array.isArray(shareResults) ? shareResults : []) {
      if (result.status === "blocked") {
        ctx.logger.warn(
          `[${displayName}] Grup ${result.group || ""}: ${result.error || result.status}`,
        );
        continue;
      }
      if (result.status === "unverified") {
        ctx.logger.warn(
          `[${displayName}] Grup ${result.group || ""}: ${result.error || result.status}`,
        );
        DataService.recordAutomationEvent({
          actionType: "group_share",
          runId: ctx.runId,
          mode: ctx.runMode,
          accountId: account.id,
          listingId: listing.id,
          result: "unverified",
          message: result.error || `Share grup belum terverifikasi (${result.group || ""})`.trim(),
          metadata: {
            group: result.group || null,
            groupId: result.groupId || null,
            postUrl: result.postUrl || null,
            status: result.status,
            pending: false,
          },
        });
        continue;
      }
      if (
        result.status !== "shared" &&
        result.status !== "submitted" &&
        result.status !== "pending" &&
        result.status !== "failed" &&
        result.status !== "accountRestricted"
      ) {
        continue;
      }
      const isPending = result.status === "pending";
      const eventResult =
        result.status === "shared" || isPending
          ? "success"
          : result.status === "submitted"
            ? "submitted"
            : "failed";
      DataService.recordAutomationEvent({
        actionType: "group_share",
        runId: ctx.runId,
        mode: ctx.runMode,
        accountId: account.id,
        listingId: listing.id,
        result: eventResult,
        message:
          result.status === "shared"
            ? `Share terverifikasi di grup ${result.group || ""}`.trim()
            : result.status === "submitted"
              ? `Terkirim ke Facebook untuk grup ${result.group || ""}; tampilan di grup belum diverifikasi`.trim()
              : isPending
                ? `Terkirim ke grup ${result.group || ""}, menunggu persetujuan admin`.trim()
                : result.error || `Share grup gagal (${result.status})`,
        metadata: {
          group: result.group || null,
          groupId: result.groupId || null,
          postUrl: result.postUrl || null,
          status: result.status,
          pending: isPending,
        },
      });
    }

    if (Array.isArray(shareResults) && shareResults.some((r) => r.status === "accountRestricted")) {
      const restriction = shareResults.find((r) => r.status === "accountRestricted").error;
      ctx.logger.warn(
        `[${displayName}] AKUN TERBATAS: "${restriction}". Menghentikan proses untuk akun ini.`,
      );
      return true;
    }

    const sharedCount = Array.isArray(shareResults)
      ? shareResults.filter((r) => r.status === "shared").length
      : 0;
    const pendingCount = Array.isArray(shareResults)
      ? shareResults.filter((r) => r.status === "pending").length
      : 0;
    const submittedCount = Array.isArray(shareResults)
      ? shareResults.filter((r) => r.status === "submitted").length
      : 0;
    const totalSubmitted = sharedCount + submittedCount + pendingCount;
    ctx.logger.info(
      `[${displayName}] Selesai viral share. Terkirim ke ${totalSubmitted} grup${
        pendingCount > 0 ? ` (${pendingCount} menunggu persetujuan admin)` : ""
      }.`,
    );
  } catch (shareError) {
    DataService.recordAutomationEvent({
      actionType: "group_share",
      runId: ctx.runId,
      mode: ctx.runMode,
      accountId: account.id,
      listingId: listing.id,
      result: "failed",
      message: shareError.message,
    });
    ctx.logger.error(`[${displayName}] Gagal viral share`, shareError);
    if (summary) summary.push({ status: "failed", error: shareError.message });
  }
  return false;
}

/**
 * Derive aggregate listing status from viral share attempt outcomes.
 *
 * @param {Array<{ status?: string }>} shareSummary
 * @returns {"unverified" | "skipped" | "success" | "pending" | "failed"}
 */
function computeViralListingStatus(shareSummary) {
  if (shareSummary.some((result) => result.status === "unverified")) return "unverified";
  if (
    shareSummary.some((result) => result.status === "already_attempted") &&
    shareSummary.every((result) =>
      ["shared", "submitted", "already_attempted"].includes(result.status || ""),
    )
  ) {
    return "skipped";
  }
  if (
    shareSummary.length > 0 &&
    shareSummary.every((result) => ["shared", "submitted"].includes(result.status || ""))
  ) {
    return "success";
  }
  if (
    shareSummary.length > 0 &&
    shareSummary.every((result) => ["shared", "submitted", "pending"].includes(result.status || ""))
  ) {
    return "pending";
  }
  return "failed";
}

/**
 * Listing-centric viral share workflow: ensure master feed post, then mass-share across accounts.
 *
 * @param {import("../orchestrator")} ctx
 * @param {import("../../types").Listing[]} activeListings
 * @param {import("../../types").Account[]} linkedAccounts
 * @returns {Promise<void>}
 */
async function runViralMode(ctx, activeListings, linkedAccounts) {
  // Reservasi berdasarkan ID melindungi tindakan saat semua listing diperiksa lagi secara deterministik.
  const pool = new Map();
  const restrictedAccounts = new Set();
  try {
    for (let i = 0; i < activeListings.length; i++) {
      if (ctx.stopped) break;
      const listing = activeListings[i];
      ctx.logger.info(
        `=== [VIRAL SHARE] [${i + 1}/${activeListings.length}] Listing: ${listing.title} ===`,
      );
      DataService.updateListingStatus(listing.id, "posting");

      let masterPostUrl = listing.existingPostUrl;
      let masterUncertain = false;

      // 1. Generate Master Post if it doesn't exist
      if (!masterPostUrl) {
        if (DataService.hasViralMasterPending(listing.id)) {
          ctx.logger.warn(
            `Master Feed listing ${listing.id} belum terverifikasi; tidak dibuat ulang.`,
          );
          DataService.updateListingStatus(listing.id, "unverified");
          continue;
        }
        const eligibleMasters = linkedAccounts.filter(
          (account) =>
            !restrictedAccounts.has(account.id) && RateLimiter.canAct(account.id, "post"),
        );
        if (eligibleMasters.length === 0) {
          DataService.updateListingStatus(listing.id, "failed");
          ctx.logger.warn(
            "Tidak ada akun master yang tersedia tanpa pembatasan atau dengan budget 'post' tersisa.",
          );
          continue;
        }
        const masterAccount = eligibleMasters[0];
        ctx.logger.info(
          `Master URL belum ada. Akun [${masterAccount.fbName || masterAccount.name}] dipilih sebagai Master Poster.`,
        );

        try {
          const bot = await ctx._getPooledBot(pool, masterAccount);
          const originalPhotos = listing.photos || [];
          const photoUsage = { ...(listing.photoUsage || {}) };
          const selectedPhotos = selectLeastUsedPhotos(originalPhotos, photoUsage, 2);

          const postResult = await ctx._postToFeed(
            bot,
            masterAccount,
            { ...listing, photos: selectedPhotos },
            {
              beforePublish: () =>
                RateLimiter.canAct(masterAccount.id, "post") &&
                DataService.reserveViralMaster(
                  listing.id,
                  masterAccount.id,
                  RateLimiter.getBudget("post"),
                ),
            },
          );
          masterUncertain = Boolean(postResult?.uncertain);
          if (postResult && postResult.success && postResult.url) {
            selectedPhotos.forEach((p) => {
              photoUsage[p] = (photoUsage[p] || 0) + 1;
            });
            if (!DataService.commitViralMaster(listing.id, postResult.url, photoUsage)) {
              masterUncertain = true;
              ctx.logger.warn(
                "URL master berubah atau listing tidak tersedia; reservasi tetap diamankan.",
              );
            } else {
              masterPostUrl = postResult.url;
              listing.existingPostUrl = masterPostUrl;
              listing.photoUsage = photoUsage;
              ctx.logger.success(`Master Post berhasil dibuat: ${masterPostUrl}`);
            }
          } else {
            ctx.logger.warn("Gagal membuat Master Post atau URL tidak didapat.");
          }
        } catch (e) {
          ctx.logger.error("Error pembuatan Master Post:", e);
          await evictPooledBot(ctx, pool, masterAccount.id);
        }
      } else {
        ctx.logger.info(`Menggunakan Master Post dari database: ${masterPostUrl}`);
      }

      if (!masterPostUrl) {
        ctx.logger.warn(`Skip mass-share untuk ${listing.title} karena Master Post tidak ada.`);
        if (masterUncertain || DataService.hasViralMasterPending(listing.id)) {
          DataService.updateListingStatus(listing.id, "unverified");
          if (masterUncertain) {
            ctx.stopped = true;
            break;
          }
          continue;
        }
        DataService.updateListingStatus(listing.id, "failed");
        DataService.recordAutomationEvent({
          actionType: "listing_error",
          runId: ctx.runId,
          mode: "viral",
          listingId: listing.id,
          result: "failed",
          message: `Tidak ada post sumber untuk share: ${listing.title}`,
        });
        continue;
      }

      // 2. Mass Share using all accounts
      const shareSummary = [];
      for (const account of linkedAccounts) {
        if (ctx.stopped) break;
        if (restrictedAccounts.has(account.id)) continue;
        if (!RateLimiter.canAct(account.id, "share")) {
          ctx.logger.warn(
            `Akun [${account.fbName || account.name}] kehabisan budget 'share'. Skip.`,
          );
          continue;
        }

        try {
          const bot = await ctx._getPooledBot(pool, account);
          const isRestricted = await ctx._shareToGroups(
            bot,
            account,
            listing,
            masterPostUrl,
            shareSummary,
          );
          if (shareSummary.some((result) => result.status === "unverified")) {
            ctx.logger.warn("Hasil share belum terverifikasi; batch dihentikan tanpa mengulang.");
            ctx.stopped = true;
            break;
          }
          if (isRestricted) {
            restrictedAccounts.add(account.id);
            ctx.logger.warn(
              `Akun [${account.fbName || account.name}] terkena limit. Stop share untuk akun ini.`,
            );
          }
        } catch (e) {
          ctx.logger.error(`Error mass-share di akun [${account.fbName || account.name}]:`, e);
          await evictPooledBot(ctx, pool, account.id);
        }
      }

      DataService.updateListingStatus(listing.id, computeViralListingStatus(shareSummary));
    }
  } finally {
    await ctx._closePool(pool);
  }
}

module.exports = {
  selectLeastUsedPhotos,
  postToFeed,
  shareToGroups,
  computeViralListingStatus,
  runViralMode,
};

// @ts-check
const path = require("node:path");
const FacebookBot = require("../bot");
const DataService = require("../../web/services/dataService");
const RateLimiter = require("../../services/rateLimiter");
const MarketplaceService = require("../../services/marketplace");
const { selectLeastUsedPhotos } = require("./viralRunner");
const { runSingleAccountChat } = require("./chatRunner");

const VEHICLE_ALIASES = ["Jenis Kendaraan", "Jenis kendaraan", "Kendaraan", "Vehicles"];
const RENT_ALIASES = ["Sewa", "Properti Sewa", "Property for Rent", "Disewakan", "Rental"];

/**
 * Resolve the Marketplace create route based on listing category/attributes.
 *
 * @param {import("../../types").Listing} listing
 * @returns {string}
 */
function resolveMarketplaceCreateUrl(listing) {
  const isVehicle = VEHICLE_ALIASES.some(
    (alias) =>
      listing.category?.toLowerCase() === alias.toLowerCase() || listing.attributes?.[alias],
  );
  if (isVehicle) return "https://www.facebook.com/marketplace/create/vehicle";

  const isRent = RENT_ALIASES.some(
    (alias) =>
      listing.category?.toLowerCase() === alias.toLowerCase() || listing.attributes?.[alias],
  );
  if (isRent) return "https://www.facebook.com/marketplace/create/rental";

  return "https://www.facebook.com/marketplace/create/item";
}

/**
 * Process a single account's workload with checkpoint resume and controlled retry policy.
 *
 * @param {import("../orchestrator")} ctx
 * @param {import("../../types").Account} account
 * @param {import("../../types").Listing[]} activeListings
 * @returns {Promise<void>}
 */
async function processAccount(ctx, account, activeListings) {
  const displayName = account.fbName || account.name;
  ctx.logger.info(`Memulai proses untuk akun: ${displayName}`);

  const bot = new FacebookBot({
    accountName: displayName,
    userDataDir: path.isAbsolute(account.profile)
      ? account.profile
      : path.join(process.cwd(), account.profile),
  });
  ctx.activeBots.add(bot);

  try {
    if (ctx.stopped) return;
    await bot.init();

    if (ctx.runMode === "chat") {
      await runSingleAccountChat(ctx, bot, account);
      return;
    }

    // Load checkpoint for resume capability
    let startIndex = 0;
    try {
      const cfg = DataService.getAppConfig();
      const cpKey = `checkpoint_${account.id}_${ctx.runMode}`;
      if (cfg[cpKey]) {
        startIndex = parseInt(cfg[cpKey], 10) || 0;
        if (startIndex > 0 && startIndex < activeListings.length) {
          ctx.logger.info(
            `[${displayName}] Resuming from checkpoint: listing ${startIndex + 1}/${activeListings.length}`,
          );
        } else {
          startIndex = 0;
        }
      }
    } catch (_e) {
      ctx.logger.warn(`Gagal baca checkpoint untuk ${account.id}: ${_e.message}`);
    }

    let count = startIndex;
    for (let i = startIndex; i < activeListings.length; i++) {
      if (ctx.stopped) break;
      const listing = activeListings[i];
      count++;
      const includesMarketplace = ctx.runMode === "marketplace" || ctx.runMode === "all";
      let retries = includesMarketplace || ctx.runMode === "comment" ? 1 : 3;
      while (retries > 0) {
        try {
          await ctx._processListing(bot, account, listing, count, activeListings.length);
          if (includesMarketplace && bot.marketplace?.publishResponseUnverified) {
            DataService.updateListingStatus(listing.id, "unverified");
            ctx.stopped = true;
            /** @type {Error & { code?: string }} */
            const error = new Error(
              "Respons Publish belum terverifikasi; periksa Facebook sebelum melanjutkan akun ini.",
            );
            error.code = "MARKETPLACE_PUBLISH_UNVERIFIED";
            throw error;
          }
          if (ctx.stopped) break;
          try {
            DataService.setAppConfig(`checkpoint_${account.id}_${ctx.runMode}`, String(i + 1));
          } catch (_e) {
            ctx.logger.warn(`Gagal simpan checkpoint: ${_e.message}`);
          }
          break;
        } catch (e) {
          const classification = ctx._classifyError(e);
          ctx.logger.warn(
            `[${displayName}] Error classified as ${classification}: ${String(e.message || "").substring(0, 80)}`,
          );

          if (
            e.code === "MARKETPLACE_PUBLISH_UNVERIFIED" ||
            e.code === "MARKETPLACE_PUBLISH_UNCERTAIN" ||
            e.code === "FEED_PUBLISH_UNCERTAIN" ||
            e.code === "MASTER_FEED_PENDING" ||
            e.code === "SHARE_SUBMIT_UNCERTAIN"
          ) {
            ctx.stopped = true;
            throw e;
          } else if (classification === "TRANSIENT" && retries > 1) {
            ctx.logger.warn(
              `Browser hancur/timeout. Menginisialisasi ulang... (sisa ${retries - 1} percobaan)`,
            );
            await bot.close();
            await bot.init();
            retries--;
          } else if (
            classification === "FATAL" ||
            (classification === "TRANSIENT" && includesMarketplace)
          ) {
            throw e;
          } else {
            ctx.logger.warn(`[${displayName}] Skipping listing (permanent error).`);
            break;
          }
        }
      }
    }

    // Jangan hapus checkpoint ketika proses dihentikan karena hasil ambigu.
    if (!ctx.stopped) {
      try {
        DataService.setAppConfig(`checkpoint_${account.id}_${ctx.runMode}`, "0");
      } catch (_e) {
        ctx.logger.warn(`Gagal clear checkpoint: ${_e.message}`);
      }
    }
  } catch (err) {
    if (
      err.code === "MARKETPLACE_PUBLISH_UNVERIFIED" ||
      err.code === "MARKETPLACE_PUBLISH_UNCERTAIN" ||
      err.code === "FEED_PUBLISH_UNCERTAIN" ||
      err.code === "MASTER_FEED_PENDING" ||
      err.code === "SHARE_SUBMIT_UNCERTAIN"
    ) {
      ctx.stopped = true;
      ctx.logger.error(
        `[${displayName}] Antrean akun dihentikan karena hasil belum terverifikasi:`,
        err,
      );
      throw err;
    }
    if (err.message !== "ACCOUNT_LIMIT_REACHED" && err.message !== "BROWSER_CLOSED") {
      ctx.logger.error(`[${displayName}] Kesalahan:`, err);
    }
  } finally {
    ctx.activeBots.delete(bot);
    await bot.close();
  }
}

/**
 * Phase 1: Feed posting & group sharing for a listing.
 *
 * @param {import("../orchestrator")} ctx
 * @param {any} bot
 * @param {import("../../types").Account} account
 * @param {import("../../types").Listing} listing
 * @returns {Promise<boolean>}
 */
async function phase1FeedAndShare(ctx, bot, account, listing) {
  const displayName = account.fbName || account.name;
  let shareUrl = listing.existingPostUrl;
  let accountRestricted = false;

  if (listing.autoFeed && (ctx.runMode === "all" || ctx.runMode === "viral")) {
    ctx.logger.method("TRY", "orchestrator.phase.feedAndShare", `listing=${listing.id}`);
    let postSuccess = false;

    if (shareUrl) {
      ctx.logger.method("SUCCESS", "orchestrator.feedUrl.existingDb", `url=${shareUrl}`);
      ctx.logger.info(
        `[${displayName}] Menggunakan URL postingan yang sudah ada dari database: ${shareUrl}`,
      );
      postSuccess = true;
    } else {
      if (!RateLimiter.canAct(account.id, "post")) {
        ctx.logger.warn(`[${displayName}] Budget harian 'post' habis. Skip feed post.`);
        return false;
      }
      if (DataService.hasViralMasterPending(listing.id)) {
        ctx.logger.warn(
          `[${displayName}] Master Feed listing ${listing.id} belum terverifikasi; tidak dibuat ulang.`,
        );
        /** @type {Error & { code?: string }} */
        const err = new Error("Percobaan master Feed sebelumnya belum terverifikasi.");
        err.code = "MASTER_FEED_PENDING";
        throw err;
      }
      ctx.logger.method("TRY", "orchestrator.feedUrl.newFeedPost", `listing=${listing.id}`);
      const postResult = await ctx._postToFeed(bot, account, listing, {
        beforePublish: () =>
          RateLimiter.canAct(account.id, "post") &&
          DataService.reserveViralMaster(listing.id, account.id, RateLimiter.getBudget("post")),
      });
      if (postResult?.uncertain) {
        /** @type {Error & { code?: string }} */
        const err = new Error(
          "Hasil publish Feed belum terverifikasi; proses dihentikan tanpa mengulang.",
        );
        err.code = "FEED_PUBLISH_UNCERTAIN";
        throw err;
      }
      shareUrl = postResult.url;
      postSuccess = postResult.success;

      if (shareUrl) {
        ctx.logger.method("SUCCESS", "orchestrator.feedUrl.newFeedPost", `url=${shareUrl}`);
        listing.existingPostUrl = shareUrl;
        if (!DataService.commitViralMaster(listing.id, shareUrl, listing.photoUsage || {})) {
          /** @type {Error & { code?: string }} */
          const err = new Error(
            "URL master Feed berubah atau gagal dikomit; reservasi tetap diamankan.",
          );
          err.code = "FEED_PUBLISH_UNCERTAIN";
          throw err;
        }
        ctx.logger.success(`[${displayName}] Berhasil menyimpan link post baru ke DB: ${shareUrl}`);
        ctx.logger.info(`[SYSTEM] [REFRESH_UI] Data link berhasil disimpan`);
      }
      if (!postSuccess) {
        ctx.logger.method("FAIL", "orchestrator.feedUrl.newFeedPost", "postSuccess=false");
      } else if (!shareUrl) {
        ctx.logger.method(
          "SKIP",
          "orchestrator.feedUrl.newFeedPost",
          "post sukses tapi URL tidak didapat",
        );
      }
    }

    const shouldShare = (shareUrl || (listing.autoFeed && postSuccess)) && listing.targetGroup;

    if (shouldShare) {
      if (!RateLimiter.canAct(account.id, "share")) {
        ctx.logger.warn(`[${displayName}] Budget harian 'share' habis. Skip viral share.`);
      } else {
        ctx.logger.method(
          "TRY",
          "orchestrator.phase.shareToGroups",
          shareUrl ? "method=persisted-url" : "method=current-page-post",
        );
        /** @type {Array<{ status?: string }>} */
        const shareSummary = [];
        accountRestricted = await ctx._shareToGroups(bot, account, listing, shareUrl, shareSummary);
        if (shareSummary.some((item) => item.status === "unverified")) {
          /** @type {Error & { code?: string }} */
          const err = new Error(
            "Hasil share grup belum terverifikasi; proses dihentikan tanpa mengulang.",
          );
          err.code = "SHARE_SUBMIT_UNCERTAIN";
          throw err;
        }
        if (!accountRestricted) {
          ctx.logger.method("SUCCESS", "orchestrator.phase.shareToGroups");
        }
      }
    } else if (!shareUrl && listing.autoFeed && !postSuccess) {
      ctx.logger.method(
        "FAIL",
        "orchestrator.phase.shareToGroups",
        "feed post gagal dan URL kosong",
      );
      ctx.logger.warn(
        `[${displayName}] Melewati viral share karena postUrl tidak ditemukan dan posting gagal.`,
      );
    } else {
      ctx.logger.method("SKIP", "orchestrator.phase.shareToGroups", "targetGroup kosong");
    }
    ctx.logger.method(
      accountRestricted ? "FAIL" : "SUCCESS",
      "orchestrator.phase.feedAndShare",
      accountRestricted ? "accountRestricted=true" : `listing=${listing.id}`,
    );
  }

  return accountRestricted;
}

/**
 * Phase 2: Marketplace listing publish.
 *
 * @param {import("../orchestrator")} ctx
 * @param {any} bot
 * @param {import("../../types").Account} account
 * @param {import("../../types").Listing} listing
 * @returns {Promise<boolean | null>}
 */
async function phase2Marketplace(ctx, bot, account, listing) {
  const displayName = account.fbName || account.name;
  if (
    listing.postMarketplace !== false &&
    (ctx.runMode === "all" || ctx.runMode === "marketplace")
  ) {
    if (!RateLimiter.canAct(account.id, "post")) {
      ctx.logger.warn(`[${displayName}] Budget harian 'post' habis. Skip marketplace.`);
      return false;
    }

    await bot.page.bringToFront();
    const baselineUrls =
      typeof bot.marketplace?.collectSellingListingUrls === "function"
        ? await bot.marketplace.collectSellingListingUrls()
        : await MarketplaceService.collectSellingListingUrls(bot.page);

    const createUrl = resolveMarketplaceCreateUrl(listing);
    ctx.logger.info(`[${displayName}] Menuju Marketplace: ${createUrl}`);
    ctx.logger.method("TRY", "orchestrator.phase.marketplace", `createUrl=${createUrl}`);
    await bot.page.goto(createUrl, {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });

    const result = await bot.postListing(
      {
        ...listing,
        targetGroups: listing.targetGroup,
        maxGroups: Math.min(listing.maxGroups || 20, 20),
      },
      {
        baselineUrls,
        beforePublish: () =>
          RateLimiter.canAct(account.id, "post") &&
          DataService.claimMarketplaceListing(
            listing.id,
            account.id,
            RateLimiter.getBudget("post"),
          ),
      },
    );

    if (result?.unverified || bot.marketplace?.publishResponseUnverified) {
      DataService.recordAutomationEvent({
        actionType: "marketplace_post",
        runId: ctx.runId,
        mode: ctx.runMode,
        accountId: account.id,
        listingId: listing.id,
        result: "failed",
        message: `Marketplace publish belum terverifikasi: ${listing.title}`,
        metadata: { unverified: true },
      });
      /** @type {Error & { code?: string }} */
      const error = new Error(
        "Respons Publish belum terverifikasi; periksa Facebook sebelum melanjutkan akun ini.",
      );
      error.code = "MARKETPLACE_PUBLISH_UNVERIFIED";
      throw error;
    }

    if (result?.success) {
      DataService.recordAutomationEvent({
        actionType: "marketplace_post",
        runId: ctx.runId,
        mode: ctx.runMode,
        accountId: account.id,
        listingId: listing.id,
        result: "success",
        message: `Berhasil posting Marketplace: ${listing.title}`,
        metadata: { listingUrl: result.listingUrl || null },
      });
      ctx.logger.method("SUCCESS", "orchestrator.phase.marketplace", `listing=${listing.id}`);
      ctx.logger.success(`[${displayName}] Berhasil posting Marketplace: ${listing.title}`);
      return true;
    }
    DataService.recordAutomationEvent({
      actionType: "marketplace_post",
      runId: ctx.runId,
      mode: ctx.runMode,
      accountId: account.id,
      listingId: listing.id,
      result: "failed",
      message: `Marketplace tidak mengonfirmasi posting: ${listing.title}`,
    });
    return false;
  } else {
    ctx.logger.method(
      "SKIP",
      "orchestrator.phase.marketplace",
      `runMode=${ctx.runMode};postMarketplace=${listing.postMarketplace}`,
    );
  }
  return null;
}

/**
 * Phase 3: Comment Attack on target Facebook post or comment URL.
 *
 * @param {import("../orchestrator")} ctx
 * @param {any} bot
 * @param {import("../../types").Account} account
 * @param {import("../../types").Listing} listing
 * @returns {Promise<boolean>} False if workflow halted early.
 */
async function phase3CommentAttack(ctx, bot, account, listing) {
  const displayName = account.fbName || account.name;
  if (ctx.runMode !== "all" && ctx.runMode !== "comment") return true;

  if (listing.autoFeed && ctx.commentTargetUrl) {
    ctx.logger.info(`[${displayName}] Memulai Comment Attack ke post: ${ctx.commentTargetUrl}`);
    const result = await bot.commentOnPost(ctx.commentTargetUrl, listing, {
      beforeSubmit: (targetKey) =>
        RateLimiter.canAct(account.id, "comment") &&
        DataService.reserveCommentAttempt(
          account.id,
          targetKey,
          listing.id,
          RateLimiter.getBudget("comment"),
        ),
    });
    if (result?.targetKey) {
      try {
        DataService.updateCommentAttempt(
          result.targetKey,
          listing.id,
          result.status || "unverified",
        );
      } catch (error) {
        ctx.stopped = true;
        DataService.updateListingStatus(listing.id, "unverified");
        ctx.logger.error(`Gagal mencatat hasil komentar; proses dihentikan: ${error.message}`);
        return false;
      }
    }
    if (!result?.success) {
      ctx.stopped = true;
      DataService.updateListingStatus(
        listing.id,
        result?.uncertain || result?.blocked ? "unverified" : "failed",
      );
      ctx.logger.warn(
        `[${displayName}] Comment Attack dihentikan tanpa submit ulang: ${result?.error || "hasil tidak tersedia"}`,
      );
      return false;
    }
  } else if (!listing.autoFeed) {
    ctx.logger.info(
      `[${displayName}] Comment Attack dilewati: viral share (autoFeed) tidak aktif untuk listing ini`,
    );
  } else {
    ctx.logger.warn(
      `[${displayName}] Comment Attack dilewati: commentTargetUrl kosong (tidak diberikan)`,
    );
  }

  return true;
}

/**
 * Execute all enabled phases for one listing under a given account.
 *
 * @param {import("../orchestrator")} ctx
 * @param {any} bot
 * @param {import("../../types").Account} account
 * @param {import("../../types").Listing} listing
 * @param {number} count
 * @param {number} total
 * @returns {Promise<void>}
 */
async function processListing(ctx, bot, account, listing, count, total) {
  const displayName = account.fbName || account.name;
  ctx.logger.info(
    `[${displayName}] [${count}/${total}] Memproses: ${listing.title} (autoFeed=${listing.autoFeed}, targetGroup=${listing.targetGroup || "TIDAK ADA"})`,
  );
  DataService.updateListingStatus(listing.id, "posting");

  const originalPhotos = listing.photos || [];
  const photoUsage = listing.photoUsage || {};
  const selectedPhotos =
    originalPhotos.length > 0 ? selectLeastUsedPhotos(originalPhotos, photoUsage, 2) : [];

  listing.photos = selectedPhotos;
  listing.selectedPhotos = selectedPhotos;

  try {
    const isRestricted = await ctx._phase1FeedAndShare(bot, account, listing);
    if (isRestricted) {
      DataService.updateListingStatus(listing.id, "failed");
      throw new Error("ACCOUNT_LIMIT_REACHED");
    }

    const marketplaceSuccess = await ctx._phase2Marketplace(bot, account, listing);
    const includesMarketplace =
      listing.postMarketplace !== false && (ctx.runMode === "all" || ctx.runMode === "marketplace");
    if (includesMarketplace && bot.marketplace?.publishResponseUnverified) {
      /** @type {Error & { code?: string }} */
      const error = new Error(
        "Respons Publish belum terverifikasi; periksa Facebook sebelum melanjutkan akun ini.",
      );
      error.code = "MARKETPLACE_PUBLISH_UNVERIFIED";
      throw error;
    }
    if (includesMarketplace && marketplaceSuccess === false) {
      DataService.updateListingStatus(listing.id, "failed");
      return;
    }
    if (marketplaceSuccess && listing.selectedPhotos && listing.selectedPhotos.length > 0) {
      listing.selectedPhotos.forEach((p) => {
        photoUsage[p] = (photoUsage[p] || 0) + 1;
      });
      listing.photoUsage = photoUsage;
      const updatedListingData = { ...listing, photos: originalPhotos };
      DataService.updateListingById(listing.id, updatedListingData);
      ctx.logger.info(
        `[${displayName}] Updated photo usage count for ${listing.selectedPhotos.length} photos.`,
      );
    }

    const commentContinue = await phase3CommentAttack(ctx, bot, account, listing);
    if (!commentContinue) return;

    DataService.updateListingStatus(listing.id, "success");
  } catch (error) {
    if (ctx.runMode === "comment") ctx.stopped = true;
    ctx._handleListingError(account, listing, error);
  }

  if (
    process.env.NODE_ENV !== "test" &&
    ctx.runMode !== "marketplace" &&
    ctx.runMode !== "all" &&
    ctx.runMode !== "comment"
  ) {
    const delayMs = 2000 + Math.random() * 3000;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}

module.exports = {
  resolveMarketplaceCreateUrl,
  processAccount,
  processListing,
  phase1FeedAndShare,
  phase2Marketplace,
  phase3CommentAttack,
};

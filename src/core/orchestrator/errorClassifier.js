// @ts-check
const DataService = require("../../web/services/dataService");

const FATAL_PATTERNS = [
  "account_limit_reached",
  "account restricted",
  "akun terbatas",
  "temporarily blocked",
  "spam",
];

const TRANSIENT_PATTERNS = [
  "browser_closed",
  "target page, context or browser has been closed",
  "net::",
  "timeout",
  "navigation failed",
  "execution context was destroyed",
  "frame was detached",
  "protocol error",
];

/**
 * Classify errors into recovery categories:
 * - TRANSIENT: retry after browser relaunch (browser crash, timeout, network)
 * - PERMANENT: skip this listing, continue (validation, element not found)
 * - FATAL: stop processing this account (rate limit, account restricted)
 *
 * @param {Error & { code?: string }} error
 * @returns {"FATAL" | "TRANSIENT" | "PERMANENT"}
 */
function classifyError(error) {
  const msg = (error?.message || "").toLowerCase();
  if (FATAL_PATTERNS.some((pattern) => msg.includes(pattern))) return "FATAL";
  if (TRANSIENT_PATTERNS.some((pattern) => msg.includes(pattern))) return "TRANSIENT";
  return "PERMANENT";
}

/**
 * Record listing error telemetry, update listing status, and propagate fatal/transient failures.
 *
 * @param {import("../orchestrator")} ctx
 * @param {import("../../types").Account} account
 * @param {import("../../types").Listing} listing
 * @param {Error & { code?: string }} error
 */
function handleListingError(ctx, account, listing, error) {
  const displayName = account.fbName || account.name;
  const classification = ctx._classifyError(error);
  DataService.recordAutomationEvent({
    actionType: "listing_error",
    runId: ctx.runId,
    mode: ctx.runMode,
    accountId: account.id,
    listingId: listing.id,
    result: "failed",
    message: `${listing.title}: ${error.message || "Kesalahan automasi"}`,
    metadata: { classification },
  });

  if (classification === "FATAL" || error.message === "ACCOUNT_LIMIT_REACHED") {
    ctx.logger.warn(`[${displayName}] STOP: AKUN INI MENCAPAI BATAS FACEBOOK.`);
    DataService.updateListingStatus(listing.id, "failed");
    throw new Error("ACCOUNT_LIMIT_REACHED");
  }

  const isUncertainPublish = [
    "MARKETPLACE_PUBLISH_UNVERIFIED",
    "MARKETPLACE_PUBLISH_UNCERTAIN",
    "FEED_PUBLISH_UNCERTAIN",
    "MASTER_FEED_PENDING",
    "SHARE_SUBMIT_UNCERTAIN",
  ].includes(error.code);
  if (isUncertainPublish) {
    ctx.stopped = true;
    ctx.logger.warn(`[${displayName}] Hasil publish/share belum terverifikasi: ${listing.title}`);
    DataService.updateListingStatus(listing.id, "unverified");
    throw error;
  }

  const isBrowserClosed = String(error.message || "").includes(
    "Target page, context or browser has been closed",
  );
  const cleanMsg = isBrowserClosed
    ? "Browser tertutup"
    : String(error.message || "").split("\n")[0];
  ctx.logger.error(`[${displayName}] Gagal: ${listing.title} (${cleanMsg}) [${classification}]`);
  DataService.updateListingStatus(listing.id, "failed");

  if (isBrowserClosed || classification === "TRANSIENT") {
    throw new Error("BROWSER_CLOSED");
  }
}

module.exports = {
  FATAL_PATTERNS,
  TRANSIENT_PATTERNS,
  classifyError,
  handleListingError,
};

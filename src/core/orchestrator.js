// @ts-check
const { randomUUID } = require("node:crypto");
const DataService = require("../web/services/dataService");
const Logger = require("../utils/logger");
const { classifyError, handleListingError } = require("./orchestrator/errorClassifier");
const { getPooledBot, closePool } = require("./orchestrator/botPool");
const { syncChatThreadList, runChatMode } = require("./orchestrator/chatRunner");
const { postToFeed, shareToGroups, runViralMode } = require("./orchestrator/viralRunner");
const {
  processAccount,
  processListing,
  phase1FeedAndShare,
  phase2Marketplace,
} = require("./orchestrator/listingRunner");

/**
 * Orchestrates Facebook automation workflows across multiple accounts and listings.
 * Delegates mode-specific execution to modular runners under `./orchestrator/`.
 *
 * @class BotOrchestrator
 */
class BotOrchestrator {
  /**
   * @param {import("../types").RunMode} [runMode="all"] "all", "viral", "marketplace", "comment", "chat"
   * @param {string | null} [accountId=null] Target specific account, or null for all
   * @param {string | null} [commentTargetUrl=null] Target specific post URL for comment mode
   */
  constructor(runMode = "all", accountId = null, commentTargetUrl = null) {
    this.runMode = runMode;
    this.accountId = accountId;
    this.commentTargetUrl = commentTargetUrl;
    this.logger = new Logger("ORCHESTRATOR");
    /** @type {string | null} */
    this.runId = null;
    /** @type {number | null} */
    this.runStartedAt = null;
    this.stopped = false;
    /** @type {Set<any>} */
    this.activeBots = new Set();
    this.chatCycles = Number(process.env.CHAT_CYCLES || 0); // 0 = tanpa batas
    this.chatIntervalMs = Number(process.env.CHAT_INTERVAL_MS || 5000);
  }

  /**
   * Request loop stop and close all active browser instances.
   * @returns {Promise<void>}
   */
  async requestStop() {
    this.stopped = true;
    for (const bot of Array.from(this.activeBots)) {
      try {
        await bot.close();
      } catch (_e) {}
    }
  }

  /**
   * Sleep for `ms`, returning early if `this.stopped` flips true.
   * @param {number} ms
   * @returns {Promise<void>}
   */
  async _sleepInterruptible(ms) {
    const step = 100;
    let waited = 0;
    while (waited < ms && !this.stopped) {
      const chunk = Math.min(step, ms - waited);
      await new Promise((r) => setTimeout(r, chunk));
      waited += chunk;
    }
  }

  /**
   * Run the main orchestrator loop based on current runMode.
   * @returns {Promise<void>}
   */
  async run() {
    this.runId = randomUUID();
    this.runStartedAt = Date.now();
    let runStatus = "completed";
    let runError = null;
    DataService.startAutomationRun({ runId: this.runId, mode: this.runMode });
    try {
      this.logger.info("Mencari listing aktif dan akun...");

      const activeListings = await this._getActiveListings();
      const linkedAccounts = await this._getLinkedAccounts();
      DataService.updateAutomationRunScope(this.runId, {
        accountsCount: linkedAccounts.length,
        listingsCount: activeListings.length,
      });

      this.logger.info(
        `Orchestrator: filter accountId = ${this.accountId || "tidak ada"}. Akun terhubung ditemukan = ${linkedAccounts.map((a) => `${a.fbName || a.name} (${a.id})`).join(", ")}`,
      );

      if (this.runMode !== "chat" && activeListings.length === 0) {
        runStatus = "skipped";
        this.logger.warn("Tidak ada listing aktif untuk diposting.");
        return;
      }

      if (linkedAccounts.length === 0) {
        runStatus = "skipped";
        this.logger.error(
          "Tidak ada akun Facebook yang tertaut (linked). Mohon login dulu di Dashboard.",
        );
        return;
      }

      this.logger.info(
        `Ditemukan ${activeListings.length} listing aktif dan ${linkedAccounts.length} akun terhubung.`,
      );

      if (this.runMode === "chat") {
        this.logger.info("Memulai loop Balas Chat (stop: Ctrl+C / requestStop)...");
        await this._runChatMode(linkedAccounts);
        if (this.stopped) {
          runStatus = "stopped";
          this.logger.warn("Loop chat dihentikan user.");
        }
        return;
      }

      if (this.runMode === "viral") {
        this.logger.info("Memulai mode VIRAL SHARE (Berbasis Listing)...");
        await this._runViralMode(activeListings, linkedAccounts);
      } else {
        for (const account of linkedAccounts) {
          if (this.stopped) break;
          await this._processAccount(account, activeListings);
        }
      }

      if (this.stopped) {
        runStatus = "stopped";
        this.logger.warn(`Otomasi ${this.runMode} dihentikan sebelum selesai.`);
      } else {
        this.logger.success("Semua antrean otomasi selesai.");
      }
    } catch (err) {
      runStatus = "failed";
      runError = err.message || String(err);
      this.logger.error("Kesalahan fatal:", err);
    } finally {
      try {
        await DataService.resetHangingListings();
      } catch (_e) {
        this.logger.warn(`Gagal reset hanging listings: ${_e.message}`);
      }
      DataService.finishAutomationRun({
        runId: this.runId,
        status: runStatus,
        durationMs: Date.now() - (this.runStartedAt || Date.now()),
        errorMessage: runError,
      });
    }
  }

  /**
   * Fetch active listings eligible for `this.runMode` in deterministic order.
   * @returns {Promise<import("../types").Listing[]>}
   */
  async _getActiveListings() {
    const listings = await DataService.getListings();
    let filtered = [];
    if (this.runMode === "comment" || this.runMode === "viral") {
      filtered = listings.filter((l) => l.isActive && l.autoFeed);
    } else if (this.runMode === "marketplace") {
      filtered = listings.filter((l) => l.isActive && l.postMarketplace !== false);
    } else {
      filtered = listings.filter((l) => l.isActive);
    }

    return filtered;
  }

  /**
   * Fetch active, linked accounts filtered by optional `accountId` and chat scope.
   * @returns {Promise<import("../types").Account[]>}
   */
  async _getLinkedAccounts() {
    const accounts = await DataService.getAccounts();
    const activeLinked = accounts.filter((a) => a.linked && a.isActive);
    if (this.runMode === "chat") {
      let cfg;
      try {
        cfg = DataService.getAppConfig();
      } catch (err) {
        this.logger.error(
          `Gagal membaca konfigurasi chat_enabled_accounts; fail-closed tanpa akun chat: ${err.message}`,
        );
        return [];
      }
      const raw = cfg?.chat_enabled_accounts;
      if (raw) {
        let parsed;
        try {
          parsed = JSON.parse(raw);
        } catch (err) {
          this.logger.error(
            `Konfigurasi chat_enabled_accounts tidak valid; fail-closed tanpa akun chat: ${err.message}`,
          );
          return [];
        }
        if (!Array.isArray(parsed)) {
          this.logger.error(
            "Konfigurasi chat_enabled_accounts bukan array JSON; fail-closed tanpa akun chat.",
          );
          return [];
        }
        const enabled = new Set(parsed.map((id) => String(id)));
        const scoped = activeLinked.filter((a) => enabled.has(String(a.id)));
        if (this.accountId) return scoped.filter((a) => String(a.id) === String(this.accountId));
        return scoped;
      }
    }
    if (this.accountId) {
      const selected = activeLinked.filter((a) => String(a.id) === String(this.accountId));
      if (selected.length === 0) {
        this.logger.warn(
          `Akun dengan ID ${this.accountId} tidak aktif, tidak terhubung, atau tidak ditemukan.`,
        );
      }
      return selected;
    }
    return activeLinked;
  }

  /** @param {import("../types").Account} account @param {import("../types").Listing[]} activeListings */
  async _processAccount(account, activeListings) {
    return processAccount(this, account, activeListings);
  }

  /** @param {any} bot @param {import("../types").Account} account @param {import("../types").Listing} listing @param {number} count @param {number} total */
  async _processListing(bot, account, listing, count, total) {
    return processListing(this, bot, account, listing, count, total);
  }

  /** @param {any} bot @param {import("../types").Account} account @param {import("../types").Listing} listing */
  async _phase1FeedAndShare(bot, account, listing) {
    return phase1FeedAndShare(this, bot, account, listing);
  }

  /** @param {any} bot @param {import("../types").Account} account @param {import("../types").Listing} listing @param {Record<string, any>} [options] */
  async _postToFeed(bot, account, listing, options = {}) {
    return postToFeed(this, bot, account, listing, options);
  }

  /** @param {any} bot @param {import("../types").Account} account @param {import("../types").Listing} listing @param {string | null | undefined} shareUrl @param {Array<Record<string, any>> | null} [summary] */
  async _shareToGroups(bot, account, listing, shareUrl, summary = null) {
    return shareToGroups(this, bot, account, listing, shareUrl, summary);
  }

  /** @param {any} bot @param {import("../types").Account} account @param {import("../types").Listing} listing */
  async _phase2Marketplace(bot, account, listing) {
    return phase2Marketplace(this, bot, account, listing);
  }

  /** @param {import("../types").Account} account @param {import("../types").Listing} listing @param {Error & { code?: string }} error */
  _handleListingError(account, listing, error) {
    return handleListingError(this, account, listing, error);
  }

  /** @param {Error & { code?: string }} error */
  _classifyError(error) {
    return classifyError(error);
  }

  /** @param {Map<string, any>} pool @param {import("../types").Account} account */
  async _getPooledBot(pool, account) {
    return getPooledBot(this, pool, account);
  }

  /** @param {Map<string, any>} pool */
  async _closePool(pool) {
    return closePool(this, pool);
  }

  /** @param {any} bot @param {import("../types").Account} account */
  async _syncChatThreadList(bot, account) {
    return syncChatThreadList(this, bot, account);
  }

  /** @param {import("../types").Account[]} linkedAccounts */
  async _runChatMode(linkedAccounts) {
    return runChatMode(this, linkedAccounts);
  }

  /** @param {import("../types").Listing[]} activeListings @param {import("../types").Account[]} linkedAccounts */
  async _runViralMode(activeListings, linkedAccounts) {
    return runViralMode(this, activeListings, linkedAccounts);
  }
}

module.exports = BotOrchestrator;

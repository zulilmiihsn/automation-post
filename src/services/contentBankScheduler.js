const Logger = require("../utils/logger");
const DataService = require("../web/services/dataService");
const QueueService = require("../web/services/queueService");
const { publishContentBankTarget } = require("./contentBankPublisher");

const logger = new Logger("CONTENT-BANK-SCHEDULE");
const TICK_INTERVAL_MS = 15_000;

class ContentBankScheduler {
  constructor() {
    this.timer = null;
    this.ticking = false;
  }

  start() {
    if (this.timer) return;
    DataService.interruptContentBankTargets();
    DataService.markMissedContentBankTargets({ onStartup: true });
    this.tick();
    this.timer = setInterval(() => this.tick(), TICK_INTERVAL_MS);
    if (this.timer && typeof this.timer.unref === "function") {
      this.timer.unref();
    }
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      DataService.markMissedContentBankTargets();
      const dueTargets = DataService.getDueContentBankTargets();
      for (const target of dueTargets) {
        const needsBrowserLock = String(target.channel || "").toLowerCase() !== "youtube";
        if (needsBrowserLock && QueueService.isAnyRunning()) {
          if (DataService.claimContentBankTarget(target.id)) {
            DataService.finishContentBankTarget(target.id, {
              status: "missed",
              error: "Otomasi lain sedang berjalan pada waktu jadwal; tidak dikirim.",
            });
          }
          continue;
        }

        if (needsBrowserLock) QueueService.setExternalBusy(true);
        try {
          await publishContentBankTarget(target.id, { log: logger });
        } catch (error) {
          logger.error(`Jadwal target ${target.id} gagal: ${error.message}`);
          if (error?.code !== "CONTENT_BANK_TARGET_NOT_CLAIMABLE") {
            try {
              if (DataService.claimContentBankTarget(target.id)) {
                DataService.finishContentBankTarget(target.id, {
                  status: "failed",
                  error: String(error?.message || "Gagal mempublish jadwal Bank Konten."),
                });
              }
            } catch (_markError) {
              // Ignore secondary failure when target is already in a terminal state.
            }
          }
        } finally {
          if (needsBrowserLock) QueueService.setExternalBusy(false);
        }
      }
    } catch (error) {
      logger.error(`Gagal memproses jadwal Bank Konten: ${error.message}`);
    } finally {
      this.ticking = false;
    }
  }
}

const scheduler = new ContentBankScheduler();
module.exports = scheduler;

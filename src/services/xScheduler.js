const Logger = require("../utils/logger");
const DataService = require("../web/services/dataService");
const QueueService = require("../web/services/queueService");

const logger = new Logger("X-SCHEDULE");

class XScheduler {
  constructor() {
    this.timer = null;
    this.ticking = false;
  }

  start() {
    if (this.timer) return;
    DataService.interruptXSchedules();
    DataService.markMissedXSchedules({ onStartup: true });
    this.tick();
    this.timer = setInterval(() => this.tick(), 10_000);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      DataService.reconcileXSchedules();
      DataService.markMissedXSchedules();
      for (const schedule of DataService.getDueXSchedules()) {
        if (!DataService.claimXSchedule(schedule.id)) continue;
        if (QueueService.isAnyRunning()) {
          DataService.finishXSchedule(
            schedule.id,
            "missed",
            "Otomasi lain sedang berjalan pada waktu jadwal; tidak dikirim.",
          );
          continue;
        }
        try {
          const account = DataService.getXAccount(schedule.account_id);
          if (!account || !account.linked || !account.is_active)
            throw new Error("Akun X tidak aktif atau belum login.");
          const queue = /** @type {any} */ (QueueService.getQueue("x"));
          const started = queue.startX({
            limit: 1,
            listingIds: [schedule.listing_id],
            accountId: account.id,
            profileDir: account.profile,
            accountName: account.name,
            scheduleId: schedule.id,
          });
          if (!started) {
            DataService.finishXSchedule(
              schedule.id,
              "missed",
              "Otomasi lain sedang berjalan; tidak dikirim.",
            );
            continue;
          }
          queue.once("done", (outcome) => {
            try {
              const row = DataService.getXSchedule(schedule.id);
              const status = row?.attempt_status;
              if (status === "published") DataService.finishXSchedule(schedule.id, "published");
              else if (status === "unverified" || status === "posting")
                DataService.finishXSchedule(
                  schedule.id,
                  "unverified",
                  "Periksa riwayat X sebelum mencoba lagi.",
                );
              else if (status === "failed")
                DataService.finishXSchedule(
                  schedule.id,
                  "failed",
                  "Posting gagal sebelum terverifikasi; lihat riwayat.",
                );
              else
                DataService.finishXSchedule(
                  schedule.id,
                  outcome?.success ? "skipped" : "failed",
                  outcome?.success
                    ? "Listing dilewati karena sudah diposting atau menunggu verifikasi."
                    : "Proses jadwal gagal sebelum posting.",
                );
            } catch (error) {
              logger.error(`Gagal menyimpan hasil jadwal ${schedule.id}: ${error.message}`);
            }
          });
        } catch (error) {
          DataService.finishXSchedule(schedule.id, "failed", error.message);
          logger.error(`Jadwal ${schedule.id}: ${error.message}`);
        }
      }
    } catch (error) {
      logger.error(`Gagal memproses jadwal X: ${error.message}`);
    } finally {
      this.ticking = false;
    }
  }
}

module.exports = new XScheduler();

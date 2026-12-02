const Logger = require("../utils/logger");
const DataService = require("../web/services/dataService");
const QueueService = require("../web/services/queueService");

const logger = new Logger("INSTAGRAM-SCHEDULE");

class InstagramScheduler {
  constructor() {
    this.timer = null;
    this.ticking = false;
  }

  start() {
    if (this.timer) return;
    DataService.interruptInstagramSchedules();
    DataService.markMissedInstagramSchedules({ onStartup: true });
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
      DataService.reconcileInstagramSchedules();
      DataService.markMissedInstagramSchedules();
      for (const schedule of DataService.getDueInstagramSchedules()) {
        if (!DataService.claimInstagramSchedule(schedule.id)) continue;
        if (QueueService.isAnyRunning()) {
          DataService.finishInstagramSchedule(
            schedule.id,
            "missed",
            "Otomasi lain sedang berjalan pada waktu jadwal; tidak dikirim.",
          );
          continue;
        }
        try {
          const account = DataService.getInstagramAccount(schedule.account_id);
          if (!account || !account.linked || !account.is_active)
            throw new Error("Akun Instagram tidak aktif atau belum login.");
          const queue = QueueService.getQueue("instagram");
          const started = queue.startInstagram({
            limit: 1,
            listingIds: [schedule.listing_id],
            accountId: account.id,
            profileDir: account.profile,
            accountName: account.name,
            scheduleId: schedule.id,
          });
          if (!started) {
            DataService.finishInstagramSchedule(
              schedule.id,
              "missed",
              "Otomasi lain sedang berjalan; tidak dikirim.",
            );
            continue;
          }
          queue.once("done", (outcome) => {
            try {
              const row = DataService.getInstagramSchedule(schedule.id);
              const status = row?.attempt_status;
              if (status === "published")
                DataService.finishInstagramSchedule(schedule.id, "published");
              else if (status === "unverified" || status === "posting")
                DataService.finishInstagramSchedule(
                  schedule.id,
                  "unverified",
                  "Periksa riwayat Instagram sebelum mencoba lagi.",
                );
              else if (status === "failed")
                DataService.finishInstagramSchedule(
                  schedule.id,
                  "failed",
                  "Posting gagal sebelum terverifikasi; lihat riwayat.",
                );
              else
                DataService.finishInstagramSchedule(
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
          DataService.finishInstagramSchedule(schedule.id, "failed", error.message);
          logger.error(`Jadwal ${schedule.id}: ${error.message}`);
        }
      }
    } catch (error) {
      logger.error(`Gagal memproses jadwal Instagram: ${error.message}`);
    } finally {
      this.ticking = false;
    }
  }
}

module.exports = new InstagramScheduler();

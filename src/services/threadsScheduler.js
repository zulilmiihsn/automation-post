const fs = require("node:fs");
const path = require("node:path");
const Logger = require("../utils/logger");
const DataService = require("../web/services/dataService");
const QueueService = require("../web/services/queueService");
const logger = new Logger("THREADS-SCHEDULE");

class ThreadsScheduler {
  constructor() {
    this.timer = null;
    this.ticking = false;
  }
  start() {
    if (this.timer) return;
    DataService.interruptThreadsSchedules();
    DataService.markMissedThreadsSchedules({ onStartup: true });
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
      DataService.reconcileThreadsSchedules();
      DataService.markMissedThreadsSchedules();
      for (const schedule of DataService.getDueThreadsSchedules()) {
        if (!DataService.claimThreadsSchedule(schedule.id)) continue;
        if (QueueService.isAnyRunning()) {
          DataService.finishThreadsSchedule(
            schedule.id,
            "missed",
            "Otomasi lain sedang berjalan pada waktu jadwal; tidak dikirim.",
          );
          continue;
        }
        try {
          const legacy =
            schedule.account_id === "threads" && !DataService.getThreadsAccount("threads");
          const account = legacy
            ? {
                name: "Threads",
                profile: path.resolve(__dirname, "../../profiles/threads"),
                linked: fs.existsSync(path.resolve(__dirname, "../../profiles/threads")),
                is_active: true,
              }
            : DataService.getThreadsAccount(schedule.account_id);
          if (!account || !account.linked || !account.is_active)
            throw new Error("Akun Threads tidak aktif atau belum login.");
          const queue = QueueService.getQueue("threads");
          const started = queue.startThreads({
            limit: 1,
            listingIds: [schedule.listing_id],
            accountId: legacy ? null : schedule.account_id,
            profileDir: account.profile,
            accountName: account.name,
            topic: schedule.topic,
            legacy,
            scheduleId: schedule.id,
          });
          if (!started) {
            DataService.finishThreadsSchedule(
              schedule.id,
              "missed",
              "Otomasi lain sedang berjalan; tidak dikirim.",
            );
            continue;
          }
          queue.once("done", (outcome) => {
            try {
              const row = DataService.getThreadsSchedule(schedule.id);
              const status = row?.attempt_status;
              if (status === "published")
                DataService.finishThreadsSchedule(schedule.id, "published");
              else if (status === "unverified" || status === "posting")
                DataService.finishThreadsSchedule(
                  schedule.id,
                  "unverified",
                  "Periksa riwayat Threads sebelum mencoba lagi.",
                );
              else if (status === "failed")
                DataService.finishThreadsSchedule(
                  schedule.id,
                  "failed",
                  "Posting gagal sebelum terverifikasi; lihat riwayat.",
                );
              else
                DataService.finishThreadsSchedule(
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
          DataService.finishThreadsSchedule(schedule.id, "failed", error.message);
          logger.error(`Jadwal ${schedule.id}: ${error.message}`);
        }
      }
    } catch (error) {
      logger.error(`Gagal memproses jadwal: ${error.message}`);
    } finally {
      this.ticking = false;
    }
  }
}
module.exports = new ThreadsScheduler();

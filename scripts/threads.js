#!/usr/bin/env node
require("dotenv").config();

const path = require("node:path");
const DataService = require("../src/web/services/dataService");
const Logger = require("../src/utils/logger");
const {
  MAX_POSTS_PER_RUN,
  LISTING_PROMO_REPLY,
  buildThreadsText,
  getThreadsContentFingerprint,
  normalizeListingIds,
  resolveThreadsImage,
  selectListingsForThreads,
} = require("../src/services/threadsContent");
const {
  loginThreads,
  openThreadsSession,
  publishThread,
} = require("../src/services/threadsBrowser");

const { getThreadsReplyAccountUsername } = require("../src/services/threadsReplies");
const { replyToThreadsListing } = require("../src/services/threadsListingReply");

const logger = new Logger("THREADS");
const ROOT = path.join(__dirname, "..");

function usage() {
  console.log(`Usage:
  node scripts/threads.js --login --account-id=threads_1
  node scripts/threads.js --dry-run [--limit=1] [--listing-ids=1,2]
  node scripts/threads.js --account-id=threads_1 [--limit=1] [--listing-ids=1,2]

Options:
  --login              Buka browser untuk login Threads manual
  --account-id=ID      Pakai akun Threads tersimpan (profile + status di halaman Akun)
  --dry-run            Cetak teks dan gambar, tanpa browser/posting
  --limit=N            Maksimal listing per run, default 1, maks ${MAX_POSTS_PER_RUN}
  --listing-ids=1,2    Pilih listing tertentu
  --profile=PATH       Konfirmasi lokasi profil tersimpan, atau impor eksplisit profil lama
  --account=NAME       Nama yang dinormalisasi menjadi ID akun Threads
  --headless           Jalankan tanpa jendela browser (posting saja)
  --no-image           Posting text-only
  --topic=TOPIK        Pilih topik Threads (atau tag topik baru)
  --force              Abaikan batas published; tidak mengabaikan posting/unverified

Login manual lewat halaman Akun (disarankan):
  Buka aplikasi, lalu tab Akun -> Akun Threads -> Login Threads.
`);
}

function parseListingIds(value) {
  return normalizeListingIds(String(value || "").split(","));
}

function resolveProfile(value) {
  const raw = value || process.env.THREADS_PROFILE_DIR || "profiles/threads";
  return path.isAbsolute(raw) ? raw : path.join(ROOT, raw);
}

function resolveAccountId(accountName) {
  const raw = String(accountName || process.env.THREADS_ACCOUNT_ID || "").trim();
  if (!raw) return "";
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function parseCliArgs(argv = process.argv.slice(2)) {
  const out = {
    login: false,
    dryRun: false,
    headless: false,
    includeImage: true,
    topic: "",
    scheduleId: null,
    force: false,
    limit: 1,
    listingIds: [],
    profile: "",
    account: "",
    accountId: "",
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--login") out.login = true;
    else if (arg === "--dry-run") out.dryRun = true;
    else if (arg === "--headless") out.headless = true;
    else if (arg === "--no-image") out.includeImage = false;
    else if (arg === "--force") out.force = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg.startsWith("--limit=")) {
      const value = Number(arg.slice("--limit=".length));
      out.limit = Number.isInteger(value) && value > 0 ? Math.min(value, MAX_POSTS_PER_RUN) : 1;
    } else if (arg.startsWith("--listing-ids=")) {
      out.listingIds = parseListingIds(arg.slice("--listing-ids=".length));
    } else if (arg.startsWith("--schedule-id=")) {
      const id = Number(arg.slice("--schedule-id=".length));
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error("ID jadwal tidak valid.");
      out.scheduleId = id;
    } else if (arg.startsWith("--topic=")) {
      out.topic = arg.slice("--topic=".length).trim();
      if (!out.topic) throw new Error("Topik Threads tidak boleh kosong.");
    } else if (arg.startsWith("--profile=")) {
      out.profile = arg.slice("--profile=".length);
    } else if (arg.startsWith("--account=")) {
      out.account = arg.slice("--account=".length);
    } else if (arg.startsWith("--account-id=")) {
      out.accountId = arg.slice("--account-id=".length).trim();
    } else if (arg.startsWith("--delay-ms=")) {
      if (arg.slice("--delay-ms=".length) !== "0")
        throw new Error("Jeda antar posting tidak didukung.");
    }
  }
  return out;
}

async function main() {
  const args = parseCliArgs();
  if (args.help) {
    usage();
    return;
  }
  const accountId = args.accountId || resolveAccountId(args.account);
  if (!accountId && !args.dryRun) {
    throw new Error(
      "Akun Threads wajib dipilih secara eksplisit (--account-id=<id>, --account=<nama>, atau THREADS_ACCOUNT_ID).",
    );
  }
  const accountRecord = accountId ? await DataService.getThreadsAccount(accountId) : null;
  const adoptLegacy =
    args.login &&
    !accountRecord &&
    accountId === "threads" &&
    Boolean(args.profile) &&
    path.resolve(resolveProfile(args.profile)) === path.join(ROOT, "profiles", "threads");
  if (!accountRecord && !adoptLegacy && (accountId || !args.dryRun)) {
    throw new Error(`Akun Threads ${accountId} tidak ditemukan.`);
  }
  if (accountRecord && !accountRecord.is_active && !args.dryRun)
    throw new Error(`Akun Threads ${accountRecord.name} tidak aktif.`);
  if (
    accountRecord &&
    args.profile &&
    resolveProfile(args.profile) !== resolveProfile(accountRecord.profile)
  )
    throw new Error("Profil browser berbeda dari profil akun Threads tersimpan.");
  const profileDir = adoptLegacy
    ? resolveProfile(args.profile)
    : accountRecord
      ? resolveProfile(accountRecord.profile)
      : "";
  const accountName = accountRecord?.name || "Threads";

  if (args.login) {
    try {
      const result = await loginThreads({ profileDir, accountId });
      if (!result.username) throw new Error("Username Threads tidak terverifikasi.");
      const expectedUsername = String(accountRecord?.username || "")
        .trim()
        .replace(/^@+/, "")
        .toLowerCase();
      const actualUsername = String(result.username || "")
        .trim()
        .replace(/^@+/, "")
        .toLowerCase();
      if (expectedUsername && expectedUsername !== actualUsername) {
        throw new Error(
          `Identitas sesi Threads (@${actualUsername}) berbeda dari akun tersimpan (@${expectedUsername}). Login ulang secara manual.`,
        );
      }
      if (adoptLegacy)
        await DataService.bindThreadsAccountSession(accountId, result.username, {
          adoptLegacy: true,
          avatarUrl: result.avatarUrl || null,
        });
      else if (
        !(await DataService.markThreadsAccountLogin(accountId, {
          username: result.username,
          avatarUrl: result.avatarUrl || null,
        }))
      )
        throw new Error("Akun Threads tidak ditemukan saat menyimpan hasil login.");
      logger.success(`Akun ${accountName} tersimpan (@${result.username}).`);
    } catch (error) {
      if (accountRecord) await DataService.markThreadsAccountError(accountRecord.id, error.message);
      throw error;
    }
    return;
  }

  const listings = await DataService.getListings();
  const selected = selectListingsForThreads(listings, {
    limit: args.limit,
    listingIds: args.listingIds,
  });
  if (selected.length === 0) {
    if (args.scheduleId) throw new Error("Listing jadwal tidak ditemukan atau tidak aktif.");
    logger.warn("Tidak ada listing aktif yang dipilih.");
    return;
  }

  const prepared = selected.map((listing) => {
    const text = buildThreadsText(listing);
    const imagePath = args.includeImage ? resolveThreadsImage(listing) : null;
    return { listing, text, imagePath };
  });

  if (args.scheduleId) {
    const schedule = DataService.getThreadsSchedule(args.scheduleId);
    if (
      !schedule ||
      schedule.status !== "running" ||
      schedule.account_id !== accountId ||
      prepared.length !== 1 ||
      schedule.listing_id !== Number(prepared[0].listing.id) ||
      schedule.topic !== args.topic ||
      schedule.expected_hash !== getThreadsContentFingerprint(prepared[0].listing)
    ) {
      throw new Error(
        "Jadwal tidak cocok atau teks/gambar listing berubah sejak preview. Jadwalkan ulang setelah diperiksa.",
      );
    }
  }

  if (args.dryRun) {
    for (const item of prepared) {
      console.log(`\n[THREADS] listing ${item.listing.id}: ${item.listing.title}`);
      console.log(`Image: ${item.imagePath || "text-only"}`);
      if (args.topic) console.log(`Topic: ${args.topic}`);
      console.log(item.text);
      console.log(`Balasan promosi otomatis:\n${LISTING_PROMO_REPLY}`);
    }
    console.log("\n[THREADS] dry-run. Tidak ada browser atau posting.");
    return;
  }

  if (args.includeImage && prepared.some((item) => !item.imagePath)) {
    throw new Error(
      "Gambar listing tidak ditemukan. Gunakan --no-image jika memang ingin posting teks saja.",
    );
  }

  if (!accountRecord || !accountRecord.linked || !accountRecord.is_active) {
    throw new Error(
      `Akun ${accountRecord?.name || accountId} tidak aktif atau belum login. Buka halaman Akun lalu klik Login Threads.`,
    );
  }
  const storedThreadsUser = String(accountRecord.username || "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase();
  if (!/^[a-z0-9._]{1,30}$/i.test(storedThreadsUser)) {
    throw new Error(
      "Username akun Threads belum terverifikasi. Login ulang akun Threads secara manual.",
    );
  }

  let session;
  let published = 0;
  let unverified = 0;
  let failed = 0;
  let repliesVerified = 0;
  let repliesUnverified = 0;
  let repliesFailed = 0;
  try {
    session = await openThreadsSession({
      profileDir,
      headless: args.headless,
      accountName,
      retryLogin: false,
    });
    const { page } = session;
    session.username = await getThreadsReplyAccountUsername(page);
    if (!/^[a-z0-9._]{1,30}$/i.test(session.username))
      throw new Error("Identitas sesi Threads tidak valid.");
    if (storedThreadsUser !== session.username.toLowerCase()) {
      throw new Error(
        `Identitas sesi Threads (@${session.username}) berbeda dari akun tersimpan (@${storedThreadsUser}). Login ulang secara manual.`,
      );
    }

    for (let index = 0; index < prepared.length; index += 1) {
      const item = prepared[index];
      const attemptId = DataService.claimThreadsAttempt(
        {
          accountId,
          listingId: item.listing.id,
          text: item.text,
          imagePath: item.imagePath,
          scheduleId: args.scheduleId,
        },
        { force: args.force },
      );
      if (!attemptId) {
        logger.info(`Skip "${item.listing.title}": baru diposting atau masih menunggu verifikasi.`);
        continue;
      }
      logger.info(
        `[${index + 1}/${prepared.length}] Posting "${item.listing.title}" ke Threads...`,
      );
      const result = await publishThread(page, {
        text: item.text,
        imagePath: item.imagePath,
        topic: args.topic,
        session,
        log: logger,
      });
      if (result.status === "published") {
        DataService.markThreadsPost(attemptId, { status: "published", postUrl: result.postUrl });
        published += 1;
        logger.success(`Published: ${result.postUrl || "(URL tidak terbaca)"}`);
        // Commit the parent first. A reply failure must never make it repostable.
        try {
          const reply = await replyToThreadsListing({
            page,
            post: DataService.getThreadsPost(attemptId),
            expectedUsername: session.username,
          });
          if (reply.status === "verified") {
            repliesVerified += 1;
            logger.success(`Balasan promosi terverifikasi: ${reply.replyUrl}`);
          } else {
            repliesUnverified += 1;
            logger.warn(
              `Listing sudah terbit, tetapi balasan promosi belum pasti. ${reply.message} Lihat AI Agent → Threads → Riwayat Threads. Tidak dikirim ulang; batch dihentikan.`,
            );
            break;
          }
        } catch (error) {
          repliesFailed += 1;
          logger.error(
            `Listing sudah terbit; balasan promosi bermasalah: ${error.message}. Periksa Riwayat Threads; listing tidak diposting ulang dan batch dihentikan.`,
          );
          break;
        }
      } else if (result.status === "unverified") {
        DataService.markThreadsPost(attemptId, {
          status: "unverified",
          postUrl: result.postUrl,
          error: result.reason,
        });
        unverified += 1;
        logger.warn(`Hasil posting belum terverifikasi; run dihentikan: ${result.reason}`);
        break;
      } else {
        DataService.markThreadsPostFailed(attemptId, result.reason || "posting gagal");
        failed += 1;
        logger.error(`Gagal posting "${item.listing.title}": ${result.reason || "unknown"}`);
      }
    }
  } finally {
    if (session?.browser) await session.browser.close().catch(() => {});
  }

  const summary = `Published: ${published}, unverified: ${unverified}, failed: ${failed}. Balasan promosi verified: ${repliesVerified}, unverified: ${repliesUnverified}, bermasalah: ${repliesFailed}.`;
  if (failed > 0 || unverified > 0 || repliesUnverified > 0 || repliesFailed > 0) {
    logger.error(`Threads selesai dengan masalah. ${summary}`);
    process.exitCode = 1;
  } else {
    logger.success(`Threads selesai. ${summary}`);
  }
}

if (require.main === module) {
  main().catch((error) => {
    logger.error(`Threads gagal: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  main,
  parseCliArgs,
  resolveAccountId,
  resolveProfile,
};

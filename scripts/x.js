#!/usr/bin/env node
require("dotenv").config();

const path = require("node:path");
const DataService = require("../src/web/services/dataService");
const Logger = require("../src/utils/logger");
const {
  MAX_POSTS_PER_RUN,
  buildXPostText,
  getXContentFingerprint,
  normalizeListingIds,
  resolveXImage,
  selectListingsForX,
} = require("../src/services/xContent");
const {
  getXUsername,
  isValidXUsername,
  isXLoggedIn,
  loginX,
  normalizeXUsername,
  openXSession,
  publishXPost,
} = require("../src/services/xBrowser");

const logger = new Logger("X");
const ROOT = path.join(__dirname, "..");

function usage() {
  console.log(`Usage:
  node scripts/x.js --login --account-id=x_1
  node scripts/x.js --dry-run [--limit=1] [--listing-ids=1,2]
  node scripts/x.js --account-id=x_1 [--limit=1] [--listing-ids=1,2]

Options:
  --login              Buka browser untuk login X manual
  --account-id=ID      Pakai akun X tersimpan
  --dry-run            Cetak teks dan gambar, tanpa browser/posting
  --limit=N            Maksimal listing per run, default 1, maks ${MAX_POSTS_PER_RUN}
  --listing-ids=1,2    Pilih listing tertentu
  --schedule-id=ID     Validasi integritas jadwal sebelum posting
  --headless           Jalankan tanpa jendela browser (posting saja)
  --force              Abaikan batas published; tidak mengabaikan posting/unverified
`);
}

function parseCliArgs(argv = process.argv.slice(2)) {
  const args = {
    login: false,
    dryRun: false,
    headless: false,
    force: false,
    limit: 1,
    listingIds: [],
    scheduleId: null,
    accountId: "",
    help: false,
  };
  for (const arg of argv) {
    if (arg === "--login") args.login = true;
    else if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--headless") args.headless = true;
    else if (arg === "--force") args.force = true;
    else if (arg === "--help" || arg === "-h") args.help = true;
    else if (arg.startsWith("--limit=")) {
      const value = Number(arg.slice("--limit=".length));
      args.limit = Number.isInteger(value) && value > 0 ? Math.min(value, MAX_POSTS_PER_RUN) : 1;
    } else if (arg.startsWith("--listing-ids=")) {
      args.listingIds = normalizeListingIds(arg.slice("--listing-ids=".length).split(","));
    } else if (arg.startsWith("--schedule-id=")) {
      const id = Number(arg.slice("--schedule-id=".length));
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error("ID jadwal tidak valid.");
      args.scheduleId = id;
    } else if (arg.startsWith("--account-id=")) {
      args.accountId = arg.slice("--account-id=".length).trim();
    }
  }
  return args;
}

function assertMatchingStoredXUsername(
  storedUsername,
  liveUsername,
  { requireStored = false } = {},
) {
  const actual = normalizeXUsername(liveUsername);
  if (!isValidXUsername(actual)) throw new Error("Username X tidak valid.");
  const expected = normalizeXUsername(storedUsername);
  if (requireStored && !expected) {
    throw new Error("Username akun X belum terverifikasi. Login ulang akun X secara manual.");
  }
  if (expected && expected !== actual) {
    throw new Error(
      `Identitas sesi X (@${actual}) berbeda dari akun tersimpan (@${expected}). Login ulang secara manual.`,
    );
  }
  return actual;
}

function resolveProfileDir(profile) {
  const raw = profile || "profiles/x_accounts/x_1";
  return path.isAbsolute(raw) ? raw : path.join(ROOT, raw);
}

async function main() {
  const args = parseCliArgs();
  if (args.help) {
    usage();
    return;
  }

  const resolvedAccountId = args.accountId || String(process.env.X_ACCOUNT_ID || "").trim();
  if (!resolvedAccountId && !args.dryRun) {
    throw new Error("Akun X wajib dipilih secara eksplisit (--account-id=<id> atau X_ACCOUNT_ID).");
  }
  const account = resolvedAccountId ? DataService.getXAccount(resolvedAccountId) : null;
  if (resolvedAccountId && !account)
    throw new Error(`Akun X ${resolvedAccountId} tidak ditemukan.`);
  const profileDir = account ? resolveProfileDir(account.profile) : "";

  if (args.login) {
    if (!account) {
      throw new Error(
        "Akun X wajib dipilih secara eksplisit (--account-id=<id> atau X_ACCOUNT_ID).",
      );
    }
    try {
      const result = await loginX({ profileDir, accountId: account.id, log: logger });
      const verifiedUsername = assertMatchingStoredXUsername(account.username, result.username);
      DataService.markXAccountLogin(account.id, {
        username: verifiedUsername,
        avatarUrl: result.avatarUrl || null,
      });
      logger.success(`Akun ${account.name} tersimpan (@${verifiedUsername}).`);
    } catch (error) {
      DataService.markXAccountError(account.id, error.message);
      throw error;
    }
    return;
  }

  if (!args.dryRun) {
    if (!account || !account.linked || !account.is_active)
      throw new Error(`Akun ${account?.name || resolvedAccountId} tidak aktif atau belum login.`);
    if (!isValidXUsername(normalizeXUsername(account.username))) {
      throw new Error("Username akun X belum terverifikasi. Login ulang akun X secara manual.");
    }
  }

  const listings = await DataService.getListings();
  const selected = selectListingsForX(listings, {
    limit: args.limit,
    listingIds: args.listingIds,
  });
  if (!selected.length) {
    if (args.scheduleId) throw new Error("Listing jadwal tidak ditemukan atau tidak aktif.");
    logger.warn("Tidak ada listing aktif yang dipilih.");
    return;
  }

  const prepared = selected.map((listing) => ({
    listing,
    text: buildXPostText(listing),
    imagePath: resolveXImage(listing),
  }));

  if (args.scheduleId) {
    const schedule = DataService.getXSchedule(args.scheduleId);
    if (
      !schedule ||
      schedule.status !== "running" ||
      !account ||
      schedule.account_id !== account.id ||
      prepared.length !== 1 ||
      schedule.listing_id !== Number(prepared[0].listing.id) ||
      schedule.expected_hash !== getXContentFingerprint(prepared[0].listing)
    ) {
      throw new Error(
        "Jadwal X tidak cocok atau teks/gambar berubah sejak preview. Jadwalkan ulang setelah diperiksa.",
      );
    }
  }

  if (args.dryRun) {
    for (const item of prepared) {
      console.log(`\n[X] listing ${item.listing.id}: ${item.listing.title}`);
      console.log(`Image: ${item.imagePath || "(text-only)"}`);
      console.log(item.text);
    }
    console.log("\n[X] dry-run. Tidak ada browser atau posting.");
    return;
  }

  let session;
  let published = 0;
  let unverified = 0;
  try {
    session = await openXSession({
      profileDir,
      headless: args.headless,
      accountName: account.name,
      log: logger,
    });
    if (!(await isXLoggedIn(session.page))) throw new Error("X_LOGIN_REQUIRED");
    const username = assertMatchingStoredXUsername(
      account.username,
      await getXUsername(session.page, logger),
      { requireStored: true },
    );

    for (const item of prepared) {
      const attemptId = DataService.claimXAttempt(
        {
          accountId: account.id,
          listingId: item.listing.id,
          text: item.text,
          imagePath: item.imagePath,
          scheduleId: args.scheduleId,
        },
        { force: args.force },
      );
      if (!attemptId) {
        logger.info(`Skip "${item.listing.title}": baru diposting atau masih unverified.`);
        continue;
      }

      let result;
      try {
        result = await publishXPost(session.page, {
          text: item.text,
          imagePath: item.imagePath,
          username,
          log: logger,
        });
      } catch (error) {
        if (error && error.code === "X_POST_SUBMIT_UNCERTAIN") {
          DataService.markXPost(attemptId, {
            status: "unverified",
            error: error.message || String(error),
          });
          unverified += 1;
          logger.warn(`Submit tidak pasti; batch dihentikan: ${error.message || String(error)}`);
          break;
        }
        DataService.markXPostFailed(attemptId, error.message || String(error));
        throw error;
      }

      if (result.deliveryVerified && result.postUrl) {
        DataService.markXPost(attemptId, {
          status: "published",
          postUrl: result.postUrl,
        });
        published += 1;
        logger.success(`Published: ${result.postUrl}`);
      } else {
        const reason = "Post diklik tetapi permalink X belum terverifikasi.";
        DataService.markXPost(attemptId, {
          status: "unverified",
          postUrl: result.postUrl || null,
          error: reason,
        });
        unverified += 1;
        logger.warn(`Hasil belum terverifikasi; batch dihentikan: ${reason}`);
        break;
      }
    }
  } finally {
    if (session?.browser) await session.browser.close().catch(() => {});
  }

  logger.info(`X selesai. Published: ${published}, unverified: ${unverified}.`);
  if (unverified > 0) process.exitCode = 1;
}

main()
  .then(() => process.exit(process.exitCode || 0))
  .catch((error) => {
    logger.error(error.message || String(error));
    process.exit(1);
  });

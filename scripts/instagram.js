#!/usr/bin/env node
require("dotenv").config();

const path = require("node:path");
const DataService = require("../src/web/services/dataService");
const Logger = require("../src/utils/logger");
const {
  MAX_POSTS_PER_RUN,
  buildInstagramCaption,
  getInstagramContentFingerprint,
  normalizeListingIds,
  resolveInstagramImage,
  selectListingsForInstagram,
} = require("../src/services/instagramContent");
const {
  getInstagramUsername,
  isInstagramLoggedIn,
  loginInstagram,
  openInstagramSession,
  publishInstagramPost,
} = require("../src/services/instagramBrowser");

const logger = new Logger("INSTAGRAM");
const ROOT = path.join(__dirname, "..");

function usage() {
  console.log(`Usage:
  node scripts/instagram.js --login --account-id=instagram_1
  node scripts/instagram.js --dry-run [--limit=1] [--listing-ids=1,2]
  node scripts/instagram.js --account-id=instagram_1 [--limit=1] [--listing-ids=1,2]

Options:
  --login              Buka browser untuk login Instagram manual
  --account-id=ID      Pakai akun Instagram tersimpan
  --dry-run            Cetak caption dan gambar, tanpa browser/posting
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

function normalizeInstagramUsername(value) {
  return String(value || "")
    .trim()
    .replace(/^@+/, "")
    .toLowerCase();
}

function assertMatchingStoredInstagramUsername(
  storedUsername,
  liveUsername,
  { requireStored = false } = {},
) {
  const actual = normalizeInstagramUsername(liveUsername);
  if (!/^[a-z0-9._]{1,30}$/i.test(actual)) throw new Error("Username Instagram tidak valid.");
  const expected = normalizeInstagramUsername(storedUsername);
  if (requireStored && !expected) {
    throw new Error(
      "Username akun Instagram belum terverifikasi. Login ulang akun Instagram secara manual.",
    );
  }
  if (expected && expected !== actual) {
    throw new Error(
      `Identitas sesi Instagram (@${actual}) berbeda dari akun tersimpan (@${expected}). Login ulang secara manual.`,
    );
  }
  return actual;
}

function resolveProfileDir(profile) {
  const raw = profile || "profiles/instagram_accounts/instagram_1";
  return path.isAbsolute(raw) ? raw : path.join(ROOT, raw);
}

async function main() {
  const args = parseCliArgs();
  if (args.help) {
    usage();
    return;
  }

  const resolvedAccountId = args.accountId || String(process.env.INSTAGRAM_ACCOUNT_ID || "").trim();
  if (!resolvedAccountId && !args.dryRun) {
    throw new Error(
      "Akun Instagram wajib dipilih secara eksplisit (--account-id=<id> atau INSTAGRAM_ACCOUNT_ID).",
    );
  }
  const account = resolvedAccountId ? DataService.getInstagramAccount(resolvedAccountId) : null;
  if (resolvedAccountId && !account)
    throw new Error(`Akun Instagram ${resolvedAccountId} tidak ditemukan.`);
  const profileDir = account ? resolveProfileDir(account.profile) : "";

  if (args.login) {
    if (!account) {
      throw new Error(
        "Akun Instagram wajib dipilih secara eksplisit (--account-id=<id> atau INSTAGRAM_ACCOUNT_ID).",
      );
    }
    try {
      const result = await loginInstagram({ profileDir, accountId: account.id, log: logger });
      const verifiedUsername = assertMatchingStoredInstagramUsername(
        account.username,
        result.username,
      );
      DataService.markInstagramAccountLogin(account.id, {
        username: verifiedUsername,
        avatarUrl: result.avatarUrl || null,
      });
      logger.success(`Akun ${account.name} tersimpan (@${verifiedUsername}).`);
    } catch (error) {
      DataService.markInstagramAccountError(account.id, error.message);
      throw error;
    }
    return;
  }

  if (!args.dryRun) {
    if (!account || !account.linked || !account.is_active)
      throw new Error(`Akun ${account?.name || resolvedAccountId} tidak aktif atau belum login.`);
    if (!/^[a-z0-9._]{1,30}$/i.test(normalizeInstagramUsername(account.username))) {
      throw new Error(
        "Username akun Instagram belum terverifikasi. Login ulang akun Instagram secara manual.",
      );
    }
  }

  const listings = await DataService.getListings();
  const selected = selectListingsForInstagram(listings, {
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
    caption: buildInstagramCaption(listing),
    imagePath: resolveInstagramImage(listing),
  }));

  if (args.scheduleId) {
    const schedule = DataService.getInstagramSchedule(args.scheduleId);
    if (
      !schedule ||
      schedule.status !== "running" ||
      !account ||
      schedule.account_id !== account.id ||
      prepared.length !== 1 ||
      schedule.listing_id !== Number(prepared[0].listing.id) ||
      schedule.expected_hash !== getInstagramContentFingerprint(prepared[0].listing)
    ) {
      throw new Error(
        "Jadwal tidak cocok atau caption/gambar berubah sejak preview. Jadwalkan ulang setelah diperiksa.",
      );
    }
  }

  if (args.dryRun) {
    for (const item of prepared) {
      console.log(`\n[INSTAGRAM] listing ${item.listing.id}: ${item.listing.title}`);
      console.log(`Image: ${item.imagePath || "(tidak ada)"}`);
      console.log(item.caption);
    }
    console.log("\n[INSTAGRAM] dry-run. Tidak ada browser atau posting.");
    return;
  }

  if (prepared.some((item) => !item.imagePath))
    throw new Error("Gambar listing tidak ditemukan. Instagram feed memerlukan gambar.");

  let session;
  let published = 0;
  let unverified = 0;
  try {
    session = await openInstagramSession({
      profileDir,
      headless: args.headless,
      accountName: account.name,
    });
    if (!(await isInstagramLoggedIn(session.page))) throw new Error("Sesi Instagram tidak valid.");
    const username = assertMatchingStoredInstagramUsername(
      account.username,
      await getInstagramUsername(session.page, logger),
      { requireStored: true },
    );

    for (const item of prepared) {
      const attemptId = DataService.claimInstagramAttempt(
        {
          accountId: account.id,
          listingId: item.listing.id,
          caption: item.caption,
          imagePath: item.imagePath,
          scheduleId: args.scheduleId,
        },
        { force: args.force },
      );
      if (!attemptId) {
        logger.info(`Skip "${item.listing.title}": baru diposting atau masih unverified.`);
        continue;
      }
      const result = await publishInstagramPost(session.page, {
        caption: item.caption,
        imagePath: item.imagePath,
        username,
        log: logger,
      }).catch((error) => {
        // publishInstagramPost hanya melempar error sebelum Share diklik, jadi
        // hasilnya pasti belum terkirim. Tandai failed agar tidak tertahan "posting".
        DataService.markInstagramPostFailed(attemptId, error.message || String(error));
        throw error;
      });
      if (result.status === "published") {
        DataService.markInstagramPost(attemptId, {
          status: "published",
          postUrl: result.postUrl,
        });
        published += 1;
        logger.success(`Published: ${result.postUrl || "(URL tidak terbaca)"}`);
      } else {
        DataService.markInstagramPost(attemptId, {
          status: "unverified",
          postUrl: result.postUrl || null,
          error: result.reason,
        });
        unverified += 1;
        logger.warn(`Hasil belum terverifikasi; batch dihentikan: ${result.reason}`);
        break;
      }
    }
  } finally {
    if (session?.browser) await session.browser.close().catch(() => {});
  }

  logger.info(`Instagram selesai. Published: ${published}, unverified: ${unverified}.`);
  if (unverified > 0) process.exitCode = 1;
}

main()
  .then(() => process.exit(process.exitCode || 0))
  .catch((error) => {
    logger.error(error.message || String(error));
    process.exit(1);
  });

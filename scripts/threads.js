#!/usr/bin/env node
require("dotenv").config();

const path = require("node:path");
const DataService = require("../src/web/services/dataService");
const Logger = require("../src/utils/logger");
const {
	MAX_POSTS_PER_RUN,
	buildThreadsText,
	normalizeListingIds,
	resolveThreadsImage,
	selectListingsForThreads,
} = require("../src/services/threadsContent");
const {
	loginThreads,
	openThreadsSession,
	publishThread,
} = require("../src/services/threadsBrowser");

const logger = new Logger("THREADS");
const ROOT = path.join(__dirname, "..");
const DEFAULT_DELAY_MS = 30_000;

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
  --profile=PATH       Profile browser legacy, default THREADS_PROFILE_DIR atau profiles/threads
  --account=NAME       Label akun legacy untuk database/log
  --headless           Jalankan tanpa jendela browser (posting saja)
  --no-image           Posting text-only
  --force              Posting walau listing sudah pernah published
  --delay-ms=N         Jeda antar posting, default 30000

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
	return String(accountName || process.env.THREADS_ACCOUNT_ID || "threads")
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, "_")
		.replace(/^_+|_+$/g, "") || "threads";
}

function parseCliArgs(argv = process.argv.slice(2)) {
	const out = {
		login: false,
		dryRun: false,
		headless: false,
		includeImage: true,
		force: false,
		limit: 1,
		listingIds: [],
		profile: "",
		account: "",
		accountId: "",
		delayMs: DEFAULT_DELAY_MS,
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
		} else if (arg.startsWith("--profile=")) {
			out.profile = arg.slice("--profile=".length);
		} else if (arg.startsWith("--account=")) {
			out.account = arg.slice("--account=".length);
		} else if (arg.startsWith("--account-id=")) {
			out.accountId = arg.slice("--account-id=".length).trim();
		} else if (arg.startsWith("--delay-ms=")) {
			const value = Number(arg.slice("--delay-ms=".length));
			if (Number.isFinite(value) && value >= 0) out.delayMs = Math.min(Math.trunc(value), 300_000);
		}
	}
	return out;
}

function sleep(ms) {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

function nextDelay(baseMs) {
	const base = Math.max(0, Number(baseMs) || 0);
	if (base === 0) return 0;
	return base + Math.floor(Math.random() * Math.max(1, Math.floor(base * 0.25)));
}

async function main() {
	const args = parseCliArgs();
	if (args.help) {
		usage();
		return;
	}
	const accountRecord = args.accountId ? await DataService.getThreadsAccount(args.accountId) : null;
	if (args.accountId && !accountRecord) {
		throw new Error(`Akun Threads ${args.accountId} tidak ditemukan.`);
	}
	const profileDir = resolveProfile(accountRecord?.profile || args.profile);
	const accountName = accountRecord?.name || args.account || process.env.THREADS_ACCOUNT_NAME || "Threads";
	const accountId = accountRecord?.id || resolveAccountId(args.account || process.env.THREADS_ACCOUNT_ID || accountName);

	if (args.login) {
		try {
			const result = await loginThreads({ profileDir });
			if (accountRecord) {
				await DataService.markThreadsAccountLogin(accountRecord.id, { username: result.username });
				logger.success(`Akun ${accountRecord.name} tersimpan${result.username ? ` (@${result.username})` : ""}.`);
			}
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
		logger.warn("Tidak ada listing aktif yang dipilih.");
		return;
	}

	const prepared = selected.map((listing) => {
		const text = buildThreadsText(listing);
		const imagePath = args.includeImage ? resolveThreadsImage(listing) : null;
		return { listing, text, imagePath };
	});

	if (args.dryRun) {
		for (const item of prepared) {
			console.log(`\n[THREADS] listing ${item.listing.id}: ${item.listing.title}`);
			console.log(`Image: ${item.imagePath || "text-only"}`);
			console.log(item.text);
		}
		console.log("\n[THREADS] dry-run. Tidak ada browser atau posting.");
		return;
	}

	if (accountRecord && !accountRecord.linked) {
		throw new Error(`Akun ${accountRecord.name} belum login. Buka halaman Akun lalu klik Login Threads.`);
	}

	let session;
	let published = 0;
	let unverified = 0;
	let failed = 0;
	try {
		session = await openThreadsSession({
			profileDir,
			headless: args.headless,
			accountName,
		});
		const { page } = session;

		for (let index = 0; index < prepared.length; index += 1) {
			const item = prepared[index];
			if (!args.force && DataService.wasRecentlyPosted(accountId, item.listing.id, 7)) {
				logger.info(`Skip "${item.listing.title}": sudah published dalam 7 hari terakhir.`);
				continue;
			}
			const attemptId = DataService.recordThreadsAttempt({
				accountId,
				listingId: item.listing.id,
				text: item.text,
				imagePath: item.imagePath,
			});
			logger.info(`[${index + 1}/${prepared.length}] Posting "${item.listing.title}" ke Threads...`);
			const result = await publishThread(page, {
				text: item.text,
				imagePath: item.imagePath,
				log: logger,
			});
			if (result.status === "published") {
				DataService.markThreadsPost(attemptId, { status: "published", postUrl: result.postUrl });
				published += 1;
				logger.success(`Published: ${result.postUrl || "(URL tidak terbaca)"}`);
			} else if (result.status === "unverified") {
				DataService.markThreadsPost(attemptId, { status: "unverified", error: result.reason });
				unverified += 1;
				logger.warn(`Post terkirim tapi URL belum terverifikasi: ${result.reason}`);
			} else {
				DataService.markThreadsPostFailed(attemptId, result.reason || "posting gagal");
				failed += 1;
				logger.error(`Gagal posting "${item.listing.title}": ${result.reason || "unknown"}`);
			}
			if (index < prepared.length - 1) await sleep(nextDelay(args.delayMs));
		}
	} finally {
		if (session?.browser) await session.browser.close().catch(() => {});
	}

	const summary = `Published: ${published}, unverified: ${unverified}, failed: ${failed}.`;
	if (failed > 0) {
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
	DEFAULT_DELAY_MS,
	main,
	parseCliArgs,
	resolveAccountId,
	resolveProfile,
};

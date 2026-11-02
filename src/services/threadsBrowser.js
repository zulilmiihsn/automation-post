const BrowserManager = require("../core/browserManager");
const Logger = require("../utils/logger");

const THREADS_URL = "https://www.threads.com/";
const THREADS_SETTINGS_URL = `${THREADS_URL}settings`;
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
// Sidebar label can be "CreateNew thread" / "BuatThread baru".
const CREATE_PATTERN = /create|buat|new thread|thread baru/i;
const POST_PATTERN = /^(post|posting|postingan|share|bagikan)$/i;
const IMAGE_PATTERN = /add image|tambahkan foto|add photo|tambah foto|attach|media/i;
const SUCCESS_TEXT = [
	"your thread was posted",
	"thread was posted",
	"thread posted",
	"postingan dibagikan",
	"postingan anda dibagikan",
	"berhasil diposting",
	"posted",
];

const logger = new Logger("THREADS");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizeUi(value) {
	return String(value || "").replace(/\s+/g, " ").trim();
}

function isThreadsUrl(value) {
	try {
		const url = new URL(value);
		return /(^|\.)threads\.(com|net)$/i.test(url.hostname);
	} catch (_err) {
		return false;
	}
}

function isThreadsLoginUrl(value) {
	try {
		const url = new URL(value);
		if (/instagram\.com$/i.test(url.hostname)) return true;
		return /(^|\/)(login|accounts|challenge)(\/|$)/i.test(url.pathname);
	} catch (_err) {
		return false;
	}
}

async function isThreadsLoggedIn(page) {
	if (!page || page.isClosed()) return false;
	try {
		// The public home feed shows Create/Profile buttons and other people's
		// profile links even when logged out. Only an authenticated endpoint is
		// a safe signal: /settings redirects to /login when there is no session.
		const response = await page.context().request.get(THREADS_SETTINGS_URL, {
			failOnStatusCode: false,
			maxRedirects: 5,
			timeout: 15_000,
		});
		const finalUrl = response.url();
		return response.status() < 400 && !isThreadsLoginUrl(finalUrl);
	} catch (_err) {
		return false;
	}
}

async function getThreadsUsername(page) {
	try {
		// Always reload the authenticated home first so the sidebar belongs to
		// the logged-in account, not a stale public feed.
		await page.goto(THREADS_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
		await delay(1500);

		// Do not read any profile link from the feed: the public page contains
		// other people's links. Click the Profile control inside the sidebar
		// navigation and only accept the resulting /@handle URL.
		const navigation = page.locator('[role="navigation"]').first();
		const navRoot = await navigation.count().catch(() => 0) ? navigation : null;
		const profileButton = await findVisibleButton(page, {
			root: navRoot,
			textPattern: /profile|profil/i,
			ariaPattern: /profile|profil/i,
		});
		if (!profileButton) return null;
		await profileButton.click({ timeout: 5000 });
		await page.waitForURL(/\/@[^/?#]+/, { timeout: 8000 }).catch(() => {});
		const match = new URL(page.url()).pathname.match(/^\/@([^/?#]+)/);
		return match ? decodeURIComponent(match[1]) : null;
	} catch (_err) {
		return null;
	}
}

async function waitForThreadsLogin(page, { timeoutMs = LOGIN_TIMEOUT_MS, log = logger } = {}) {
	const deadline = Date.now() + Math.max(10_000, Number(timeoutMs) || LOGIN_TIMEOUT_MS);
	while (Date.now() < deadline) {
		if (page.isClosed()) throw new Error("Browser ditutup sebelum login selesai.");
		if (await isThreadsLoggedIn(page)) return true;
		await delay(2000);
	}
	throw new Error("Login Threads timeout. Jalankan ulang lalu login manual di browser.");
}

async function openThreadsSession({ profileDir, headless = false, accountName = "THREADS" } = {}) {
	if (!profileDir) throw new Error("Profile Threads wajib diisi.");
	const browser = new BrowserManager({ accountName, userDataDir: profileDir });
	const page = await browser.init({ headless });
	try {
		await page.goto(THREADS_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
		await delay(2000);
		if (!(await isThreadsLoggedIn(page))) {
			await delay(2000);
			if (!(await isThreadsLoggedIn(page))) {
				throw new Error("Belum login Threads. Jalankan login manual dulu.");
			}
		}
		return { browser, page };
	} catch (err) {
		await browser.close().catch(() => {});
		throw err;
	}
}

async function loginThreads({ profileDir, timeoutMs = LOGIN_TIMEOUT_MS } = {}) {
	if (!profileDir) throw new Error("Profile Threads wajib diisi.");
	const browser = new BrowserManager({ accountName: "THREADS", userDataDir: profileDir });
	const page = await browser.init({ headless: false });
	try {
		await page.goto(THREADS_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
		await delay(2000);
		if (await isThreadsLoggedIn(page)) {
			logger.success("Threads sudah login.");
			return { success: true, alreadyLoggedIn: true, username: await getThreadsUsername(page) };
		}
		logger.info("Login manual di browser yang terbuka. Selesaikan login/2FA, lalu tunggu sampai halaman Threads terbuka.");
		await waitForThreadsLogin(page, { timeoutMs });
		logger.success("Login Threads tersimpan di profile.");
		return { success: true, alreadyLoggedIn: false, username: await getThreadsUsername(page) };
	} finally {
		await browser.close().catch(() => {});
	}
}

async function findVisibleButton(page, { root = null, textPattern = null, ariaPattern = null } = {}) {
	const scope = root || page;
	const buttons = scope.locator('div[role="button"], button, a[role="button"], [role="link"], a');
	const count = await buttons.count();
	for (let index = 0; index < count; index += 1) {
		const button = buttons.nth(index);
		if (!(await button.isVisible().catch(() => false))) continue;
		const text = normalizeUi(await button.innerText().catch(() => ""));
		const aria = normalizeUi(await button.getAttribute("aria-label").catch(() => ""));
		const matchesText = textPattern ? textPattern.test(text) : false;
		const matchesAria = ariaPattern ? ariaPattern.test(aria) : false;
		if (textPattern && !matchesText && !matchesAria) continue;
		if (!textPattern && ariaPattern && !matchesAria) continue;
		const disabled = await button.getAttribute("disabled").catch(() => null);
		const ariaDisabled = await button.getAttribute("aria-disabled").catch(() => null);
		if (disabled !== null || ariaDisabled === "true") continue;
		return button;
	}
	return null;
}

async function findComposerTextbox(page, dialog) {
	const scopes = dialog ? [dialog, page] : [page];
	const selectors = [
		'div[contenteditable="true"][role="textbox"]',
		'div[contenteditable="true"][data-lexical-editor="true"]',
		'div[contenteditable="true"]',
		'[role="textbox"]',
		'textarea',
	];
	for (const scope of scopes) {
		for (const selector of selectors) {
			const locator = scope.locator(selector).first();
			if (await locator.count().catch(() => 0) && await locator.isVisible().catch(() => false)) {
				return locator;
			}
		}
	}
	return null;
}

async function openComposer(page) {
	await page.goto(THREADS_URL, { waitUntil: "domcontentloaded", timeout: 60_000 }).catch(() => {});
	await delay(800);
	let createButton = null;
	const homeDeadline = Date.now() + 15_000;
	while (Date.now() < homeDeadline) {
		if (await isThreadsLoggedIn(page)) {
			const navigation = page.locator('[role="navigation"]').first();
			const navRoot = await navigation.count().catch(() => 0) ? navigation : null;
			createButton = await findVisibleButton(page, {
				root: navRoot,
				textPattern: CREATE_PATTERN,
				ariaPattern: /create|buat|new thread/i,
			});
			if (createButton) break;
		}
		await delay(500);
	}
	if (!(await isThreadsLoggedIn(page))) {
		throw new Error("Session Threads tidak aktif. Login ulang lewat Login Threads.");
	}
	if (!createButton) throw new Error("Tombol Create/Buat Threads tidak ditemukan.");
	await createButton.click({ timeout: 5000 });

	let dialog = null;
	let textbox = null;
	const deadline = Date.now() + 15_000;
	while (Date.now() < deadline) {
		dialog = await page.locator('div[role="dialog"]').first().count().catch(() => 0)
			? page.locator('div[role="dialog"]').first()
			: null;
		textbox = await findComposerTextbox(page, dialog);
		if (textbox) return { dialog, textbox };
		await delay(300);
	}
	throw new Error("Composer Threads tidak terbuka.");
}

async function fillComposer(page, textbox, text) {
	await textbox.click({ timeout: 5000 });
	await textbox.fill(text).catch(async () => {
		await page.keyboard.insertText(text);
	});
	await delay(400);
	const current = normalizeUi(await textbox.innerText().catch(() => ""));
	if (!current.includes(normalizeUi(text).slice(0, 24))) {
		await textbox.click({ timeout: 5000 });
		await page.keyboard.press("Control+A").catch(() => {});
		await page.keyboard.insertText(text);
		await delay(300);
	}
}

async function attachImage(page, dialog, imagePath) {
	if (!imagePath) return false;
	let input = (dialog || page).locator('input[type="file"]').first();
	if (!(await input.count().catch(() => 0))) {
		const addImage = await findVisibleButton(page, { root: dialog, textPattern: IMAGE_PATTERN, ariaPattern: IMAGE_PATTERN });
		if (addImage) {
			const chooserPromise = page.waitForEvent("filechooser", { timeout: 4000 }).catch(() => null);
			await addImage.click({ timeout: 3000 }).catch(() => {});
			const chooser = await chooserPromise;
			if (chooser) {
				await chooser.setFiles(imagePath);
				await delay(2500);
				return true;
			}
			await delay(700);
			input = (dialog || page).locator('input[type="file"]').first();
			if (!(await input.count().catch(() => 0))) {
				const uploadOption = await findVisibleButton(page, {
					root: dialog,
					textPattern: /upload|computer|komputer|choose|pilih/i,
					ariaPattern: /upload|computer|komputer|choose|pilih/i,
				});
				if (uploadOption) {
					const optionChooser = page.waitForEvent("filechooser", { timeout: 4000 }).catch(() => null);
					await uploadOption.click({ timeout: 3000 }).catch(() => {});
					const selected = await optionChooser;
					if (selected) {
						await selected.setFiles(imagePath);
						await delay(2500);
						return true;
					}
				}
			}
		}
	}
	if (!(await input.count().catch(() => 0))) {
		logger.warn("Input upload gambar Threads tidak ditemukan; lanjut text-only.");
		return false;
	}
	await input.setInputFiles(imagePath);
	await delay(2500);
	return true;
}

async function clickPostButton(page, dialog) {
	const deadline = Date.now() + 12_000;
	while (Date.now() < deadline) {
		const button = await findVisibleButton(page, {
			root: dialog,
			textPattern: POST_PATTERN,
			ariaPattern: POST_PATTERN,
		});
		if (button) {
			await button.click({ timeout: 5000 });
			return true;
		}
		await delay(400);
	}
	return false;
}

async function findPostLink(page, text) {
	const snippet = normalizeUi(text).slice(0, 48);
	if (!snippet) return null;
	return page.evaluate((needle) => {
		const norm = (value) => String(value || "").replace(/\s+/g, " ").trim();
		const anchors = [...document.querySelectorAll('a[href*="/post/"]')];
		for (const anchor of anchors) {
			let node = anchor;
			for (let depth = 0; depth < 8 && node; depth += 1, node = node.parentElement) {
				if (norm(node.innerText).includes(needle)) return anchor.href;
			}
		}
		return null;
	}, snippet).catch(() => null);
}

async function hasSuccessToast(page) {
	const text = await page.evaluate(() => document.body?.innerText || "").catch(() => "");
	const lower = text.toLowerCase();
	return SUCCESS_TEXT.some((indicator) => lower.includes(indicator));
}

async function waitForPublishEvidence(page, text) {
	const deadline = Date.now() + 20_000;
	let sawToast = false;
	let dialogGone = false;
	while (Date.now() < deadline) {
		if (page.isClosed()) return { status: "failed", reason: "browser-closed" };
		const currentUrl = page.url();
		if (currentUrl.includes("/post/")) {
			return { status: "published", postUrl: currentUrl };
		}
		const postUrl = await findPostLink(page, text);
		if (postUrl) return { status: "published", postUrl };
		sawToast = sawToast || await hasSuccessToast(page);
		dialogGone = dialogGone || (await page.locator('div[role="dialog"]').count().catch(() => 0)) === 0;
		if (sawToast && dialogGone) break;
		await delay(700);
	}
	if (sawToast || dialogGone) return { status: "unverified", reason: "post-without-url" };
	return { status: "failed", reason: "no-publish-evidence" };
}

async function publishThread(page, { text, imagePath = null, log = logger } = {}) {
	let dialog = null;
	try {
		const composer = await openComposer(page);
		dialog = composer.dialog;
		await fillComposer(page, composer.textbox, text);
		const imageAttached = await attachImage(page, dialog, imagePath);
		const clicked = await clickPostButton(page, dialog);
		if (!clicked) throw new Error("Tombol Post Threads tidak ditemukan/disabled.");
		const evidence = await waitForPublishEvidence(page, text);
		return {
			...evidence,
			imageAttached,
		};
	} catch (err) {
		await page.keyboard.press("Escape").catch(() => {});
		await delay(500);
		return { status: "failed", reason: err.message };
	}
}

module.exports = {
	THREADS_URL,
	attachImage,
	fillComposer,
	findPostLink,
	getThreadsUsername,
	hasSuccessToast,
	isThreadsLoggedIn,
	isThreadsLoginUrl,
	isThreadsUrl,
	loginThreads,
	openComposer,
	openThreadsSession,
	publishThread,
	waitForPublishEvidence,
	waitForThreadsLogin,
};

const Logger = require("../utils/logger");
const InteractionEngine = require("../core/interactionEngine");
const {
	cleanFacebookPostUrl,
	isFacebookPostUrl,
} = require("../utils/facebookPostUrl");

const DEFAULT_TIMEOUT_MS = (() => {
	const value = Number.parseInt(process.env.FB_POST_URL_TIMEOUT_MS || "", 10);
	return Number.isFinite(value) && value > 0 ? value : 90000;
})();

const RELOAD_AFTER_MS = 20000;
const MAX_RELOADS = 2;
const POLL_INTERVAL_MS = 700;

const SHARE_BUTTON_NAME =
	/^(Share|Bagikan|Send this to friends.*|Kirim ini ke teman.*|Kirimkan ini ke teman.*|Send|Kirim)$/i;

/**
 * Normalisasi teks untuk pencocokan fingerprint.
 * Hanya huruf, angka, dan spasi supaya emoji / tanda baca yang dirender beda
 * oleh Facebook tidak memutus pencocokan.
 *
 * @param {string} value
 * @returns {string}
 */
function normalizeForMatch(value) {
	return String(value || "")
		.normalize("NFKC")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}\s]/gu, " ")
		.replace(/\s+/g, " ")
		.trim();
}

/**
 * Ambil potongan awal teks postingan sebagai fingerprint.
 * Dipotong di batas kata supaya tidak menggantung di tengah kata.
 *
 * @param {string} value
 * @param {number} maxLength
 * @returns {string}
 */
function buildFingerprint(value, maxLength = 80) {
	const normalized = normalizeForMatch(value);
	if (normalized.length <= maxLength) return normalized;
	let slice = normalized.slice(0, maxLength);
	const lastSpace = slice.lastIndexOf(" ");
	if (lastSpace >= 30) slice = slice.slice(0, lastSpace);
	return slice.trim();
}

/**
 * Cari URL permalink postingan baru di timeline / feed.
 *
 * Kenapa tidak langsung memakai article pertama?
 * - Facebook bisa menaruh postingan pinned atau konten lama di posisi pertama.
 * - Feed bisa belum selesai render saat fungsi ini dipanggil.
 *
 * Strategi:
 * 1. Cocokkan teks postingan yang baru dibuat (fingerprint), bukan urutan artikel.
 * 2. Kalau postingan tanpa teks, pakai link yang belum ada di snapshot + penanda waktu.
 * 3. Tunggu sampai tombol Share/permalink benar-benar dirender, reload terbatas.
 * 4. Fallback terakhir: menu Share -> Salin tautan pada artikel yang cocok.
 */
class PostUrlResolver {
	constructor(page, accountName = "POST_URL") {
		this.page = page;
		this.engine = new InteractionEngine(page, accountName);
		this.logger = new Logger(accountName);
	}

	/**
	 * Ambil semua link postingan yang sedang terlihat sebelum publish.
	 * Dipakai untuk membedakan postingan baru vs postingan lama.
	 *
	 * @returns {Promise<string[]>}
	 */
	async snapshotPostLinks() {
		return this.page
			.evaluate(() => {
				const isPostHref = (href) => {
					if (!/^https:\/\/(www|web|m)\.facebook\.com\//i.test(href)) return false;
					if (/\/(groups|messages|notifications|friends|reels|watch|stories|marketplace|business)\//i.test(href)) {
						return false;
					}
					if (/\/(posts|share\/p)\//i.test(href)) return true;
					if (/\/photos\//i.test(href)) return true;
					if (/\/permalink\.php/i.test(href) && /story_fbid=/i.test(href)) return true;
					if (/\/photo(?:s)?\/?\?/i.test(href) && /fbid=/i.test(href)) return true;
					return false;
				};

				const links = new Set();
				const articles = Array.from(document.querySelectorAll('div[role="article"]'));
				for (const article of articles) {
					for (const anchor of article.querySelectorAll("a[href]")) {
						if (isPostHref(anchor.href)) links.add(anchor.href);
					}
				}
				return Array.from(links).slice(0, 100);
			})
			.catch(() => []);
	}

	/**
	 * Resolve URL postingan yang baru saja dibuat.
	 *
	 * @param {{ text?: string, photosCount?: number, beforeLinks?: string[], timeoutMs?: number }} options
	 * @returns {Promise<string|null>}
	 */
	async resolve(options = {}) {
		const text = options.text || "";
		const beforeLinks = new Set(options.beforeLinks || []);
		const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
		const fingerprint = buildFingerprint(text);
		const startedAt = Date.now();
		let reloads = 0;
		let lastLogAt = 0;
		let lastCopyAttemptAt = 0;
		let copyAttempts = 0;

		this.logger.info(
			`Mencari permalink postingan baru (fingerprint ${fingerprint ? `"${fingerprint.slice(0, 40)}..."` : "kosong, mode foto"}).`,
		);

		await this.page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});

		while (Date.now() - startedAt < timeoutMs) {
			if (this.page.isClosed()) {
				this.logger.warn("Halaman tertutup saat mencari permalink postingan.");
				return null;
			}

			const hit = await this._scanForTarget(fingerprint, beforeLinks);
			if (hit?.url) {
				const cleaned = cleanFacebookPostUrl(hit.url);
				if (cleaned) {
					this.logger.success(`Permalink postingan ditemukan (${Math.round((Date.now() - startedAt) / 1000)}s).`);
					return cleaned;
				}
				this.logger.warn(`Link ditemukan tetapi tidak valid untuk Facebook: ${hit.url}`);
			}

			// Artikel sudah cocok tetapi link timestamp belum ter-render.
			// Coba ambil lewat menu Salin Tautan sebelum menunggu reload.
			// Dibatasi supaya tidak membuka menu berulang-ulang setiap polling.
			if (
				hit?.matched &&
				copyAttempts < 3 &&
				Date.now() - lastCopyAttemptAt > 5000
			) {
				lastCopyAttemptAt = Date.now();
				copyAttempts += 1;
				const copied = await this._copyLinkFromMarkedArticle();
				const cleaned = cleanFacebookPostUrl(copied);
				if (cleaned) {
					this.logger.success("Permalink diperoleh dari menu Salin Tautan.");
					return cleaned;
				}
			}

			const elapsed = Date.now() - startedAt;
			if (elapsed - lastLogAt >= 5000) {
				lastLogAt = elapsed;
				this.logger.info(`Menunggu postingan baru ter-render... (${Math.round(elapsed / 1000)}s/${Math.round(timeoutMs / 1000)}s)`);
			}

			if (reloads < MAX_RELOADS && elapsed > RELOAD_AFTER_MS * (reloads + 1)) {
				reloads += 1;
				await this._reloadTimeline();
				continue;
			}

			await this.engine.delay(POLL_INTERVAL_MS, POLL_INTERVAL_MS + 250);
		}

		this.logger.warn(
			`Permalink postingan tidak ditemukan setelah ${Math.round(timeoutMs / 1000)}s.`,
		);
		return null;
	}

	/**
	 * Fallback publik: ambil link dari artikel teratas lewat menu Salin Tautan.
	 *
	 * @returns {Promise<string|null>}
	 */
	async copyLinkFromLatestArticle() {
		return this._copyLinkFromMarkedArticle(true);
	}

	/**
	 * Scan DOM sekali. Fungsi berjalan di browser context.
	 *
	 * @param {string} fingerprint
	 * @param {Set<string>} beforeLinks
	 * @returns {Promise<{ matched: boolean, url: string|null }|null>}
	 */
	async _scanForTarget(fingerprint, beforeLinks) {
		try {
			return await this.page.evaluate(
				({ fp, before, wantPhotos }) => {
					const normalize = (value) =>
						String(value || "")
							.normalize("NFKC")
							.toLowerCase()
							.replace(/[^\p{L}\p{N}\s]/gu, " ")
							.replace(/\s+/g, " ")
							.trim();

					const isPostHref = (href) => {
						if (!/^https:\/\/(www|web|m)\.facebook\.com\//i.test(href)) return false;
						if (/\/(groups|messages|notifications|friends|reels|watch|stories|marketplace|business)\//i.test(href)) {
							return false;
						}
						if (/\/(posts|share\/p)\//i.test(href)) return true;
						if (/\/photos\//i.test(href)) return true;
						if (/\/permalink\.php/i.test(href) && /story_fbid=/i.test(href)) return true;
						if (/\/photo(?:s)?\/?\?/i.test(href) && /fbid=/i.test(href)) return true;
						return false;
					};

					const extractPostUrl = (article) => {
						const scored = [];
						for (const anchor of article.querySelectorAll("a[href]")) {
							const href = anchor.href;
							if (!isPostHref(href)) continue;
							const label = (anchor.getAttribute("aria-label") || "").trim();
							const text = (anchor.innerText || "").trim();
							const isTime =
								/^(just now|baru saja|\d+\s*(s|m|h|d|mnt|menit|jam|hari|dtk|detik))$/i.test(text) ||
								/^(just now|baru saja)/i.test(label);
							scored.push({ href, score: isTime ? 2 : 1 });
						}
						scored.sort((a, b) => b.score - a.score);
						return scored[0]?.href || null;
					};

					const isFreshPost = (article) => {
						for (const anchor of article.querySelectorAll("a[href]")) {
							if (!isPostHref(anchor.href)) continue;
							const text = (anchor.innerText || "").trim();
							if (/^(just now|baru saja)\b/i.test(text)) return true;
							if (/^\d+\s*(s|m|mnt|menit|dtk|detik)\b/i.test(text)) return true;
						}
						return false;
					};

					const articles = Array.from(document.querySelectorAll('div[role="article"]')).filter(
						(article) => article.getClientRects().length > 0,
					);

					document
						.querySelectorAll("[data-post-url-target]")
						.forEach((element) => element.removeAttribute("data-post-url-target"));

					if (fp) {
						const matches = [];
						for (const article of articles) {
							const articleText = normalize(article.innerText || "");
							if (!articleText.includes(fp)) continue;
							const url = extractPostUrl(article);
							// Lewati postingan lama yang teksnya kebetulan sama.
							if (url && before.includes(url)) continue;
							matches.push({
								article,
								url,
								fresh: isFreshPost(article),
							});
						}
						const selected = matches.find((item) => item.fresh) || matches[0] || null;
						if (selected) {
							selected.article.setAttribute("data-post-url-target", "1");
							return { matched: true, url: selected.url };
						}
					}

					if (wantPhotos) {
						const freshArticles = [];
						for (const article of articles.slice(0, 5)) {
							const url = extractPostUrl(article);
							if (!url || before.includes(url)) continue;
							freshArticles.push({ article, url, isFresh: isFreshPost(article) });
						}
						const selected = freshArticles.find((item) => item.isFresh) || freshArticles[0] || null;
						if (selected) {
							selected.article.setAttribute("data-post-url-target", "1");
							return { matched: true, url: selected.url };
						}
					}

					return { matched: false, url: null };
				},
				{ fp: fingerprint, before: Array.from(beforeLinks), wantPhotos: !fingerprint },
			);
		} catch (error) {
			// Biasanya terjadi saat halaman sedang navigasi/reload; polling berikutnya
			// akan mencoba lagi. Jangan spam log tiap 700ms.
			if (process.env.DEBUG === "true") {
				this.logger.warn(`Gagal scan DOM postingan: ${error.message}`);
			}
			return null;
		}
	}

	/**
	 * Ambil link dari menu Share artikel yang sudah ditandai.
	 * Scope ke artikel target supaya tidak salah mengambil postingan lain.
	 *
	 * @param {boolean} latestFallback
	 * @returns {Promise<string|null>}
	 */
	async _copyLinkFromMarkedArticle(latestFallback = false) {
		try {
			let article = this.page.locator('[data-post-url-target="1"]').first();
			if (!(await article.count().catch(() => 0))) {
				if (!latestFallback) return null;
				article = this.page.getByRole("article").filter({ visible: true }).first();
			}
			if (!(await article.count().catch(() => 0))) return null;

			let shareButton = article
				.getByRole("button", { name: SHARE_BUTTON_NAME })
				.filter({ visible: true })
				.first();

			if (!(await shareButton.count().catch(() => 0)) || !(await shareButton.isVisible().catch(() => false))) {
				shareButton = this.page
					.getByRole("button", { name: SHARE_BUTTON_NAME })
					.filter({ visible: true })
					.first();
			}

			const shareReady = await shareButton
				.waitFor({ state: "visible", timeout: 5000 })
				.then(() => true)
				.catch(() => false);
			if (!shareReady) return null;

			await this.engine.humanHover(shareButton);
			await shareButton.click({ timeout: 3000 }).catch(async () => {
				await shareButton.click({ force: true, timeout: 3000 }).catch(() => {});
			});

			const menu = this.page
				.locator('div[role="dialog"], div[role="menu"]')
				.filter({ visible: true })
				.filter({ hasText: /copy link|salin tautan|salin link|share to a group|bagikan ke grup/i })
				.last();

			const menuReady = await menu
				.waitFor({ state: "visible", timeout: 8000 })
				.then(() => true)
				.catch(() => false);
			if (!menuReady) {
				await this.page.keyboard.press("Escape").catch(() => {});
				return null;
			}

			const copyButton = menu
				.locator('[role="menuitem"], [role="button"], [role="listitem"]')
				.filter({ hasText: /copy link|salin tautan|salin link/i })
				.first();

			const copyReady = await copyButton
				.waitFor({ state: "visible", timeout: 8000 })
				.then(() => true)
				.catch(() => false);
			if (!copyReady) {
				await this.page.keyboard.press("Escape").catch(() => {});
				return null;
			}

			await copyButton.click({ timeout: 3000 }).catch(async () => {
				await copyButton.click({ force: true, timeout: 3000 }).catch(() => {});
			});
			await this.engine.delay(500, 900);

			const copied = await this._readClipboard();
			await this.page.keyboard.press("Escape").catch(() => {});
			if (copied && isFacebookPostUrl(copied)) return copied;
			return null;
		} catch (error) {
			this.logger.warn(`Gagal mengambil link lewat Salin Tautan: ${error.message}`);
			await this.page.keyboard.press("Escape").catch(() => {});
			return null;
		}
	}

	async _readClipboard() {
		try {
			await this.page.bringToFront().catch(() => {});
			return await this.page.evaluate(async () => {
				try {
					return await navigator.clipboard.readText();
				} catch {
					return null;
				}
			});
		} catch {
			return null;
		}
	}

	async _reloadTimeline() {
		this.logger.warn("Postingan baru belum muncul. Reload timeline (dibatasi, bukan spam refresh)...");
		await this.page
			.reload({ waitUntil: "domcontentloaded", timeout: 30000 })
			.catch(() => {});
		await this.page
			.waitForSelector('div[role="main"]', { timeout: 15000, state: "visible" })
			.catch(() => {});
		await this.page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
		await this.engine.delay(1200, 2000);
	}
}

module.exports = PostUrlResolver;
module.exports.normalizeForMatch = normalizeForMatch;
module.exports.buildFingerprint = buildFingerprint;

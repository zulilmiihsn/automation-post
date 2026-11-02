const Logger = require("../utils/logger");
const InteractionEngine = require("../core/interactionEngine");
const { SELECTORS } = require("../core/constants");
const { isFacebookPostUrl } = require("../utils/facebookPostUrl");

const DEFAULT_SHARE_READY_TIMEOUT_MS = (() => {
	const value = Number.parseInt(process.env.FB_SHARE_READY_TIMEOUT_MS || "", 10);
	return Number.isFinite(value) && value > 0 ? value : 90000;
})();

const RELOAD_AFTER_MS = 45000;
const MAX_RELOADS = 1;
const POLL_INTERVAL_MS = 500;

const SHARE_BUTTON_NAME =
	/^(Share|Bagikan|Send this to friends.*|Kirim ini ke teman.*|Kirimkan ini ke teman.*|Send|Kirim)$/i;
const SHARE_MENU_TEXT =
	/share to a group|bagikan ke grup|copy link|salin tautan|salin link|send in messenger|kirim di messenger|share now|bagikan sekarang/i;
const SHARE_TO_GROUP_TEXT =
	/share to a group|bagikan ke grup|^ke grup$|^to a group$|^group$|^grup$/i;

const PENDING_APPROVAL_TEXT =
	/pending approval|pending admin|waiting for approval|post is pending|postingan.*menunggu|menunggu persetujuan(?: admin)?/i;
const SUBMIT_ERROR_TEXT =
	/something went wrong|terjadi kesalahan|can't buy or sell|tidak dapat membeli atau menjual|action blocked|tindakan diblokir|temporarily blocked|sementara diblokir|failed to post|gagal mengunggah/i;

const UNAVAILABLE_MARKERS = [
	"konten ini tidak tersedia saat ini",
	"this content isn't available right now",
	"this content is not available",
	"postingan ini tidak tersedia",
	"this post isn't available",
];

function escapeRegExp(value) {
	return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

class ShareService {
	constructor(page, accountName = "SHARE") {
		this.page = page;
		this.engine = new InteractionEngine(page, accountName);
		this.logger = new Logger(accountName);
		// Bisa diperkecil di test supaya tidak menunggu scroll panjang.
		this.maxGroupScrollAttempts = 20;
	}

	async _safeClick(locator, timeout = 1000, noScroll = false) {
		try {
			if (!noScroll) await locator.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {});
			// Playwright akan mengecek actionability. Jika terhalang layer transparan Facebook,
			// batas 1 detik ini akan membuatnya cepat gagal lalu loncat ke mode ekstrim force:true di bawah.
			await locator.click({ timeout });
		} catch (_e1) {
			try {
				await locator.click({ force: true, timeout: 3000 });
			} catch (_e2) {
				// Bypass native click() which breaks React. Gunakan dispatchEvent MouseEvent murni.
				if (await locator.count().catch(() => 0) > 0) {
					await locator.evaluate((el) => {
						el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
						el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
						el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
					}).catch(() => {});
				}
			}
		}
	}

	async _sleep(min, max = min) {
		await this.engine.delay(min, max);
	}

	/**
	 * Polling locator factory: locator dibuat ulang setiap putaran supaya tidak
	 * memegang element handle lama yang sudah di-detach oleh React Facebook.
	 *
	 * @param {() => import('playwright-core').Locator} factory
	 * @param {number} timeout
	 * @param {number} interval
	 * @returns {Promise<import('playwright-core').Locator|null>}
	 */
	async _waitForLocator(factory, timeout, interval = POLL_INTERVAL_MS) {
		const deadline = Date.now() + timeout;
		while (Date.now() < deadline) {
			try {
				const locator = factory();
				if (locator && (await locator.count().catch(() => 0)) > 0) {
					const first = locator.first();
					if (await first.isVisible().catch(() => false)) return first;
				}
			} catch (_e) {
				/* locator berubah saat DOM re-render, coba lagi */
			}
			await this._sleep(interval, interval + 150);
		}
		return null;
	}

	async _isContentUnavailable() {
		return this.page
			.evaluate((markers) => {
				const scope = document.querySelector('div[role="main"]') || document.body;
				const text = (scope.innerText || "").toLowerCase();
				return markers.some((marker) => text.includes(marker));
			}, UNAVAILABLE_MARKERS)
			.catch(() => false);
	}

	/**
	 * Cari tombol Share di dalam satu scope.
	 *
	 * @param {import('playwright-core').Locator} scope
	 * @returns {Promise<import('playwright-core').Locator|null>}
	 */
	async _findShareButtonIn(scope) {
		try {
			const roleButton = scope
				.getByRole("button", { name: SHARE_BUTTON_NAME })
				.filter({ visible: true })
				.first();
			if ((await roleButton.count().catch(() => 0)) > 0 && (await roleButton.isVisible().catch(() => false))) {
				return roleButton;
			}

			const ariaButton = scope
				.locator(
					'div[role="button"][aria-label="Bagikan" i], div[role="button"][aria-label="Share" i], [aria-label="Bagikan" i], [aria-label="Share" i], [aria-label*="Send this to friends" i], [aria-label*="Kirimkan ini ke teman" i], [aria-label*="Kirim ini ke teman" i]',
				)
				.filter({ visible: true })
				.first();
			if ((await ariaButton.count().catch(() => 0)) > 0 && (await ariaButton.isVisible().catch(() => false))) {
				return ariaButton;
			}
		} catch (_e) {
			/* scope ini tidak cocok */
		}
		return null;
	}

	/**
	 * Cari tombol Share di postingan utama.
	 *
	 * Prioritas dialog/overlay: post permalink sering dibuka Facebook sebagai
	 * modal di atas feed. Kalau kita scan article pertama di belakang modal,
	 * tombol Share yang ketemu bukan milik post yang sedang dibuka, dan klik
	 * force bisa menutup modal (kena backdrop).
	 *
	 * @returns {Promise<import('playwright-core').Locator|null>}
	 */
	async _findShareButton() {
		const dialogs = this.page.locator('div[role="dialog"]').filter({ visible: true });
		const dialogCount = await dialogs.count().catch(() => 0);
		for (let index = dialogCount - 1; index >= 0; index -= 1) {
			const button = await this._findShareButtonIn(dialogs.nth(index));
			if (button) return button;
		}

		const article = this.page.getByRole("article").filter({ visible: true }).first();
		const main = this.page.locator('div[role="main"]').first();
		for (const scope of [article, main, this.page]) {
			const button = await this._findShareButtonIn(scope);
			if (button) return button;
		}

		return null;
	}

	/**
	 * Khusus tombol Share: scroll elemen ke tengah, lalu klik native Playwright.
	 * Jangan pakai force click di sini. Kalau tombol berada di luar scroll
	 * container modal, force click bisa mendarat di backdrop dan menutup post.
	 *
	 * @param {import('playwright-core').Locator} locator
	 * @returns {Promise<boolean>}
	 */
	async _clickShareControl(locator) {
		try {
			await locator.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
			await locator
				.evaluate((el) => el.scrollIntoView({ block: "center", inline: "center" }))
				.catch(() => {});
			await this._sleep(350, 600);
			await locator.click({ timeout: 5000 });
			return true;
		} catch (_error) {
			// Fallback aman: event DOM langsung ke elemen, tanpa klik koordinat.
			try {
				await locator.evaluate((el) => {
					el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
					el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
					el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));
				});
				return true;
			} catch (_dispatchError) {
				return false;
			}
		}
	}

	/**
	 * Tunggu sampai tombol Share benar-benar dirender.
	 *
	 * Ini titik yang sebelumnya rapuh: postingan dengan foto / koneksi lambat
	 * butuh lebih dari 5 detik untuk memunculkan action bar. Di sini kita
	 * polling sampai 90 detik (bisa diubah lewat FB_SHARE_READY_TIMEOUT_MS),
	 * dengan scroll bertahap dan maksimal 1 reload di detik ke-45.
	 *
	 * @param {number} timeoutMs
	 * @returns {Promise<{ status: 'found'|'unavailable'|'timeout'|'closed', locator?: import('playwright-core').Locator }>}
	 */
	async _waitForShareButton(timeoutMs = DEFAULT_SHARE_READY_TIMEOUT_MS) {
		const startedAt = Date.now();
		let reloads = 0;
		let scrollStep = 0;
		let lastLogAt = -1;
		let pollCount = 0;

		await this.page
			.locator('div[role="main"]')
			.first()
			.waitFor({ state: "visible", timeout: Math.min(timeoutMs, 30000) })
			.catch(() => {});
		await this.page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});

		while (Date.now() - startedAt < timeoutMs) {
			if (this.page.isClosed()) return { status: "closed" };
			// innerText seluruh main bisa berat di postingan dengan banyak komentar.
			// Cek tanda "konten tidak tersedia" tiap ~2 detik saja.
			if (pollCount % 4 === 0 && (await this._isContentUnavailable())) {
				return { status: "unavailable" };
			}
			pollCount += 1;

			const button = await this._findShareButton();
			if (button) {
				const ariaDisabled = await button.getAttribute("aria-disabled").catch(() => null);
				if (ariaDisabled !== "true") return { status: "found", locator: button };
			}

			const elapsed = Date.now() - startedAt;
			if (elapsed - lastLogAt >= 5000) {
				lastLogAt = elapsed;
				this.logger.info(
					`Menunggu tombol Share dirender... (${Math.round(elapsed / 1000)}s/${Math.round(timeoutMs / 1000)}s)`,
				);
			}

			if (reloads < MAX_RELOADS && elapsed > RELOAD_AFTER_MS * (reloads + 1)) {
				reloads += 1;
				this.logger.warn(`Tombol Share masih belum ada. Reload halaman postingan (${reloads}/${MAX_RELOADS})...`);
				await this.page
					.reload({ waitUntil: "domcontentloaded", timeout: 30000 })
					.catch(() => {});
				await this.page
					.waitForSelector('div[role="main"]', { state: "visible", timeout: 15000 })
					.catch(() => {});
				await this._sleep(1500, 2500);
				scrollStep = 0;
				continue;
			}

			// Action bar kadang baru muncul setelah post yang panjang di-scroll.
			// Lakukan scroll bertahap, lalu balik ke atas kalau sudah mentok.
			if (scrollStep < 8) {
				await this.page.mouse.wheel(0, 450).catch(() => {});
				scrollStep += 1;
			} else {
				await this.page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
				scrollStep = 0;
			}

			await this._sleep(POLL_INTERVAL_MS, POLL_INTERVAL_MS + 250);
		}

		return { status: "timeout" };
	}

	_visibleShareMenu() {
		return this.page
			.locator('div[role="dialog"], div[role="menu"]')
			.filter({ visible: true })
			.filter({ hasText: SHARE_MENU_TEXT })
			// Dialog daftar grup punya search input; jangan disalahartikan sebagai menu Share.
			.filter({ hasNot: this.page.locator('input[type="search"], input[type="text"]') })
			.last();
	}

	/**
	 * Buka menu Share. Kalau klik pertama tidak membuka menu (biasanya karena
	 * tombol baru di-render ulang), klik sekali lagi dengan force.
	 *
	 * @param {import('playwright-core').Locator} shareButton
	 * @returns {Promise<import('playwright-core').Locator|null>}
	 */
	async _openShareMenu(shareButton) {
		let menu = await this._waitForLocator(() => this._visibleShareMenu(), 1500);
		if (menu) return menu;

		await this.engine.humanHover(shareButton).catch(() => {});
		await this._clickShareControl(shareButton);

		menu = await this._waitForLocator(() => this._visibleShareMenu(), 15000);
		if (menu) return menu;

		this.logger.warn("Menu Share belum terbuka. Mencoba klik ulang...");
		await this._clickShareControl(shareButton);
		return this._waitForLocator(() => this._visibleShareMenu(), 10000);
	}

	/**
	 * Pilih opsi "Bagikan ke grup" dari menu Share.
	 *
	 * @param {import('playwright-core').Locator} menu
	 * @returns {Promise<import('playwright-core').Locator|null>}
	 */
	async _findShareToGroupOption(menu) {
		return this._waitForLocator(() => {
			const candidates = menu
				.locator('[role="menuitem"], div[role="button"]')
				.filter({ visible: true })
				.filter({ hasText: SHARE_TO_GROUP_TEXT })
				.filter({ hasNotText: /create group|buat grup|your groups|grup anda/i });
			return candidates.first();
		}, 15000, 400);
	}

	async _waitForGroupDialog(timeoutMs = 30000) {
		// Wajib ada search input yang VISIBLE. Dialog share biasa punya input
		// tersembunyi (file/emoji), jadi filter input tanpa :visible bisa
		// salah mengenali dialog "Share now" sebagai daftar grup.
		let dialog = await this._waitForLocator(
			() =>
				this.page
					.locator('div[role="dialog"]')
					.filter({ visible: true })
					.filter({ has: this.page.locator("input:visible") })
					.filter({ hasText: /share to a group|bagikan ke grup|search for groups|cari grup/i })
					.last(),
			timeoutMs,
		);

		if (dialog) return dialog;

		// Fallback: beberapa varian UI tidak memakai search input di dialog grup.
		return this._waitForLocator(
			() =>
				this.page
					.locator('div[role="dialog"]')
					.filter({ visible: true })
					.filter({ hasText: /share to a group|bagikan ke grup/i })
					.last(),
			5000,
		);
	}

	/**
	 * Ketik keyword ke kotak pencarian grup kalau tersedia.
	 * Ini mempercepat dan membuat pemilihan grup lebih deterministik.
	 */
	async _typeGroupSearch(groupDialog, keyword) {
		const input = groupDialog
			.locator(
				'input[type="search"], input[aria-label*="Cari" i], input[aria-label*="Search" i], input[placeholder*="Cari" i], input[placeholder*="Search" i]',
			)
			.filter({ visible: true })
			.first();

		if ((await input.count().catch(() => 0)) === 0) return false;

		try {
			const currentValue = await input.inputValue({ timeout: 3000 }).catch(() => "");
			if (currentValue.trim().toLowerCase() === keyword.trim().toLowerCase()) return true;

			await input.click({ timeout: 3000 });
			try {
				await input.fill(keyword, { timeout: 5000 });
			} catch (_fillError) {
				await this.page.keyboard.insertText(keyword);
			}
			await this._sleep(1200, 1800);
			return true;
		} catch (error) {
			this.logger.warn(`Gagal mengetik pencarian grup: ${error.message}`);
			return false;
		}
	}

	/**
	 * Scroll daftar grup di dalam dialog tanpa hover (hover default bisa
	 * menunggu actionability 30 detik kalau dialog tertutup overlay).
	 *
	 * @param {import('playwright-core').Locator} groupDialog
	 * @param {number} delta
	 */
	async _scrollGroupList(groupDialog, delta = 600) {
		await groupDialog
			.evaluate((dialog, amount) => {
				const candidates = [dialog, ...dialog.querySelectorAll("div, ul, [role='list']")];
				const scroller = candidates.find((element) => {
					const style = getComputedStyle(element);
					const scrollable = /(auto|scroll)/.test(style.overflowY);
					return scrollable && element.scrollHeight > element.clientHeight + 40;
				});
				if (scroller) {
					scroller.scrollTop += amount;
				} else {
					dialog.scrollTop += amount;
				}
			}, delta)
			.catch(() => {});
	}

	/**
	 * Pilih grup berikutnya yang cocok dengan keyword dan belum pernah di-share.
	 *
	 * @param {import('playwright-core').Locator} groupDialog
	 * @param {string} keyword
	 * @param {Set<string>} postedGroupNames
	 * @returns {Promise<{ locator: import('playwright-core').Locator, name: string }|null>}
	 */
	async _selectNextGroup(groupDialog, keyword, postedGroupNames) {
		await this._typeGroupSearch(groupDialog, keyword).catch(() => false);

		const groupItems = groupDialog
			.locator('div[role="button"]')
			.filter({ visible: true })
			.filter({ hasText: /[a-zA-Z0-9]/ })
			.filter({ hasNotText: /melalui Messenger|via Messenger|^Kirim ke|Send to.*Messenger|Create group|Buat grup/i });

		const matchingGroups = groupItems.filter({
			hasText: new RegExp(escapeRegExp(keyword), "i"),
		});

		let scrollAttempts = 0;
		while (scrollAttempts < this.maxGroupScrollAttempts) {
			const result = await matchingGroups
				.evaluateAll((elements, postedArray) => {
					const posted = new Set(postedArray);
					const blocked = /melalui messenger|via messenger|^kirim ke|^create group$|^buat grup$/i;
					for (let index = 0; index < elements.length; index++) {
						const element = elements[index];
						let name = element.getAttribute("aria-label");
						if (!name) name = element.innerText || "";
						name = name.split("\n")[0].trim();
						if (!name || posted.has(name) || blocked.test(name)) continue;
						return { index, nameClean: name };
					}
					return null;
				}, Array.from(postedGroupNames))
				.catch(() => null);

			if (result) {
				postedGroupNames.add(result.nameClean);
				return {
					locator: matchingGroups.nth(result.index),
					name: result.nameClean,
				};
			}

			await this._scrollGroupList(groupDialog, 600);
			await this._sleep(300, 500);
			scrollAttempts += 1;
		}

		return null;
	}

	/**
	 * Cari dialog composer share grup yang benar.
	 *
	 * Facebook membuka dialog "Create post" (bukan dialog post sumber) dengan
	 * textbox caption. Dialog post sumber juga punya contenteditable untuk
	 * komentar, jadi tidak boleh asal ambil dialog terakhir.
	 *
	 * @returns {Promise<import('playwright-core').Locator|null>}
	 */
	async _findGroupComposer() {
		const captionBox = this.page
			.locator(
				'div[role="textbox"][contenteditable="true"][aria-label*="Create a" i], div[role="textbox"][contenteditable="true"][aria-label*="Buat postingan" i], div[role="textbox"][contenteditable="true"][aria-label*="Say something" i], div[role="textbox"][contenteditable="true"][aria-label*="Tulis sesuatu" i], div[role="textbox"][contenteditable="true"][aria-label*="Apa yang Anda pikirkan" i], div[role="textbox"][contenteditable="true"][aria-label*="Tulis keterangan" i]',
			)
			.filter({ visible: true });

		// Locator live berbasis atribut stabil. Jangan simpan element handle /
		// index dialog karena React Facebook sering mengganti node dialog.
		const composer = this.page
			.locator('div[role="dialog"]')
			.filter({ visible: true })
			.filter({ has: captionBox })
			.filter({ hasText: /create post|buat postingan|public group|grup publik/i })
			.first();

		if ((await composer.count().catch(() => 0)) === 0) return null;
		return (await composer.isVisible().catch(() => false)) ? composer : null;
	}

	/**
	 * Setelah grup dipilih, Facebook membuka composer "Create post".
	 * Tunggu dialog itu, bukan dialog post sumber.
	 */
	async _waitForGroupComposer(timeoutMs = 20000) {
		const deadline = Date.now() + timeoutMs;
		while (Date.now() < deadline) {
			const composer = await this._findGroupComposer().catch(() => null);
			if (composer) return composer;
			await this._sleep(500, 750);
		}
		return null;
	}

	async _fillCaption(composer, caption) {
		if (!caption) return;
		const captionInput = composer
			.locator(
				'div[role="textbox"][contenteditable="true"][aria-label*="Create a" i], div[role="textbox"][contenteditable="true"][aria-label*="Buat postingan" i], div[role="textbox"][contenteditable="true"][aria-label*="Say something" i], div[role="textbox"][contenteditable="true"][aria-label*="Tulis sesuatu" i], div[role="textbox"][contenteditable="true"][aria-label*="Apa yang Anda pikirkan" i], div[role="textbox"][contenteditable="true"][aria-label*="Tulis keterangan" i]',
			)
			.filter({ visible: true })
			.first();

		if ((await captionInput.count().catch(() => 0)) === 0) {
			this.logger.warn("Kotak caption grup tidak muncul. Share tetap dilanjutkan tanpa caption.");
			return;
		}

		const ready = await captionInput
			.waitFor({ state: "visible", timeout: 10000 })
			.then(() => true)
			.catch(() => false);
		if (!ready) {
			this.logger.warn("Kotak caption grup tidak muncul. Share tetap dilanjutkan tanpa caption.");
			return;
		}

		await this._safeClick(captionInput, 3000);
		await this.page.keyboard.insertText(caption).catch(() => {});
		await this._sleep(300, 600);
	}

	/**
	 * Baca hasil submit setelah composer tertutup.
	 * Facebook kadang menutup composer walaupun post masih menunggu approval
	 * admin grup atau justru gagal. Jangan langsung anggap sukses.
	 *
	 * @param {number} timeoutMs
	 * @returns {Promise<true|"pending"|"failed">}
	 */
	async _readSubmitOutcome(timeoutMs = 4000) {
		const deadline = Date.now() + timeoutMs;
		while (Date.now() < deadline) {
			const bodyText = await this.page
				.locator("body")
				.innerText({ timeout: 2000 })
				.catch(() => "");
			if (PENDING_APPROVAL_TEXT.test(bodyText)) return "pending";
			if (SUBMIT_ERROR_TEXT.test(bodyText)) return "failed";
			await this._sleep(300, 450);
		}
		return true;
	}

	/**
	 * Klik tombol Kirim/Post dan tunggu composer benar-benar tertutup.
	 * Jangan menganggap sukses hanya karena tombol sempat disabled.
	 *
	 * @param {import('playwright-core').Locator} composer
	 * @returns {Promise<true|"pending"|"failed">}
	 */
	async _submitGroupPost(composer) {
		const submitButton = composer
			.locator(
				'div[role="button"][aria-label="Post" i], div[role="button"][aria-label="Posting" i], div[role="button"][aria-label="Publish" i], div[role="button"][aria-label="Kirim" i], div[role="button"][aria-label="Bagikan" i], div[role="button"][aria-label="Share" i]',
			)
			.filter({ visible: true })
			.last();

		const ready = await submitButton
			.waitFor({ state: "visible", timeout: 20000 })
			.then(() => true)
			.catch(() => false);
		if (!ready) {
			this.logger.warn("Tombol Kirim/Post di composer grup tidak ditemukan.");
			return "failed";
		}

		// Tunggu tombol tidak disabled (Facebook masih memproses preview/gambar).
		await this.engine
			.waitForCondition(async () => {
				const ariaDisabled = await submitButton.getAttribute("aria-disabled").catch(() => null);
				return ariaDisabled !== "true";
			}, 15000, 300)
			.catch(() => {});

		const deadline = Date.now() + 40000;
		while (Date.now() < deadline) {
			const dialogVisible = await composer.isVisible().catch(() => false);
			if (!dialogVisible) {
				await this._sleep(500, 900);
				return this._readSubmitOutcome();
			}

			const buttonVisible = await submitButton.isVisible().catch(() => false);
			if (!buttonVisible) {
				// Composer berubah jadi layar konfirmasi / sudah tertutup.
				await composer.waitFor({ state: "hidden", timeout: 10000 }).catch(() => {});
				return this._readSubmitOutcome();
			}

			await submitButton.evaluate((node) => node.click()).catch(() => {});
			await this._sleep(1000, 1300);
		}

		this.logger.warn("Composer grup masih terbuka setelah 40s. Dianggap gagal.");
		return "failed";
	}

	/**
	 * Identitas unik postingan dari URL, dipakai untuk memastikan halaman
	 * benar-benar berada di postingan sumber (bukan postingan grup).
	 *
	 * @param {string} url
	 * @returns {string|null}
	 */
	_postIdentity(url) {
		try {
			const parsed = new URL(url);
			const posts = parsed.pathname.match(/\/posts\/([^/?#]+)/i);
			if (posts) return posts[1];

			const storyId = parsed.searchParams.get("story_fbid");
			if (storyId) return storyId;
			const photoId = parsed.searchParams.get("fbid");
			if (photoId) return photoId;

			return parsed.pathname.replace(/\/+$/, "") || null;
		} catch {
			return null;
		}
	}

	/**
	 * Pastikan halaman sedang berada di postingan sumber.
	 * Setelah share ke satu grup, Facebook kadang membawa halaman ke grup;
	 * sebelum share berikutnya kita harus kembali ke postingan utama.
	 *
	 * @param {string} postUrl
	 */
	async _ensureOnPost(postUrl) {
		if (!postUrl?.startsWith("http")) return;
		const currentUrl = this.page.url();
		const expectedKey = this._postIdentity(postUrl);
		const onGroupPage = currentUrl.includes("/groups/");
		const alreadyOnPost = !onGroupPage && (
			expectedKey
				? currentUrl.includes(expectedKey)
				: currentUrl.includes("/share/") ||
					currentUrl.includes("/posts/") ||
					currentUrl.includes("/photo") ||
					currentUrl.includes("/photos/") ||
					currentUrl.includes("pfbid") ||
					currentUrl.includes("story_fbid") ||
					currentUrl.includes("permalink.php")
		);
		if (alreadyOnPost) return;

		this.logger.info("Kembali ke halaman postingan utama sebelum share grup berikutnya...");
		await this.engine.navigateAndStabilize(postUrl);
		await this.page
			.locator('div[role="main"]')
			.first()
			.waitFor({ state: "visible", timeout: 20000 })
			.catch(() => {});
	}

	/**
	 * Buka share menu, klik opsi grup, lalu tunggu group picker.
	 * Retry sekali kalau klik pertama tidak membuka picker (UI Facebook
	 * kadang masih animasi / render ulang tepat saat diklik).
	 *
	 * @param {import('playwright-core').Locator} shareButton
	 * @param {number} timeoutMs
	 * @param {string|null} postUrl
	 * @returns {Promise<import('playwright-core').Locator|null>}
	 */
	async _openGroupPicker(shareButton, timeoutMs = 30000, postUrl = null) {
		let menu = await this._openShareMenu(shareButton);
		if (!menu) return null;

		let option = await this._findShareToGroupOption(menu);
		if (!option) return null;

		await this._clickShareControl(option);
		let dialog = await this._waitForGroupDialog(timeoutMs);
		if (dialog) return dialog;

		this.logger.warn("Group picker belum terbuka. Retry sekali dari menu Share...");
		await this.page.keyboard.press("Escape").catch(() => {});
		await this._sleep(700, 1000);

		if (postUrl) {
			await this._ensureOnPost(postUrl);
		}

		const freshButton = await this._waitForShareButton(30000);
		if (!freshButton.locator) return null;

		menu = await this._openShareMenu(freshButton.locator);
		if (!menu) return null;
		option = await this._findShareToGroupOption(menu);
		if (!option) return null;

		await this._clickShareControl(option);
		return this._waitForGroupDialog(Math.max(15000, timeoutMs));
	}

	/**
	 * @param {string} postUrl
	 * @param {string|Array} targetGroups - Keyword string or array of group names
	 * @param {number} maxPerRun
	 * @param {string} caption
	 */
	async shareToGroups(postUrl, targetGroups, maxPerRun = 50, caption = "") {
		const results = [];

		try {
			if (postUrl?.startsWith("http")) {
				await this.engine.navigateAndStabilize(postUrl);
			} else {
				await this.page.evaluate(() => window.scrollTo(0, 0));
			}

			// Kalau URL tidak diberikan, kunci URL postingan yang sedang terbuka.
			// Setelah share ke grup, halaman bisa berpindah; tanpa kunci ini bot
			// bisa mengambil tombol Share dari halaman grup yang salah.
			const currentUrl = this.page.url();
			const effectivePostUrl =
				postUrl?.startsWith("http") && isFacebookPostUrl(postUrl)
					? postUrl
					: isFacebookPostUrl(currentUrl)
						? currentUrl
						: null;

			// Clean and process input group keywords/names
			const groupNames = Array.isArray(targetGroups)
				? targetGroups
				: targetGroups
						.split(",")
						.map((s) => s.trim())
						.filter((s) => s);

			if (groupNames.length === 0) {
				this.logger.warn("Tidak ada target grup/keyword.");
				return [];
			}

			let sharedCount = 0;
			const postedGroupNames = new Set();

			for (const kw of groupNames) {
				if (sharedCount >= maxPerRun) break;

				this.logger.info(`Mulai membagikan ke grup dengan kata kunci: '${kw}'`);

				while (sharedCount < maxPerRun) {
					if (effectivePostUrl) {
						await this._ensureOnPost(effectivePostUrl);
					}

					if (await this._isContentUnavailable()) {
						this.logger.error("Kendala: Postingan utama bersifat Privat atau sudah dihapus. Share dibatalkan.");
						results.push({ status: "failed", error: "Master post is private / content not available" });
						return results;
					}

					// 1. Tunggu tombol Share benar-benar siap (bisa 10-60 detik di koneksi lambat).
					const ready = await this._waitForShareButton();
					if (ready.status === "unavailable") {
						this.logger.error("Kendala: Postingan utama bersifat Privat atau sudah dihapus. Share dibatalkan.");
						results.push({ status: "failed", error: "Master post is private / content not available" });
						return results;
					}
					if (ready.status === "closed") {
						results.push({ status: "failed", error: "Browser page closed" });
						return results;
					}
					if (!ready.locator) {
						this.logger.error("Kendala: Tombol Share tidak ditemukan setelah menunggu render selesai.");
						break;
					}

					// 2-3. Buka menu Share, pilih "Bagikan ke grup", tunggu group picker.
					const groupDialog = await this._openGroupPicker(
						ready.locator,
						30000,
						effectivePostUrl,
					);
					if (!groupDialog) {
						this.logger.error("Kendala: Jendela daftar grup gagal dimuat oleh Facebook.");
						await this.page.keyboard.press("Escape").catch(() => {});
						break;
					}

					// 4. Pilih grup yang cocok dan belum pernah di-share.
					const selection = await this._selectNextGroup(groupDialog, kw, postedGroupNames);
					if (!selection) {
						this.logger.info(`Selesai: Semua grup yang mengandung kata '${kw}' sudah berhasil di-share.`);
						await this.page.keyboard.press("Escape").catch(() => {});
						break;
					}

					await this._clickShareControl(selection.locator);

					// 5. Tunggu composer grup, isi caption, lalu submit.
					const composer = await this._waitForGroupComposer();
					if (!composer) {
						this.logger.warn(`GAGAL: Composer grup '${selection.name}' tidak muncul. Melewati grup ini.`);
						results.push({ group: selection.name, status: "failed", error: "Composer not found" });
						await this.page.keyboard.press("Escape").catch(() => {});
						continue;
					}

					if (caption) await this._fillCaption(composer, caption);

					const submitStatus = await this._submitGroupPost(composer);
					if (submitStatus === "pending") {
						sharedCount += 1;
						this.logger.success(
							`TERKIRIM: Share ke grup '${selection.name}' menunggu persetujuan admin [${sharedCount}/${maxPerRun}]`,
						);
						results.push({ group: selection.name, status: "pending" });
					} else if (submitStatus === true) {
						// Cek restriksi FB setelah posting
						const postRestriction = await this.checkRestriction();
						if (postRestriction) {
							this.logger.error(`BLOKIR: Akun terkena limit/pembatasan dari Facebook (${postRestriction}). Berhenti membagikan.`);
							results.push({ status: "accountRestricted", error: postRestriction });
							return results;
						}

						sharedCount += 1;
						this.logger.success(`SUKSES: Membagikan ke grup '${selection.name}' [${sharedCount}/${maxPerRun}]`);
						results.push({ group: selection.name, status: "shared" });
					} else {
						const postRestriction = await this.checkRestriction();
						if (postRestriction) {
							this.logger.error(`BLOKIR: Akun terkena limit/pembatasan dari Facebook (${postRestriction}). Berhenti membagikan.`);
							results.push({ status: "accountRestricted", error: postRestriction });
							return results;
						}

						this.logger.warn(`GAGAL: Tidak bisa mengeklik tombol Post di grup '${selection.name}'. Melewati grup ini.`);
						results.push({ group: selection.name, status: "failed", error: "Submit failed" });
						await this.page.keyboard.press("Escape").catch(() => {});
					}
				}
			}
		} catch (err) {
			this.logger.error("Kesalahan selama proses pembagian", err);
			results.push({ status: "failed", error: err.message });
		}

		return results;
	}

	async checkRestriction() {
		const result = await this.page.evaluate((indicators) => {
			const bodyText = (document.body.innerText || "").toLowerCase();
			for (const s of indicators) {
				if (bodyText.includes(s.toLowerCase())) return s;
			}
			return null;
		}, SELECTORS.RESTRICTION_INDICATORS);

		return result;
	}
}

module.exports = ShareService;

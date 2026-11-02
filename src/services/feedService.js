const Logger = require("../utils/logger");
const InteractionEngine = require("../core/interactionEngine");
const PostUrlResolver = require("./postUrlResolver");
const { cleanFacebookPostUrl, isFacebookPostUrl } = require("../utils/facebookPostUrl");

class FeedService {
	constructor(page, accountName = "FEED") {
		this.page = page;
		this.engine = new InteractionEngine(page, accountName);
		this.logger = new Logger(accountName);
		this.postResolver = new PostUrlResolver(page, accountName);
	}

	async postToFeed(content) {
		try {
			this.logger.info("Memulai posting ke Feed/Timeline...");

			await this.engine.navigateAndStabilize("https://www.facebook.com/me");

			// Kriteria Cepat & Aman untuk Kotak Posting (Support Bilingual 100%)
			const composerSelectors = [
				'[aria-label="Apa yang Anda pikirkan sekarang?" i]',
				'[aria-label="What\'s on your mind?" i]',
				'[aria-label*="Apa yang Anda pikirkan" i]',
				'[aria-label*="What\'s on your mind" i]',
				'div[role="button"]:has-text("What\'s on your mind")',
				'div[role="button"]:has-text("Apa yang Anda pikirkan")',
				'div[role="button"]:has-text("Create a post")',
				'div[role="button"]:has-text("Buat postingan")'
			];

			let composerTrigger = this.page.locator(composerSelectors.join(", ")).filter({ visible: true }).first();

			this.logger.method("TRY", "feed.composer.trigger", "selector=COMPOSER_SELECTORS");
			let triggerFound = await composerTrigger.waitFor({ state: "visible", timeout: 8000 }).then(() => true).catch(() => false);
			
			if (!triggerFound) {
				this.logger.warn("Kotak posting tidak langsung ditemukan. Mencoba me-refresh halaman (F5)...");
				await this.page.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
				await this.engine.delay(3000);
				
				composerTrigger = this.page.locator(composerSelectors.join(", ")).filter({ visible: true }).first();
				triggerFound = await composerTrigger.waitFor({ state: "visible", timeout: 8000 }).then(() => true).catch(() => false);
			}

			if (!triggerFound) {
				this.logger.method("FAIL", "feed.composer.trigger");
				throw new Error("Kotak posting benar-benar tidak ditemukan (layout Facebook tidak dikenali).");
			} else {
				await composerTrigger.click();
			}
			this.logger.method("SUCCESS", "feed.composer.trigger");

			// Pastikan dialog composer "Create post" sudah terbuka & terlihat
			let composerDialog = this.page.locator('div[role="dialog"]').filter({ visible: true }).last();
			
			// Proteksi ekstra: pastikan dialog ini benar-benar memiliki textbox
			if (!await composerDialog.locator('div[role="textbox"]').isVisible().catch(() => false)) {
				composerDialog = this.page.locator('div[role="dialog"]')
					.filter({ has: this.page.locator('div[role="textbox"]') })
					.filter({ visible: true })
					.first();
			}

			await composerDialog.waitFor({ state: "visible", timeout: 10000 }).catch(() => {});


			// Handle Audience Review Popup jika tiba-tiba muncul dan menutupi layar
			try {
				const audienceReviewBtn = composerDialog.locator('div[role="button"]:has-text("Continue"), div[role="button"]:has-text("Lanjutkan")').first();
				if (await audienceReviewBtn.isVisible().catch(() => false)) {
					this.logger.info("Menangani popup Audience Review...");
					await audienceReviewBtn.click({ force: true }).catch(() => {});
					await this.engine.delay(800, 1000);
					const saveAudienceBtn = this.page.locator('div[role="button"]:has-text("Done"), div[role="button"]:has-text("Selesai"), div[role="button"]:has-text("Simpan"), div[role="button"]:has-text("Save")').first();
					if (await saveAudienceBtn.isVisible().catch(() => false)) {
						await saveAudienceBtn.click({ force: true }).catch(() => {});
						await this.engine.delay(1000, 1500);
					}
				}
			} catch (e) {
				// Abaikan jika error
			}

			// 1. Eksekusi Input Deskripsi & Upload Foto secara PARALEL (Promise.all)
			const parallelTasks = [];

			if (content.text) {
				parallelTasks.push(this._pasteDescriptionToComposer(composerDialog, content.text));
			}

			if (content.photos && content.photos.length > 0) {
				parallelTasks.push(this.uploadMedia(content.photos));
			}

			this.logger.info("Menunggu tugas paste text dan upload selesai...");
			await Promise.all(parallelTasks);
			this.logger.info("Tugas paralel selesai.");

			// 2. Klik tombol Post di dalam modal composer
			this.logger.info("Menunggu Facebook selesai memproses konten...");
			this.logger.method("TRY", "feed.publish.onPoint", "battering-ram-global");

			// Gunakan locator GLOBAL (Tidak terikat pada composerDialog yang bisa berubah jika ada tooltip/popup)
			const postBtnLocator = this.page
				.locator('div[role="button"][aria-label="Kirim" i], div[role="button"][aria-label="Post" i], div[role="button"][aria-label="Posting" i], div[role="button"][aria-label="Publish" i]')
				.filter({ visible: true })
				.last();

			// Snapshot link yang sudah ada SEBELUM publish.
			// Dipakai resolver untuk membedakan postingan baru vs postingan lama,
			// terutama untuk postingan foto tanpa teks.
			const beforeLinks = await this.postResolver.snapshotPostLinks();
			this.logger.info(`Snapshot timeline: ${beforeLinks.length} link postingan lama dikenali.`);

			// 1. Tunggu Tombol Post Aktif (tidak ada aria-disabled="true" atau disabled)
			this.logger.info("Menunggu tombol Post aktif (media & teks selesai diproses Facebook)...");
			const isPostBtnActive = await this.engine.waitForCondition(async () => {
				if (!await postBtnLocator.isVisible().catch(() => false)) return false;
				const ariaDisabled = await postBtnLocator.getAttribute("aria-disabled").catch(() => null);
				const disabled = await postBtnLocator.getAttribute("disabled").catch(() => null);
				return ariaDisabled !== "true" && disabled !== "true" && disabled !== "";
			}, 20000, 200);

			if (!isPostBtnActive) {
				this.logger.method("FAIL", "feed.publish.btnActive", "Tombol Post masih disabled");
				throw new Error("Tombol Post tidak aktif (media atau teks gagal diproses Facebook).");
			}

			let modalClosed = false;
			let bashCount = 0;

			// 2. Kombinasi Klik Playwright Nyata + Pointer Events
			while (!modalClosed && bashCount < 20) {
				if (await postBtnLocator.count().catch(() => 0) > 0) {
					// Dispatch pointerdown & pointerup terpercaya
					await postBtnLocator.evaluate((node) => {
						node.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "mouse" }));
						node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
						node.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "mouse" }));
						node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true }));
					}).catch(() => {});

					// Playwright real click
					await postBtnLocator.click({ force: true }).catch(() => {});
				}

				await this.engine.delay(800, 1200);

				// Periksa apakah modal composer / tombol post sudah hilang
				const isBtnVisible = await postBtnLocator.isVisible().catch(() => false);
				const isDialogVisible = await composerDialog.isVisible().catch(() => false);
				if (!isBtnVisible && !isDialogVisible) {
					modalClosed = true;
					break;
				}
				bashCount++;
			}

			// 3. Validasi Sukses Sebelum Melanjutkan / Reload
			if (!modalClosed) {
				this.logger.method("FAIL", "feed.publish.modalNotClosed");
				throw new Error("Gagal memosting: Modal composer masih terbuka dan tidak terkirim.");
			}

			this.logger.method("SUCCESS", "feed.publish.onPoint");
			this.logger.success(`Berhasil memosting ke Feed! (Modal tertutup di ketukan ke-${bashCount})`);

			// Pastikan modal composer benar-benar hilang dari DOM
			await composerDialog.waitFor({ state: "hidden", timeout: 8000 }).catch(() => {});
			this.logger.info("Proses memosting selesai.");
			
			this.logger.info("Mencari permalink postingan yang baru dibuat (berdasarkan isi postingan)...");
			this.logger.method("TRY", "feed.postUrl.resolve", "metode=fingerprint+permalink");

			let postUrl = await this.postResolver.resolve({
				text: content.text || "",
				photosCount: content.photos?.length || 0,
				beforeLinks,
			});

			// Kalau resolver gagal tetapi halaman sekarang sudah berupa permalink
			// (misalnya Facebook redirect ke halaman post), pakai URL itu.
			if (!postUrl && isFacebookPostUrl(this.page.url())) {
				postUrl = cleanFacebookPostUrl(this.page.url());
				if (postUrl) this.logger.info(`Memakai URL halaman aktif sebagai permalink: ${postUrl}`);
			}

			if (postUrl) {
				this.logger.method("SUCCESS", "feed.postUrl.resolve", `url=${postUrl}`);
				this.logger.success(`Link postingan baru tersimpan: ${postUrl}`);
			} else {
				this.logger.method("SKIP", "feed.postUrl.persistable", "link tidak didapat; viral share akan memakai halaman aktif bila tersedia");
			}
			return { success: true, postUrl };
		} catch (err) {
			this.logger.error("Gagal posting ke Feed", err);
			throw err;
		}
	}

	/**
	 * Kompatibilitas lama: ambil link dari artikel teratas lewat menu Salin Tautan.
	 * Alur utama postToFeed sekarang memakai PostUrlResolver.resolve().
	 *
	 * @returns {Promise<string|null>}
	 */
	async getPostUrlFromClipboard() {
		return this.postResolver.copyLinkFromLatestArticle();
	}

	cleanPostUrl(urlStr) {
		return cleanFacebookPostUrl(urlStr);
	}

	async uploadMedia(photos) {
		this.logger.info(
			`Mengunggah ${photos.length} foto ke Feed secara silent...`,
		);
		const absolutePaths = this.engine.resolvePhotoPaths(photos);

		if (absolutePaths.length === 0) {
			this.logger.warn("Tidak ada foto valid untuk diunggah.");
			return;
		}

		const fileInput = this.page
			.locator('div[role="dialog"] input[type="file"]')
			.first();
		this.logger.method("TRY", "feed.media.inputFiles", `count=${absolutePaths.length}`);
		await fileInput.setInputFiles(absolutePaths);
		this.logger.method("SUCCESS", "feed.media.inputFiles", `count=${absolutePaths.length}`);
		this.logger.info("File berhasil disuntikkan ke input.");

		// Karena kita sekarang sudah pakai Sistem Pelotot (100ms polling) pada tombol Post, 
		// kita tidak perlu lagi menebak-nebak dan menunggu elemen preview (yang sering bikin delay 5 detik).
		await this.engine.delay(300);
	}

	async _pasteDescriptionToComposer(composerDialog, text) {
		let textBox = composerDialog
			.locator('div[role="textbox"]')
			.first();
		
		this.logger.method("TRY", "feed.composer.textbox", "selector=dialog-lexical-parallel");
		if (await textBox.waitFor({ state: "visible", timeout: 15000 }).then(() => true).catch(() => false)) {
			let textLength = 0;
			let pasteAttempts = 0;

			while (textLength === 0 && pasteAttempts < 3) {
				// Target inner <p> if it exists (Lexical structure)
				const innerP = textBox.locator('p').first();
				if (await innerP.isVisible().catch(() => false)) {
					await innerP.click({ force: true }).catch(() => {});
				} else {
					await textBox.click({ force: true }).catch(() => {});
				}
				await textBox.focus().catch(() => {});

				// Tembakkan native DOM Paste Event
				await textBox.evaluate((el, txt) => {
					const dataTransfer = new DataTransfer();
					dataTransfer.setData('text/plain', txt);
					const pasteEvent = new ClipboardEvent('paste', {
						clipboardData: dataTransfer,
						bubbles: true,
						cancelable: true,
					});
					el.dispatchEvent(pasteEvent);
				}, text).catch(() => {});
				
				await this.engine.delay(300);
				textLength = await textBox.evaluate((el) => (el.innerText || "").trim().length).catch(() => 0);

				if (textLength === 0) {
					this.logger.warn(`Paste attempt ${pasteAttempts + 1} gagal, mencoba fallback keyboard.insertText...`);
					await this.page.keyboard.insertText(text);
					await this.engine.delay(300);
					textLength = await textBox.evaluate((el) => (el.innerText || "").trim().length).catch(() => 0);
				}

				pasteAttempts++;
			}

			if (textLength > 0) {
				this.logger.method("SUCCESS", "feed.composer.textbox", "method=parallel-copy-paste-robust");
			} else {
				this.logger.method("FAIL", "feed.composer.textbox", "Gagal mengisi deskripsi setelah 3 percobaan");
			}
		} else {
			this.logger.method("FAIL", "feed.composer.textbox", "dialog textbox tidak terlihat");
		}
	}
}

module.exports = FeedService;

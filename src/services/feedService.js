const Logger = require("../utils/logger");
const InteractionEngine = require("../core/interactionEngine");
const PostUrlResolver = require("./postUrlResolver");
const { cleanFacebookPostUrl } = require("../utils/facebookPostUrl");

class FeedService {
  constructor(page, accountName = "FEED") {
    this.page = page;
    this.engine = new InteractionEngine(page, accountName);
    this.logger = new Logger(accountName);
    this.postResolver = new PostUrlResolver(page, accountName);
  }

  async postToFeed(content, options = {}) {
    if (typeof options.beforePublish !== "function") {
      /** @type {Error & { code?: string }} */
      const error = new Error(
        "Callback reservasi Feed (beforePublish) wajib disediakan sebelum publish.",
      );
      error.code = "FEED_RESERVATION_REQUIRED";
      throw error;
    }
    try {
      this.logger.info("Memulai posting ke Feed/Timeline...");

      await this.engine.navigateAndStabilize("https://www.facebook.com/me");

      // Label composer berbeda antara Facebook bahasa Indonesia dan Inggris.
      const composerSelectors = [
        '[aria-label="Apa yang Anda pikirkan sekarang?" i]',
        '[aria-label="What\'s on your mind?" i]',
        '[aria-label*="Apa yang Anda pikirkan" i]',
        '[aria-label*="What\'s on your mind" i]',
        'div[role="button"]:has-text("What\'s on your mind")',
        'div[role="button"]:has-text("Apa yang Anda pikirkan")',
        'div[role="button"]:has-text("Create a post")',
        'div[role="button"]:has-text("Buat postingan")',
      ];

      const composerTrigger = this.page
        .locator(composerSelectors.join(", "))
        .filter({ visible: true })
        .first();

      this.logger.method("TRY", "feed.composer.trigger", "selector=COMPOSER_SELECTORS");
      const triggerFound = await composerTrigger
        .waitFor({ state: "visible", timeout: 8000 })
        .then(() => true)
        .catch(() => false);

      if (!triggerFound) {
        this.logger.method("FAIL", "feed.composer.trigger");
        throw new Error(
          "Kotak posting tidak ditemukan (layout Facebook tidak dikenali atau belum siap).",
        );
      } else {
        await composerTrigger.click();
      }
      this.logger.method("SUCCESS", "feed.composer.trigger");

      // Gunakan dialog terlihat yang berisi textbox composer.
      const composerDialog = this.page
        .locator('div[role="dialog"]')
        .filter({ has: this.page.locator('div[role="textbox"]') })
        .filter({ visible: true })
        .last();

      await composerDialog.waitFor({ state: "visible", timeout: 10000 }).catch(() => {});

      // Handle Audience Review Popup jika tiba-tiba muncul dan menutupi layar
      try {
        const audienceReviewBtn = composerDialog
          .locator(
            'div[role="button"]:has-text("Continue"), div[role="button"]:has-text("Lanjutkan")',
          )
          .first();
        if (await audienceReviewBtn.isVisible().catch(() => false)) {
          this.logger.info("Menangani popup Audience Review...");
          await audienceReviewBtn.click({ force: true }).catch(() => {});
          await this.engine.delay(800, 1000);
          const saveAudienceBtn = this.page
            .locator(
              'div[role="button"]:has-text("Done"), div[role="button"]:has-text("Selesai"), div[role="button"]:has-text("Simpan"), div[role="button"]:has-text("Save")',
            )
            .first();
          if (await saveAudienceBtn.isVisible().catch(() => false)) {
            await saveAudienceBtn.click({ force: true }).catch(() => {});
            await this.engine.delay(1000, 1500);
          }
        }
      } catch (e) {
        // Abaikan jika error
      }

      // Paste deskripsi dan upload foto dapat berjalan bersamaan.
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

      // Siapkan tombol Post di dalam modal composer.
      this.logger.info("Menunggu Facebook selesai memproses konten...");
      this.logger.method("TRY", "feed.publish.onPoint", "single-click");

      // Tombol harus berasal dari composer Feed, bukan tombol Post lain di belakang dialog.
      const postBtnLocator = composerDialog
        .locator(
          'div[role="button"][aria-label="Kirim" i], div[role="button"][aria-label="Post" i], div[role="button"][aria-label="Posting" i], div[role="button"][aria-label="Publish" i]',
        )
        .filter({ visible: true })
        .last();

      // Snapshot link lama untuk mencegah permalink lama dianggap sebagai master baru.
      const beforeLinks = await this.postResolver.snapshotPostLinks();
      this.logger.info(`Snapshot timeline: ${beforeLinks.length} link postingan lama dikenali.`);

      // Tunggu tombol Post aktif sebelum membuat reservasi.
      this.logger.info("Menunggu tombol Post aktif (media & teks selesai diproses Facebook)...");
      const isPostBtnActive = await this.engine.waitForCondition(
        async () => {
          if (!(await postBtnLocator.isVisible().catch(() => false))) return false;
          const ariaDisabled = await postBtnLocator.getAttribute("aria-disabled").catch(() => null);
          const disabled = await postBtnLocator.getAttribute("disabled").catch(() => null);
          return ariaDisabled !== "true" && disabled !== "true" && disabled !== "";
        },
        20000,
        200,
      );

      if (!isPostBtnActive) {
        this.logger.method("FAIL", "feed.publish.btnActive", "Tombol Post masih disabled");
        throw new Error("Tombol Post tidak aktif (media atau teks gagal diproses Facebook).");
      }

      // Satu klik; reservasi persisten dilakukan tepat sebelum tindakan publik.
      const publishStartedAt = await this._publishOnce(
        composerDialog,
        postBtnLocator,
        options.beforePublish,
      );
      this.logger.info("Composer Feed tertutup; permalink masih perlu diverifikasi.");

      this.logger.info(
        "Mencari permalink postingan yang baru dibuat (berdasarkan isi postingan)...",
      );
      this.logger.method("TRY", "feed.postUrl.resolve", "metode=fingerprint+permalink");

      let postUrl = await this.postResolver.resolve({
        text: content.text || "",
        photosCount: content.photos?.length || 0,
        beforeLinks,
        publishStartedAt,
        expectedActor: options.expectedActor || "",
      });

      if (postUrl) {
        this.logger.method("SUCCESS", "feed.postUrl.resolve", `url=${postUrl}`);
        this.logger.success(`Link postingan baru tersimpan: ${postUrl}`);
      } else {
        this.logger.method(
          "SKIP",
          "feed.postUrl.persistable",
          "link tidak dapat dipastikan; viral share berhenti tanpa memakai URL halaman aktif",
        );
      }
      return { success: true, postUrl };
    } catch (err) {
      this.logger.error("Gagal posting ke Feed", err);
      throw err;
    }
  }

  async _publishOnce(composer, button, beforePublish) {
    if (typeof beforePublish !== "function") {
      /** @type {Error & { code?: string }} */
      const error = new Error(
        "Callback reservasi Feed (beforePublish) wajib disediakan sebelum publish.",
      );
      error.code = "FEED_RESERVATION_REQUIRED";
      throw error;
    }
    if (!(await beforePublish())) {
      /** @type {Error & { code?: string }} */
      const error = new Error("Percobaan master Feed sebelumnya belum terverifikasi.");
      error.code = "MASTER_FEED_PENDING";
      throw error;
    }
    const publishStartedAt = Date.now();
    try {
      await button.click({ timeout: 10000 });
      await composer.waitFor({ state: "hidden", timeout: 40000 });
      return publishStartedAt;
    } catch (cause) {
      /** @type {Error & { code?: string, cause?: unknown }} */
      const error = new Error("Hasil publish Feed belum terverifikasi; tidak akan diklik ulang.");
      error.code = "FEED_PUBLISH_UNCERTAIN";
      error.cause = cause;
      throw error;
    }
  }

  cleanPostUrl(urlStr) {
    return cleanFacebookPostUrl(urlStr);
  }

  async uploadMedia(photos) {
    const declared = Array.isArray(photos) ? photos : photos ? [photos] : [];
    if (declared.length === 0) return;

    this.logger.info(`Mengunggah ${declared.length} foto ke Feed secara silent...`);
    const absolutePaths = this.engine.resolvePhotoPaths(declared);

    if (absolutePaths.length !== declared.length) {
      throw new Error(
        `Foto Feed tidak lengkap (${absolutePaths.length}/${declared.length} valid); publish teks-saja diblokir.`,
      );
    }

    const fileInput = this.page.locator('div[role="dialog"] input[type="file"]').first();
    this.logger.method("TRY", "feed.media.inputFiles", `count=${absolutePaths.length}`);
    await fileInput.setInputFiles(absolutePaths);
    this.logger.method("SUCCESS", "feed.media.inputFiles", `count=${absolutePaths.length}`);
    this.logger.info("File berhasil disuntikkan ke input.");
  }

  async _pasteDescriptionToComposer(composerDialog, text) {
    const textBox = composerDialog.locator('div[role="textbox"]').first();
    this.logger.method("TRY", "feed.composer.textbox", "metode=paste-sekali");
    await textBox.waitFor({ state: "visible", timeout: 15000 });
    await textBox.click();
    await textBox.focus();

    // Satu paste; jangan mengisi ulang jika hasilnya kosong atau terpotong.
    await textBox.evaluate((el, value) => {
      const data = new DataTransfer();
      data.setData("text/plain", value);
      el.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, text);
    const matches = await this.engine.waitForCondition(
      async () => (await textBox.innerText()) === text,
      5000,
      100,
    );
    if (!matches)
      throw new Error("Deskripsi Feed tidak cocok lengkap setelah paste; publish dibatalkan.");
    this.logger.method(
      "SUCCESS",
      "feed.composer.textbox",
      "metode=paste-sekali, isi cocok lengkap",
    );
  }
}

module.exports = FeedService;

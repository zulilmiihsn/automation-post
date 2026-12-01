const Logger = require("../utils/logger");
const { normalizeFacebookUrl } = require("../utils/facebookUrl");
const { resolveAssetPath } = require("../utils/assetFiles");

const COMMENT_CLOSING =
  "Lagi cari motor lain juga? Cek pilihan lainnya di https://belimotorsah.vercel.app/cari ya, siapa tahu ada yang cocok 🙌";

class CommentService {
  constructor(page, accountName = "COMMENT") {
    this.page = page;
    this.logger = new Logger(accountName);
  }

  normalizeUrl(urlStr) {
    const normalized = normalizeFacebookUrl(urlStr);
    if (!normalized) return null;
    const url = new URL(normalized);
    if (["facebook.com", "web.facebook.com", "m.facebook.com"].includes(url.hostname)) {
      url.hostname = "www.facebook.com";
    }
    const params = new URLSearchParams();
    for (const key of ["story_fbid", "id", "fbid", "v", "set", "comment_id"]) {
      const value = url.searchParams.get(key);
      if (value) params.set(key, value);
    }
    url.search = params.toString();
    url.hash = "";
    url.pathname = url.pathname.replace(/\/$/, "") || "/";
    return url.href;
  }

  /**
   * Submit listing text and one photo as a comment or a reply to comment_id.
   * A completed submit is not proof that Facebook published the comment.
   * @param {string} postUrl Facebook post URL, optionally containing comment_id.
   * @param {import("../types").Listing & Record<string, any>} listing Listing with description and photos.
   * @param {{ beforeSubmit?: (targetKey: string) => Promise<boolean>|boolean }} [options]
   * @returns {Promise<object>} A submitted, blocked, uncertain, or failed result.
   */
  async commentOnPost(postUrl, listing, options = {}) {
    if (normalizeFacebookUrl(postUrl) && new URL(postUrl).searchParams.has("reply_comment_id")) {
      return { success: false, error: "Target balasan bertingkat belum didukung" };
    }
    const startedAt = Date.now();
    const trace = (step, detail = "") =>
      this.logger.method(
        "TRY",
        `comment.${step}`,
        `elapsedMs=${Date.now() - startedAt} ${detail}`.trim(),
      );
    trace("start", `listingId=${listing.id ?? "unknown"}`);
    const targetKey = this.normalizeUrl(postUrl);
    if (!targetKey) return { success: false, error: "URL target Facebook tidak valid" };
    const isSameUrl = this.normalizeUrl(this.page.url()) === targetKey;

    if (isSameUrl) {
      this.logger.info(`Sudah di halaman postingan target. Langsung proses tanpa navigasi ulang.`);
    } else {
      this.logger.info(`Navigasi ke postingan: ${postUrl}`);
      try {
        await this.page.goto(postUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
      } catch (err) {
        return { success: false, error: `Navigasi gagal: ${err.message}` };
      }
    }

    trace("navigation.ready", `reused=${isSameUrl}`);
    if (this.normalizeUrl(this.page.url()) !== targetKey) {
      return { success: false, error: "Halaman tidak cocok dengan target komentar" };
    }

    try {
      await this.dismissOverlays();
      trace("overlays.checked");
      let commentBox = null;
      let photoScope = null;
      let previewScope = null;
      const commentId = new URL(postUrl).searchParams.get("comment_id");

      if (commentId) {
        if (!/^[A-Za-z0-9._-]+$/.test(commentId)) throw new Error("comment_id tidak valid");
        this.logger.method("TRY", "comment.reply.locate", `comment_id=${commentId}`);
        const anchors = this.page
          .locator(`a[href*="comment_id=${commentId}"]:not([href*="reply_comment_id="])`)
          .filter({ visible: true });
        await anchors.first().waitFor({ state: "visible", timeout: 30000 });
        if ((await anchors.count()) !== 1) throw new Error("Target reply tidak unik");
        const anchor = anchors.first();
        const actualId = await anchor.evaluate((element) =>
          new URL(element.href).searchParams.get("comment_id"),
        );
        if (actualId !== commentId) throw new Error("Target reply tidak cocok");
        const article = anchor.locator('xpath=ancestor::div[@role="article"][1]');
        if ((await article.count()) !== 1) throw new Error("Wadah reply tidak ditemukan");
        const replyButtons = article
          .getByRole("button", { name: /^(Reply|Balas)$/i })
          .filter({ visible: true });
        if ((await replyButtons.count()) !== 1) throw new Error("Tombol reply tidak unik");
        await replyButtons.first().click();
        // Facebook menempatkan form reply sebagai saudara artikel, bukan di dalam artikel.
        const replyContainer = article.locator(
          'xpath=ancestor::div[.//form[@role="presentation"]][1]',
        );
        const replyBoxes = replyContainer
          .locator(
            'div[role="textbox"][contenteditable="true"][aria-label*="reply" i], div[role="textbox"][contenteditable="true"][aria-label*="balas" i]',
          )
          .filter({ visible: true });
        await replyBoxes.first().waitFor({ state: "visible", timeout: 30000 });
        if (
          (await replyBoxes.count()) !== 1 ||
          (await replyContainer
            .locator('a[href*="/posts/"][href*="comment_id="]:not([href*="reply_comment_id="])')
            .count()) !== 1
        ) {
          throw new Error("Kotak reply atau wadah komentar tidak unik");
        }
        commentBox = replyBoxes.first();
        previewScope = replyContainer;
        photoScope = commentBox.locator("xpath=ancestor::form[1]");
        if ((await photoScope.count()) !== 1) throw new Error("Form reply tidak ditemukan");
        this.logger.method("SUCCESS", "comment.reply.locate", "replyBox=ready");
      }

      // Komentar utama dan reply memiliki scope berbeda; jangan alihkan target.
      if (!commentId) {
        this.logger.method("TRY", "comment.main.locate");
        const boxes = this.page
          .locator(
            'div[role="textbox"][contenteditable="true"][aria-label*="comment" i]:not([aria-label*="reply" i]), div[role="textbox"][contenteditable="true"][aria-label*="komentar" i]:not([aria-label*="balas" i])',
          )
          .filter({ visible: true });
        await boxes.first().waitFor({ state: "visible", timeout: 30000 });
        if ((await boxes.count()) !== 1) {
          throw new Error("Kotak komentar tidak unik; submit dibatalkan");
        }
        commentBox = boxes.first();
        this.logger.method("SUCCESS", "comment.main.locate");
      }

      trace("textbox.ready");
      if ((await commentBox.innerText()).trim()) {
        throw new Error("Kotak komentar sudah berisi teks; tidak ditimpa");
      }

      // Input foto harus milik composer komentar, bukan composer Feed di belakang dialog.
      if (!Array.isArray(listing.photos) || !listing.photos.length) {
        throw new Error("Foto komentar tidak tersedia");
      }
      const photoPath = resolveAssetPath(String(listing.photos[0]), { mustExist: true });
      if (!photoPath) throw new Error("Foto pertama komentar tidak ditemukan");
      const attachmentScope = commentId
        ? photoScope
        : this.page.locator('div[role="dialog"]').filter({ visible: true }).last();
      // Pada reply, preview berada di wadah komentar, di luar form input foto.
      const photoPreview = (commentId ? previewScope : attachmentScope)
        .locator('[aria-label="Remove Photo" i], [aria-label="Hapus Foto" i]')
        .filter({ visible: true });
      if ((await photoPreview.count()) > 0)
        throw new Error("Kotak komentar sudah memiliki foto; tidak ditimpa");
      const fileInput = attachmentScope
        .locator("li")
        .filter({
          has: this.page.locator(
            '[aria-label*="Attach a photo" i], [aria-label*="Lampirkan foto" i]',
          ),
        })
        .filter({ visible: true })
        .locator('input[type="file"][accept*="image"]');
      if ((await fileInput.count()) !== 1) throw new Error("Input foto komentar tidak unik");
      trace("photo.input", `path=${photoPath}`);
      await fileInput.setInputFiles(photoPath);
      await photoPreview.first().waitFor({ state: "visible", timeout: 30000 });
      trace("photo.preview.ready");

      // Isi sekali dan pastikan seluruh teks masuk sebelum submit.
      const description = listing.description || "";
      if (!description.trim()) throw new Error("Teks komentar kosong");
      const textToType = `${description.trim()}\n${COMMENT_CLOSING}`;
      await commentBox.click();
      await this.page.keyboard.insertText(textToType);
      const expected = textToType.replace(/\r\n/g, "\n").trim();
      const actual = (await commentBox.innerText()).replace(/\r\n/g, "\n").trim();
      if (actual !== expected) throw new Error("Teks komentar tidak cocok; submit dibatalkan");
      trace("text.ready", `characters=${textToType.length}`);

      // Reservasi persisten dilakukan sebelum satu-satunya tindakan publik.
      if (!options.beforeSubmit || !(await options.beforeSubmit(targetKey))) {
        return {
          success: false,
          blocked: true,
          error: "Percobaan komentar sudah ada atau reservasi tidak tersedia",
        };
      }
      trace("reservation.created");
      this.logger.info("Mengirimkan komentar sekali...");
      try {
        await commentBox.press("Enter");
        trace("enter.completed");
        await this.page.waitForFunction(
          (element) => !(element.innerText || "").trim(),
          await commentBox.elementHandle(),
          { timeout: 30000 },
        );
      } catch (cause) {
        this.logger.warn("Hasil submit komentar tidak jelas; tidak diulang.");
        return { success: false, uncertain: true, targetKey, error: cause.message };
      }

      trace("textbox.cleared");
      this.logger.info("Submit komentar diamati; publikasi belum diverifikasi.");
      return { success: true, status: "submitted", targetKey };
    } catch (err) {
      trace("failed", `error=${err.message}`);
      this.logger.error("Gagal mengirim komentar", err);
      return { success: false, error: err.message };
    }
  }

  /**
   * Tutup hanya dialog konfirmasi "Leave Page", bukan dialog post atau komentar.
   */
  async dismissOverlays() {
    const buttons = this.page
      .locator('div[role="dialog"] button, div[role="dialog"] [role="button"]')
      .filter({ hasText: /^(Stay on Page|Tetap di Halaman|Stay|Tetap)$/i })
      .filter({ visible: true });
    const count = await buttons.count();
    if (count > 1) throw new Error("Tombol dialog Stay tidak unik");
    if (count === 1) {
      const button = buttons.first();
      await button.click();
      await button.waitFor({ state: "hidden", timeout: 5000 });
    }
  }
}

module.exports = CommentService;

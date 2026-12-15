const Logger = require("../utils/logger");
const InteractionEngine = require("../core/interactionEngine");
const { SELECTORS } = require("../core/constants");
const { isFacebookPostUrl } = require("../utils/facebookPostUrl");

const DEFAULT_SHARE_READY_TIMEOUT_MS = (() => {
  const value = Number.parseInt(process.env.FB_SHARE_READY_TIMEOUT_MS || "", 10);
  return Number.isFinite(value) && value > 0 ? value : 90000;
})();

const POLL_INTERVAL_MS = 500;

const SHARE_BUTTON_NAME =
  /^(Share|Bagikan|Share .+['’]s post(?:, [\d.,]+ shares?)?|Bagikan postingan [^,]+(?:, [\d.,]+ kali dibagikan)?|Send this to friends.*|Kirim ini ke teman.*|Kirimkan ini ke teman.*|Send|Kirim)$/i;
const SHARE_MENU_TEXT =
  /share to a group|bagikan ke grup|copy link|salin tautan|salin link|send in messenger|kirim di messenger|share now|bagikan sekarang/i;
const SHARE_TO_GROUP_TEXT =
  /share to a group|bagikan ke grup|^ke grup$|^to a group$|^group$|^grup$/i;
const GROUP_CAPTION_SELECTOR = [
  'div[role="textbox"][contenteditable="true"][aria-label*="Create a" i]',
  'div[role="textbox"][contenteditable="true"][aria-label*="Buat postingan" i]',
  'div[role="textbox"][contenteditable="true"][aria-label*="Say something" i]',
  'div[role="textbox"][contenteditable="true"][aria-label*="Write something" i]',
  'div[role="textbox"][contenteditable="true"][aria-label*="Tulis sesuatu" i]',
  'div[role="textbox"][contenteditable="true"][aria-label*="Apa yang Anda pikirkan" i]',
  'div[role="textbox"][contenteditable="true"][aria-label*="Tulis keterangan" i]',
].join(", ");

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
        const scope = /** @type {HTMLElement} */ (document.querySelector('div[role="main"]'));
        const text = (scope?.innerText || "").toLowerCase();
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
      if (
        (await roleButton.count().catch(() => 0)) > 0 &&
        (await roleButton.isVisible().catch(() => false))
      ) {
        return roleButton;
      }
    } catch (_e) {
      /* scope ini tidak cocok */
    }
    return null;
  }

  /**
   * Cari tombol Share hanya di dialog post sumber yang cocok dengan fingerprint.
   * Jangan mengambil tombol dari feed di belakang dialog.
   *
   * @returns {Promise<import('playwright-core').Locator|null>}
   */
  async _findShareButton() {
    const dialogs = this.page.locator('div[role="dialog"]').filter({ visible: true });
    const dialogCount = await dialogs.count().catch(() => 0);
    for (let index = dialogCount - 1; index >= 0; index -= 1) {
      const dialog = dialogs.nth(index);
      if (
        this.sourceFingerprint &&
        !(await dialog.innerText().catch(() => "")).toLowerCase().includes(this.sourceFingerprint)
      )
        continue;
      const button = await this._findShareButtonIn(dialog);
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
    await locator.scrollIntoViewIfNeeded({ timeout: 3000 });
    await locator.click({ timeout: 5000 });
    return true;
  }

  /** Periksa identitas pada event klik; hentikan sebelum submit jika tidak cocok. */
  async _clickSelectedGroup(selection) {
    await this.page.evaluate(() => {
      const observe = (event) => {
        if (!event.isTrusted) return;
        const target = event.target instanceof Element ? event.target : null;
        const row = target?.closest('div[role="button"]');
        if (!row) return;
        const href = row.querySelector('a[href*="/groups/"]')?.getAttribute("href") || "";
        window.__viralGroupClick = {
          name: row instanceof HTMLElement ? row.innerText.split("\n")[0].trim() : "",
          groupId: href.match(/\/groups\/([^/?#]+)/i)?.[1] || null,
        };
      };
      window.__viralGroupClick = null;
      window.__viralGroupClickObserver = observe;
      document.addEventListener("click", observe, true);
    });

    let clicked;
    try {
      await this._clickShareControl(selection.locator);
    } finally {
      clicked = await this.page
        .evaluate(() => {
          document.removeEventListener("click", window.__viralGroupClickObserver, true);
          const result = window.__viralGroupClick;
          delete window.__viralGroupClick;
          delete window.__viralGroupClickObserver;
          return result;
        })
        .catch(() => null);
    }
    return clicked?.name === selection.name && clicked?.groupId === selection.groupId;
  }

  /**
   * Tunggu sampai tombol Share benar-benar dirender.
   *
   * Ini titik yang sebelumnya rapuh: postingan dengan foto / koneksi lambat
   * butuh lebih dari 5 detik untuk memunculkan action bar. Di sini kita
   * polling sampai 90 detik (bisa diubah lewat FB_SHARE_READY_TIMEOUT_MS),
   * dengan scroll bertahap tanpa mengulang tindakan publik.
   *
   * @param {number} timeoutMs
   * @returns {Promise<{ status: 'found'|'unavailable'|'timeout'|'closed', locator?: import('playwright-core').Locator }>}
   */
  async _waitForShareButton(timeoutMs = DEFAULT_SHARE_READY_TIMEOUT_MS) {
    const startedAt = Date.now();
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
    return (
      this.page
        .locator('div[role="dialog"], div[role="menu"]')
        .filter({ visible: true })
        .filter({ hasText: SHARE_MENU_TEXT })
        // Dialog daftar grup punya search input; jangan disalahartikan sebagai menu Share.
        .filter({ hasNot: this.page.locator('input[type="search"], input[type="text"]') })
        .last()
    );
  }

  /**
   * Buka menu Share dengan satu percobaan.
   *
   * @param {import('playwright-core').Locator} shareButton
   * @returns {Promise<import('playwright-core').Locator|null>}
   */
  async _openShareMenu(shareButton) {
    const menu = this._visibleShareMenu();
    if ((await menu.count()) && (await menu.isVisible())) return menu;

    await shareButton.hover({ timeout: 5000 });
    await this._clickShareControl(shareButton);

    return this._waitForLocator(() => this._visibleShareMenu(), 15000);
  }

  /**
   * Pilih opsi "Bagikan ke grup" dari menu Share.
   *
   * @param {import('playwright-core').Locator} menu
   * @returns {Promise<import('playwright-core').Locator|null>}
   */
  async _findShareToGroupOption(menu) {
    return this._waitForLocator(
      () => {
        const candidates = menu
          .locator('[role="menuitem"], div[role="button"]')
          .filter({ visible: true })
          .filter({ hasText: SHARE_TO_GROUP_TEXT })
          .filter({ hasNotText: /create group|buat grup|your groups|grup anda/i });
        return candidates.first();
      },
      15000,
      400,
    );
  }

  async _waitForGroupDialog(timeoutMs = 30000) {
    // Wajib ada search input yang VISIBLE. Dialog share biasa punya input
    // tersembunyi (file/emoji), jadi filter input tanpa :visible bisa
    // salah mengenali dialog "Share now" sebagai daftar grup.
    return this._waitForLocator(
      () =>
        this.page
          .locator('div[role="dialog"]')
          .filter({ visible: true })
          .filter({ has: this.page.locator("input:visible") })
          .filter({ hasText: /share to a group|bagikan ke grup|search for groups|cari grup/i })
          .last(),
      timeoutMs,
    );
  }

  // Tutup picker secara eksplisit; Escape bisa hanya mengosongkan kotak pencarian.
  async _closeGroupDialog(dialog) {
    try {
      await dialog
        .getByRole("button", { name: /^(Close|Tutup)$/i })
        .last()
        .click({ timeout: 5000 });
      await dialog.waitFor({ state: "hidden", timeout: 5000 });
      return true;
    } catch (_error) {
      return false;
    }
  }

  // Pencarian Facebook dapat membatasi hasil; gunakan daftar penuh dan filter nama sendiri.
  async _clearGroupSearch(groupDialog) {
    const input = groupDialog
      .locator(
        'input[type="search"], input[aria-label*="Cari" i], input[aria-label*="Search" i], input[placeholder*="Cari" i], input[placeholder*="Search" i]',
      )
      .filter({ visible: true })
      .first();
    if ((await input.count()) && (await input.inputValue())) {
      await input.fill("");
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
    await groupDialog.evaluate(
      (dialog, amount) =>
        new Promise((resolve) => {
          const candidates = [dialog, ...dialog.querySelectorAll("div, ul, [role='list']")];
          const scrollers = candidates.filter((element) => {
            const style = getComputedStyle(element);
            return (
              /(auto|scroll)/.test(style.overflowY) &&
              element.scrollHeight > element.clientHeight + 40
            );
          });
          if (scrollers.length !== 1) {
            resolve(undefined);
            return;
          }
          const [scroller] = scrollers;
          const height = scroller.scrollHeight;
          const count = dialog.querySelectorAll('div[role="button"]').length;
          let timeout;
          const finish = () => {
            observer.disconnect();
            clearTimeout(timeout);
            resolve(undefined);
          };
          const observer = new MutationObserver(() => {
            if (
              scroller.scrollHeight !== height ||
              dialog.querySelectorAll('div[role="button"]').length !== count
            )
              finish();
          });
          observer.observe(dialog, { childList: true, subtree: true });
          timeout = setTimeout(finish, 1500);
          scroller.scrollTop += amount;
          if (scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 2) finish();
        }),
      delta,
    );
  }

  /**
   * Pilih grup berikutnya yang cocok dengan keyword dan belum pernah di-share.
   *
   * @param {import('playwright-core').Locator} groupDialog
   * @param {string} keyword
   * @param {Set<string>} postedGroupNames
   * @returns {Promise<{ locator: import('playwright-core').Locator|null, name: string, groupId: string|null }|null>}
   */
  async _selectNextGroup(groupDialog, keyword, postedGroupNames) {
    await this._clearGroupSearch(groupDialog);

    const groupItems = groupDialog
      .locator('div[role="button"]')
      .filter({ visible: true })
      .filter({ hasText: /[a-zA-Z0-9]/ })
      .filter({
        hasNotText:
          /melalui Messenger|via Messenger|^Kirim ke|Send to.*Messenger|Create group|Buat grup/i,
      });

    const matchingGroups = groupItems.filter({
      hasText: new RegExp(escapeRegExp(keyword), "i"),
    });

    let scrollAttempts = 0;
    while (scrollAttempts < this.maxGroupScrollAttempts) {
      const result = await matchingGroups
        .evaluateAll(
          (elements, { postedArray, keyword }) => {
            const posted = new Set(postedArray);
            const blocked = /melalui messenger|via messenger|^kirim ke|^create group$|^buat grup$/i;
            for (let index = 0; index < elements.length; index++) {
              const element = elements[index];
              if (!(element instanceof HTMLElement)) continue;
              const name = element.innerText.split("\n")[0].trim();
              if (
                !name ||
                !name.toLowerCase().includes(keyword) ||
                posted.has(name) ||
                blocked.test(name)
              )
                continue;
              const href = element.querySelector('a[href*="/groups/"]')?.getAttribute("href") || "";
              const groupId = href.match(/\/groups\/([^/?#]+)/i)?.[1] || null;
              return { nameClean: name, href, groupId };
            }
            return null;
          },
          { postedArray: Array.from(postedGroupNames), keyword: keyword.toLowerCase() },
        )
        .catch(() => null);

      if (result) {
        postedGroupNames.add(result.nameClean);
        // Indeks locator dapat bergeser saat Facebook merender ulang daftar.
        // Ikat pilihan ke href grup yang dibaca bersama nama dan ID-nya.
        const link = result.groupId
          ? this.page.locator(`a[href=${JSON.stringify(result.href)}]`)
          : null;
        return {
          locator: link ? matchingGroups.filter({ has: link }) : null,
          name: result.nameClean,
          groupId: result.groupId,
        };
      }

      await this._scrollGroupList(groupDialog, 600);
      // _scrollGroupList menunggu perubahan daftar hanya saat mencapai batas render.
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
    const captionBox = this.page.locator(GROUP_CAPTION_SELECTOR).filter({ visible: true });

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
    if (!caption) return true;
    const captionInput = composer.locator(GROUP_CAPTION_SELECTOR).filter({ visible: true }).first();

    if ((await captionInput.count().catch(() => 0)) === 0) {
      this.logger.warn("Kotak caption grup tidak muncul. Share dibatalkan.");
      return false;
    }

    const ready = await captionInput
      .waitFor({ state: "visible", timeout: 10000 })
      .then(() => true)
      .catch(() => false);
    if (!ready) {
      this.logger.warn("Kotak caption grup tidak muncul. Share dibatalkan.");
      return false;
    }

    try {
      await captionInput.click({ timeout: 3000 });
      await captionInput.focus();
      await captionInput.evaluate((element, text) => {
        const clipboard = new DataTransfer();
        clipboard.setData("text/plain", text);
        element.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData: clipboard,
            bubbles: true,
            cancelable: true,
          }),
        );
      }, caption);
      const normalizeCaption = (val) =>
        String(val || "")
          .replace(/\r\n/g, "\n")
          .trim();
      const expectedCaption = normalizeCaption(caption);
      const landed = await this.engine.waitForCondition(
        async () => {
          const observed = await captionInput
            .evaluate((element) => {
              const el = /** @type {HTMLElement} */ (element);
              return {
                innerText: String(el.innerText || ""),
                textContent: String(el.textContent || ""),
              };
            })
            .catch(() => null);
          if (!observed) return false;
          return (
            normalizeCaption(observed.innerText) === expectedCaption ||
            normalizeCaption(observed.textContent) === expectedCaption
          );
        },
        5000,
        100,
      );
      if (!landed) {
        this.logger.warn(
          "Caption grup tidak cocok/terisi di composer setelah paste; share dibatalkan.",
        );
        return false;
      }
      return true;
    } catch (_error) {
      return false;
    }
  }

  /**
   * Klik sekali, lalu tunggu composer tertutup agar tidak menghalangi langkah berikutnya.
   * `submitted` hanya mencatat klik yang selesai, bukan publikasi atau persetujuan.
   *
   * @param {import('playwright-core').Locator} composer
   * @returns {Promise<"submitted"|"pending"|"failed"|"blocked"|"unverified">}
   */
  async _submitGroupPost(composer, beforeClick = async () => true) {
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
    const enabled = await this.engine
      .waitForCondition(
        async () =>
          (await submitButton.getAttribute("aria-disabled").catch(() => "true")) !== "true",
        15000,
        300,
      )
      .catch(() => false);
    if (!enabled) return "failed";

    if (!(await beforeClick())) return "blocked";

    try {
      await submitButton.click({ timeout: 10000 });
    } catch (_error) {
      // Klik bisa saja sudah diterima; jangan mencoba lagi.
      return "unverified";
    }

    // Tunggu composer tertutup; jika gagal/timeout setelah klik, hasil tidak pasti (unverified).
    try {
      await composer.waitFor({ state: "hidden", timeout: 40000 });
    } catch (_error) {
      this.logger.warn(
        "Composer share grup tidak tertutup setelah klik Post; status submit tidak pasti (unverified).",
      );
      return "unverified";
    }
    return "submitted";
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
    const alreadyOnPost =
      !onGroupPage &&
      (expectedKey
        ? currentUrl.includes(expectedKey)
        : currentUrl.includes("/share/") ||
          currentUrl.includes("/posts/") ||
          currentUrl.includes("/photo") ||
          currentUrl.includes("/photos/") ||
          currentUrl.includes("pfbid") ||
          currentUrl.includes("story_fbid") ||
          currentUrl.includes("permalink.php"));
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
   * Buka share menu, klik opsi grup sekali, lalu tunggu group picker.
   *
   * @param {import('playwright-core').Locator} shareButton
   * @param {number} timeoutMs
   * @returns {Promise<import('playwright-core').Locator|null>}
   */
  async _openGroupPicker(shareButton, timeoutMs = 30000) {
    const menu = await this._openShareMenu(shareButton);
    if (!menu) return null;

    const option = await this._findShareToGroupOption(menu);
    if (!option) return null;

    await this._clickShareControl(option);
    return this._waitForGroupDialog(timeoutMs);
  }

  /**
   * @param {string} postUrl
   * @param {string|Array} targetGroups - Keyword string or array of group names
   * @param {number} maxPerRun
   * @param {string} caption
   */
  async shareToGroups(postUrl, targetGroups, maxPerRun = 50, caption = "", options = {}) {
    const results = [];
    this.sourceFingerprint = String(caption || "")
      .trim()
      .split(/\r?\n/)[0]
      .slice(0, 60)
      .toLowerCase();
    if (!this.sourceFingerprint || !postUrl || !isFacebookPostUrl(postUrl)) {
      return [{ status: "failed", error: "URL atau teks sumber tidak dapat diverifikasi" }];
    }

    try {
      if (postUrl?.startsWith("http")) {
        await this.engine.navigateAndStabilize(postUrl);
      } else {
        await this.page.evaluate(() => window.scrollTo(0, 0));
      }

      const initialRestriction = await this.checkRestriction();
      if (initialRestriction) {
        return [{ status: "accountRestricted", error: initialRestriction }];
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
            const restriction = await this.checkRestriction();
            if (restriction) {
              results.push({ status: "accountRestricted", error: restriction });
              return results;
            }
            if (this._postIdentity(this.page.url()) !== this._postIdentity(effectivePostUrl)) {
              results.push({ status: "failed", error: "Identitas halaman sumber tidak cocok" });
              return results;
            }
          }

          if (await this._isContentUnavailable()) {
            this.logger.error(
              "Kendala: Postingan utama bersifat Privat atau sudah dihapus. Share dibatalkan.",
            );
            results.push({
              status: "failed",
              error: "Master post is private / content not available",
            });
            return results;
          }

          // 1. Tunggu tombol Share benar-benar siap (bisa 10-60 detik di koneksi lambat).
          const ready = await this._waitForShareButton();
          if (ready.status === "unavailable") {
            this.logger.error(
              "Kendala: Postingan utama bersifat Privat atau sudah dihapus. Share dibatalkan.",
            );
            results.push({
              status: "failed",
              error: "Master post is private / content not available",
            });
            return results;
          }
          if (ready.status === "closed") {
            results.push({ status: "failed", error: "Browser page closed" });
            return results;
          }
          if (!ready.locator) {
            this.logger.error(
              "Kendala: Tombol Share tidak ditemukan setelah menunggu render selesai.",
            );
            break;
          }

          // 2-3. Buka menu Share, pilih "Bagikan ke grup", tunggu group picker.
          const groupDialog = await this._openGroupPicker(ready.locator, 30000);
          if (!groupDialog) {
            this.logger.error("Kendala: Jendela daftar grup gagal dimuat oleh Facebook.");
            await this.page.keyboard.press("Escape").catch(() => {});
            break;
          }

          // 4. Pilih grup yang cocok dan belum pernah di-share.
          const selection = await this._selectNextGroup(groupDialog, kw, postedGroupNames);
          if (!selection) {
            this.logger.info(
              `Tidak ditemukan grup lain yang cocok dengan kata '${kw}' pada hasil yang diperiksa.`,
            );
            if (!(await this._closeGroupDialog(groupDialog))) {
              results.push({ status: "failed", error: "Dialog grup tidak dapat ditutup" });
              return results;
            }
            break;
          }

          const groupId = selection.groupId;
          if (!groupId || !selection.locator || !effectivePostUrl || !options.reserve) {
            results.push({
              group: selection.name,
              status: "failed",
              error: "Identitas grup atau pengaman share tidak tersedia",
            });
            return results;
          }
          const postKey = this._postIdentity(effectivePostUrl);
          if (options.wasAttempted && (await options.wasAttempted(postKey, groupId))) {
            this.logger.info(`Melewati grup '${selection.name}': sumber sudah pernah dicoba.`);
            results.push({ group: selection.name, groupId, status: "already_attempted" });
            if (!(await this._closeGroupDialog(groupDialog))) {
              results.push({
                group: selection.name,
                groupId,
                status: "failed",
                error: "Dialog grup tidak dapat ditutup",
              });
              return results;
            }
            continue;
          }
          if (!(await this._clickSelectedGroup(selection))) {
            results.push({
              group: selection.name,
              groupId,
              status: "failed",
              error: "Identitas grup yang diklik tidak cocok; submit dibatalkan",
            });
            return results;
          }

          // 5. Tunggu composer grup, isi caption, lalu submit.
          const composer = await this._waitForGroupComposer();
          if (!composer) {
            this.logger.warn(
              `GAGAL: Composer grup '${selection.name}' tidak muncul. Melewati grup ini.`,
            );
            results.push({ group: selection.name, status: "failed", error: "Composer not found" });
            await this.page.keyboard.press("Escape").catch(() => {});
            continue;
          }

          if (!(await this._fillCaption(composer, caption))) {
            results.push({
              group: selection.name,
              groupId,
              status: "failed",
              error: "Paste caption gagal",
            });
            return results;
          }

          const submitStatus = await this._submitGroupPost(composer, () =>
            options.reserve(postKey, groupId, selection.name),
          );
          if (submitStatus !== "blocked" && options.record) {
            try {
              await options.record(postKey, groupId, submitStatus);
            } catch (error) {
              results.push({
                group: selection.name,
                groupId,
                status: "unverified",
                error: `Gagal mencatat hasil: ${error.message}`,
              });
              return results;
            }
          }
          if (submitStatus === "blocked") {
            results.push({
              group: selection.name,
              groupId,
              status: "blocked",
              error: "Budget habis atau grup sudah memiliki percobaan share",
            });
            return results;
          }
          if (submitStatus === "unverified") {
            results.push({
              group: selection.name,
              groupId,
              status: "unverified",
              error: "Hasil submit belum terverifikasi; tidak diulang",
            });
            return results;
          }
          if (submitStatus === "pending") {
            sharedCount += 1;
            this.logger.success(
              `TERKIRIM: Share ke grup '${selection.name}' menunggu persetujuan admin [${sharedCount}/${maxPerRun}]`,
            );
            results.push({ group: selection.name, groupId, status: "pending" });
          } else if (submitStatus === "submitted") {
            sharedCount += 1;
            results.push({ group: selection.name, groupId, status: "submitted" });
            this.logger.info(
              `TERKIRIM (tampilan grup belum diverifikasi): '${selection.name}' [${sharedCount}/${maxPerRun}]`,
            );
            const postRestriction = await this.checkRestriction();
            if (postRestriction) {
              this.logger.error(`BLOKIR: ${postRestriction}. Berhenti membagikan.`);
              results.push({ status: "accountRestricted", error: postRestriction });
              return results;
            }
          } else {
            const postRestriction = await this.checkRestriction();
            if (postRestriction) {
              this.logger.error(
                `BLOKIR: Akun terkena limit/pembatasan dari Facebook (${postRestriction}). Berhenti membagikan.`,
              );
              results.push({ status: "accountRestricted", error: postRestriction });
              return results;
            }

            this.logger.warn(
              `GAGAL: Tidak bisa mengeklik tombol Post di grup '${selection.name}'. Melewati grup ini.`,
            );
            results.push({
              group: selection.name,
              groupId,
              status: "failed",
              error: "Submit failed",
            });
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

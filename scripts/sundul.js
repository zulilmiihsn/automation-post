const fs = require("node:fs");
const path = require("node:path");
const BrowserManager = require("../src/core/browserManager");
const Logger = require("../src/utils/logger");
const DataService = require("../src/web/services/dataService");
const { SELECTORS } = require("../src/core/constants");
const {
  buildListingKey,
  evaluateListingEligibility,
  findBestListingMatch,
  isRenewVerified,
  normalizeTitle,
  parseRupiah,
} = require("../src/services/sundulRules");
require("dotenv").config();

const logger = new Logger("SUNDUL");
const SELLING_URL = "https://www.facebook.com/marketplace/you/selling";
const OPTIONS_SELECTOR = '[aria-label^="Opsi lainnya untuk"], [aria-label^="More options for"]';
const MENU_ITEM_SELECTOR = '[role="menuitem"], [role="button"], button';
const SUCCESS_TEXT = [
  "penawaran diperbarui",
  "berhasil diperbarui",
  "telah diperbarui",
  "listing diperbarui",
  "tawaran diperbarui",
  "listing renewed",
  "renewed successfully",
  "offer renewed",
  "item renewed",
];

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const DEFAULT_MAX_ACTIONS = 20;

function readTitlesFile(filePath) {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      throw new Error("Isi file judul harus berupa array JSON.");
    }
    return parsed.map((title) => String(title).trim()).filter(Boolean);
  } catch (error) {
    throw new Error(`Gagal membaca daftar judul sundul: ${error.message}`);
  } finally {
    try {
      fs.unlinkSync(filePath);
    } catch {
      // Best-effort cleanup; queue juga membersihkan file saat proses selesai.
    }
  }
}

// --- Pembacaan opsi dan pemilihan akun ---
function parseCliArgs(argv = process.argv.slice(2)) {
  const autoMode = argv.includes("--auto");
  const dryRun = argv.includes("--dry-run");
  const maxArg = argv.find((arg) => arg.startsWith("--max="));
  const parsedMax = maxArg ? Number(maxArg.slice("--max=".length)) : DEFAULT_MAX_ACTIONS;
  const maxActions =
    Number.isInteger(parsedMax) && parsedMax > 0 ? Math.min(parsedMax, 100) : DEFAULT_MAX_ACTIONS;
  const titlesFileArg = argv.find((arg) => arg.startsWith("--titles-file="));
  const titlesArg = argv.find((arg) => arg.startsWith("--titles="));
  const titles = titlesFileArg
    ? readTitlesFile(titlesFileArg.slice("--titles-file=".length))
    : titlesArg
      ? titlesArg
          .slice("--titles=".length)
          .split(",")
          .map((title) => title.trim())
          .filter(Boolean)
      : [];
  return { autoMode, dryRun, maxActions, titles };
}

async function getAccountsToProcess() {
  const profileDir = process.env.SUNDUL_PROFILE_DIR;
  if (profileDir && profileDir !== "ALL") {
    const explicitId = String(process.env.SUNDUL_ACCOUNT_ID || "").trim();
    const accounts = await DataService.getAccounts();
    if (explicitId) {
      const matched = accounts.find((account) => String(account.id) === explicitId);
      if (!matched) {
        throw new Error(`Akun sundul dengan SUNDUL_ACCOUNT_ID="${explicitId}" tidak ditemukan.`);
      }
      if (!matched.isActive || !matched.linked) {
        throw new Error(`Akun sundul "${explicitId}" belum tertaut atau tidak aktif.`);
      }
      return [
        {
          id: String(matched.id),
          name: matched.fbName || matched.name,
          profileDir,
        },
      ];
    }
    const resolvedProfile = path.resolve(profileDir);
    const matched = accounts.find(
      (account) =>
        account.profile &&
        path.resolve(path.join(__dirname, "..", account.profile)) === resolvedProfile,
    );
    if (!matched) {
      throw new Error(
        "SUNDUL_ACCOUNT_ID wajib diisi atau SUNDUL_PROFILE_DIR harus cocok dengan akun tersimpan.",
      );
    }
    if (!matched.isActive || !matched.linked) {
      throw new Error("Akun yang cocok dengan SUNDUL_PROFILE_DIR belum tertaut atau tidak aktif.");
    }
    return [
      {
        id: String(matched.id),
        name: matched.fbName || matched.name,
        profileDir,
      },
    ];
  }

  const accounts = await DataService.getAccounts();
  return accounts
    .filter((account) => account.isActive && account.linked)
    .map((account) => ({
      id: account.id,
      name: account.fbName || account.name,
      profileDir: path.join(__dirname, "..", account.profile),
    }));
}

async function closeOverlays(page) {
  await page.keyboard.press("Escape");
}

// --- Pemeriksaan pembatasan Marketplace ---
async function detectRestriction(page) {
  return page.evaluate((indicators) => {
    const containers = [
      ...document.querySelectorAll('[role="alert"], [role="dialog"] [role="status"]'),
      ...document.querySelectorAll(
        '[data-testid*="error"], [data-testid*="restriction"], [data-testid*="blocked"]',
      ),
    ];
    for (const element of containers) {
      const text = (element.innerText || "").toLowerCase();
      const found = indicators.find((indicator) => text.includes(indicator.toLowerCase()));
      if (found) return found;
    }

    const bodyText = (document.body.innerText || "").toLowerCase();
    return (
      indicators.find(
        (indicator) => indicator.length >= 10 && bodyText.includes(indicator.toLowerCase()),
      ) || null
    );
  }, SELECTORS.RESTRICTION_INDICATORS);
}

async function scrollMarketplace(page, attempts = 1, fraction = 0.7) {
  for (let index = 0; index < attempts; index += 1) {
    await page
      .evaluate((scrollFraction) => {
        window.scrollBy(0, Math.max(200, Math.floor(window.innerHeight * scrollFraction)));
      }, fraction)
      .catch(() => {});
    await delay(600);
  }
}

async function extractVisibleListings(page) {
  return page.evaluate((optionsSelector) => {
    const isVisible = (element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
    };

    // --- Baca kartu melalui tombol opsi yang terlihat ---
    const optionButtons = [...document.querySelectorAll(optionsSelector)].filter(isVisible);
    const cardElements = new Set();
    for (const button of optionButtons) {
      let card = button;
      for (let depth = 0; card && depth < 12; depth += 1) {
        const text = card.innerText || "";
        if (
          /(Ditawarkan|Diperbarui|Listed|Offered|Renewed|Aktif|Active)/i.test(text) &&
          /(?:IDR|Rp)\s*\d/i.test(text)
        ) {
          cardElements.add(card);
          break;
        }
        card = card.parentElement;
      }
    }

    const listings = [];
    for (const card of cardElements) {
      const cardText = card.innerText || "";
      const lines = cardText
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      if (lines.length === 0) continue;

      // ID yang teramati pada kartu berasal dari target_id tombol promosi.
      const promoteLink = card.querySelector('a[href*="target_id="]');
      const promoteHref = promoteLink?.getAttribute("href") || "";
      const idMatch = promoteHref.match(/[?&]target_id=(\d+)/i);

      // Deteksi Pintasan Langsung: "Tip: Renew your listing?" / "Tips: Perbarui tawaran Anda?"
      const hasDirectRenew = /renew your listing|perbarui tawaran anda|perbarui listingan/i.test(
        cardText,
      );

      // Ekstraksi Judul Produk dari teks kartu
      let title = "";
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (/^Tip:|^Tips:/i.test(line)) continue;
        if (/^(Active|Aktif|Draft|Draf|Sold|Terjual|Pending|Stok Ada|In stock)/i.test(line))
          continue;
        if (/IDR|Rp|\b\d{1,3}(\.\d{3})+/.test(line)) continue;
        if (/Mark as sold|Tandai sebagai|Promote|Promosikan|Share|Bagikan/i.test(line)) continue;
        if (
          /Listed on|Ditawarkan pada|Diperbarui|Renewed|clicks on listing|klik tawaran/i.test(line)
        )
          continue;
        if (
          /duplikat|duplicate|sepertinya anda|it looks like|ditolak|rejected|peringatan|warning/i.test(
            line,
          )
        )
          continue;
        if (line.length >= 3) {
          title = line;
          break;
        }
      }

      if (!title || /duplikat|duplicate|sepertinya anda|it looks like/i.test(title)) continue;

      // Jangan menebak harga jika kartu tidak menampilkan tepat satu harga rupiah.
      const priceLines = lines.filter((line) => /^(?:Rp|IDR)\s*\d/i.test(line));
      const priceText = priceLines.length === 1 ? priceLines[0] : "";

      const ageText =
        lines.find((line) =>
          /\b(Diperbarui|Renewed|Ditawarkan|Offered|Listed|pada|on)\b.*\d+/i.test(line),
        ) || "";

      let warning = null;
      if (/duplikat|duplicate/i.test(cardText)) warning = "duplicate";
      else if (/ditolak|rejected/i.test(cardText)) warning = "rejected";
      else if (/\b(draf|draft)\b/i.test(cardText)) warning = "draft";
      else if (/menunggu persetujuan|pending/i.test(cardText)) warning = "pending";
      else if (
        /stok habis|sold out/i.test(cardText) &&
        !/tandai sebagai stok habis|mark as out of stock/i.test(cardText)
      ) {
        warning = "sold";
      } else if (/\bterjual\b/i.test(cardText) && !/tandai sebagai terjual/i.test(cardText))
        warning = "sold";
      else if (/\bsold\b/i.test(cardText) && !/mark as sold/i.test(cardText)) warning = "sold";

      const isActive =
        /\b(Aktif|Active|Stok Ada|In stock)\b/i.test(cardText) ||
        hasDirectRenew ||
        /mark as sold|tandai sebagai terjual|promote|promosikan/i.test(cardText);

      listings.push({
        title,
        listingId: idMatch ? idMatch[1] : "",
        priceText,
        ageText,
        active: Boolean(isActive && !warning),
        warning,
        hasDirectRenew,
      });
    }

    return listings;
  }, OPTIONS_SELECTOR);
}

// --- Pemindaian kartu listing ---
async function discoverListings(page, minTarget = 250, { isComplete } = {}) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await delay(400);
  const discovered = [];
  let stagnantBatches = 0;
  let lastCount = 0;

  for (let batch = 0; batch < 150; batch += 1) {
    const visible = await extractVisibleListings(page);
    for (const listing of visible) {
      if (!listing.listingId) continue;
      const existingIndex = discovered.findIndex((item) => item.listingId === listing.listingId);
      if (existingIndex === -1) {
        discovered.push(listing);
        continue;
      }

      // Kartu yang sama bisa muncul sebagai versi duplikat lalu versi aktif.
      // Simpan versi yang paling layak diproses, bukan sekadar yang pertama terlihat.
      const existing = discovered[existingIndex];
      const existingScore =
        Number(Boolean(existing.active && !existing.warning)) +
        Number(Boolean(existing.hasDirectRenew));
      const listingScore =
        Number(Boolean(listing.active && !listing.warning)) +
        Number(Boolean(listing.hasDirectRenew));
      if (listingScore > existingScore) {
        discovered[existingIndex] = listing;
      }
    }

    if (isComplete?.(discovered)) {
      logger.info(`Target sundul terpenuhi setelah memindai ${discovered.length} kartu.`);
      break;
    }
    if (discovered.length >= minTarget) {
      logger.info(`Target ${minTarget} listingan tercapai (Total: ${discovered.length} kartu).`);
      break;
    }

    if (discovered.length === lastCount) {
      stagnantBatches += 1;
    } else {
      stagnantBatches = 0;
    }
    lastCount = discovered.length;

    if (stagnantBatches >= 12) {
      logger.info(`Ujung halaman Facebook tercapai (Total: ${discovered.length} kartu).`);
      break;
    }

    await scrollMarketplace(page, 1, 0.7);
  }
  return discovered;
}

// --- Pencarian kartu berdasarkan ID, judul, dan harga ---
async function findOptionsButton(page, listing, maxScrolls = 80, { matchAge = false } = {}) {
  if (!page.url().includes("/marketplace/you/selling")) {
    await page.goto(SELLING_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
    await delay(1200);
  }

  // Periksa viewport sekarang dulu; jika target tidak terlihat, cari dari atas.
  const normalizedTitle = normalizeTitle(listing.title);
  const normalizedAge = matchAge ? normalizeTitle(listing.ageText || "") : "";
  let stagnantScrolls = 0;

  for (let attempt = 0; attempt <= maxScrolls + 1; attempt += 1) {
    const handle = await page.evaluateHandle(
      ({ listingId, normalizedTitle, normalizedAge, priceText, optionsSelector }) => {
        const norm = (s) =>
          (s || "")
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, " ")
            .replace(/\s+/g, " ")
            .trim();

        // Hanya tombol yang benar-benar terlihat di viewport. Facebook menyimpan
        // kartu lama/offscreen di DOM; mengkliknya bisa menggulir ke area kosong.
        const isInViewport = (rect) =>
          rect.width > 0 &&
          rect.height > 0 &&
          rect.top >= 64 &&
          rect.bottom <= window.innerHeight - 8;

        const buttons = Array.from(document.querySelectorAll(optionsSelector));

        for (const btn of buttons) {
          if (btn.dataset.sundulProcessed === "true") continue;
          if (btn.closest('a[href*="/help/"]')) continue;

          const rect = btn.getBoundingClientRect();
          if (!isInViewport(rect)) continue;

          const btnAria = norm(btn.getAttribute("aria-label") || "")
            .replace(/^opsi lainnya untuk\s*/i, "")
            .replace(/^more options for\s*/i, "")
            .trim();

          // Cari container kartu lebih dulu. ID dan teks harus berasal
          // dari kartu yang sama, bukan wrapper berisi banyak kartu.
          let card = btn;
          for (let depth = 0; depth < 8 && card; depth += 1) {
            if (card.getAttribute("role") === "button" && card !== btn) break;
            if (card.getAttribute("role") === "article" || card.dataset.pagelet) break;
            card = card.parentElement;
          }

          const cardText = card ? norm(card.innerText) : "";
          const idLinks = card ? Array.from(card.querySelectorAll('a[href*="target_id="]')) : [];
          const ids = idLinks.map(
            (anchor) => (anchor.getAttribute("href") || "").match(/[?&]target_id=(\d+)/i)?.[1],
          );
          if (!listingId || !ids.length || !ids.every((id) => id === listingId)) continue;
          if (
            btnAria !== normalizedTitle ||
            !priceText ||
            !(card.innerText || "").includes(priceText)
          )
            continue;

          // Cek apakah kartu memiliki badge alert warning duplikat / ditolak / draf
          if (
            cardText.includes("duplikat") ||
            cardText.includes("duplicate") ||
            cardText.includes("sepertinya anda") ||
            cardText.includes("it looks like")
          ) {
            btn.dataset.sundulProcessed = "true";
            continue;
          }

          // Usia ikut dicocokkan saat aksi awal agar duplikat berjudul sama
          // tidak saling tertukar. Saat verifikasi pasca-reload, teks usia
          // bisa berubah menjadi "Diperbarui", jadi pencocokan usia tidak dipakai.
          if (normalizedAge && !cardText.includes(normalizedAge)) continue;

          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          const topElement = document.elementFromPoint(cx, cy);
          if (topElement && !btn.contains(topElement) && !topElement.contains(btn)) {
            continue;
          }

          // Tandai tombol ini sebagai SUDAH DIPROSES
          btn.dataset.sundulProcessed = "true";
          return btn;
        }
        return null;
      },
      {
        listingId: listing.listingId || "",
        normalizedTitle,
        normalizedAge,
        priceText: listing.priceText || "",
        optionsSelector: OPTIONS_SELECTOR,
      },
    );

    const element = handle.asElement();
    if (element) return element;
    await handle.dispose().catch(() => {});

    if (attempt === 0) {
      await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
      await delay(500);
      continue;
    }
    if (attempt <= maxScrolls) {
      const scrollState = await page
        .evaluate(() => {
          const beforeY = window.scrollY;
          const beforeHeight = document.documentElement.scrollHeight;
          window.scrollBy(0, Math.max(200, Math.floor(window.innerHeight * 0.7)));
          return {
            moved: window.scrollY > beforeY,
            beforeHeight,
            afterHeight: document.documentElement.scrollHeight,
          };
        })
        .catch(() => ({ moved: false, beforeHeight: 0, afterHeight: 0 }));

      // Facebook memuat kartu berikutnya secara lazy. Jangan berhenti pada
      // satu kali "tidak bergerak"; beri waktu daftar bertambah dulu.
      if (scrollState.moved || scrollState.afterHeight > scrollState.beforeHeight) {
        stagnantScrolls = 0;
        await delay(350);
      } else {
        stagnantScrolls += 1;
        if (stagnantScrolls >= 8) break;
        await delay(1200);
      }
    }
  }
  return null;
}

function isCooldownAction(action) {
  if (!action || action.enabled) return false;
  const match = action.text.match(/^\s*(?:renew|perbarui)\s*\(\s*(\d+)\s*(?:days?|hari)\s*\)\s*$/i);
  return Boolean(match && Number(match[1]) >= 1 && Number(match[1]) <= 7);
}

function isRenewActionText(text) {
  const clean = text.toLowerCase();
  if (/delete|hapus|relist|tayangkan ulang|edit|ubah/.test(clean)) return false;
  return /perbarui|renew/.test(clean);
}

async function findVisibleRenewAction(page) {
  // Jangan pernah mengambil tombol "Perbarui" dari kartu lain di halaman.
  // Hanya item di dalam menu dropdown yang boleh dianggap aksi sundul.
  const elements = await page.$$('[role="menu"] [role="menuitem"]');
  for (const element of elements) {
    if (!(await element.isVisible().catch(() => false))) continue;
    const text = await element.innerText().catch(() => "");
    if (!isRenewActionText(text)) continue;
    const ariaDisabled = await element.getAttribute("aria-disabled");
    const disabled = await element.getAttribute("disabled");
    const enabled = ariaDisabled !== "true" && disabled === null;
    logger.info(
      `[DEBUG] [METODE MENU] [role="menuitem"]: "${text.trim()}" (Status: ${enabled ? "Aktif/Bisa Diklik" : "Disabled"}).`,
    );
    return { element, text: text.trim(), enabled };
  }
  return null;
}

// --- Pembukaan menu opsi listing ---
async function openListingMenu(page, listing, { matchAge = false } = {}) {
  await closeOverlays(page);
  logger.info(`[DEBUG] [CARI] Mencari tombol opsi titik tiga [...] untuk "${listing.title}"...`);
  const optionsButton = await findOptionsButton(page, listing, 80, { matchAge });
  if (!optionsButton) {
    logger.warn(
      `[DEBUG] [GAGAL] Tombol opsi titik tiga [...] tidak ditemukan untuk "${listing.title}".`,
    );
    return { opened: false, renewAction: null };
  }

  logger.info(`[DEBUG] [KLIK] Mengklik tombol opsi titik tiga [...] untuk "${listing.title}"`);
  await optionsButton.scrollIntoViewIfNeeded().catch(() => {});

  await optionsButton.click({ timeout: 3000 });
  const menuReady = await page
    .waitForFunction(
      () =>
        [...document.querySelectorAll('[role="menu"]')].some((element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        }),
      null,
      // Facebook dapat menampilkan spinner sebelum isi menu tersedia.
      { timeout: 15000 },
    )
    .then((handle) => {
      handle.dispose().catch(() => {});
      return true;
    })
    .catch(() => false);
  if (!menuReady) {
    logger.warn(`[DEBUG] [GAGAL] Menu dropdown tidak terbuka setelah klik opsi titik tiga.`);
    return { opened: false, renewAction: null };
  }
  logger.info(`[DEBUG] [STEP LOLOS] Menu dropdown berhasil terbuka.`);
  return { opened: true, renewAction: await findVisibleRenewAction(page) };
}

// --- Konfirmasi tambahan dari Facebook ---
async function clickConfirmationIfPresent(page) {
  const dialogs = await page.$$('[role="dialog"]').catch(() => []);
  let dialog = null;
  for (const candidate of dialogs) {
    if (await candidate.isVisible().catch(() => false)) {
      dialog = candidate;
      break;
    }
  }
  if (!dialog) return false;

  const candidates = await dialog.$$(MENU_ITEM_SELECTOR).catch(() => []);
  for (const candidate of candidates) {
    if (!(await candidate.isVisible().catch(() => false))) continue;
    const text = normalizeTitle(await candidate.innerText().catch(() => ""));
    const value = text;
    if (
      ![
        "perbarui",
        "renew",
        "perbarui penawaran",
        "renew listing",
        "perbarui tawaran",
        "renew offer",
        "ya",
        "yes",
        "konfirmasi",
        "confirm",
        "lanjutkan",
        "continue",
      ].includes(value)
    ) {
      continue;
    }
    const ariaDisabled = await candidate.getAttribute("aria-disabled");
    const disabled = await candidate.getAttribute("disabled");
    if (ariaDisabled === "true" || disabled !== null) continue;
    logger.info(`[DEBUG] [KLIK] Modal dialog muncul, mengklik konfirmasi: "${value}"`);
    await candidate.click({ timeout: 3000 });
    return true;
  }
  return false;
}

// --- Menunggu respons Facebook atau dialog konfirmasi ---
async function waitForRenewResponse(page, timeoutMs = 6500) {
  const response = await page
    .waitForFunction(
      (successText) => {
        const visible = (element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };
        const messages = document.querySelectorAll(
          '[role="alert"], [role="status"], [aria-live="polite"], [aria-live="assertive"]',
        );
        for (const message of messages) {
          const text = (message.innerText || "").toLowerCase();
          if (successText.some((indicator) => text.includes(indicator))) return "success";
        }
        const dialogs = document.querySelectorAll('[role="dialog"]');
        for (const dialog of dialogs) {
          if (!visible(dialog)) continue;
          const buttons = dialog.querySelectorAll('[role="button"], button');
          for (const button of buttons) {
            const text = (button.innerText || "").toLowerCase().trim();
            if (
              visible(button) &&
              button.getAttribute("aria-disabled") !== "true" &&
              !button.hasAttribute("disabled") &&
              [
                "perbarui",
                "renew",
                "perbarui penawaran",
                "renew listing",
                "perbarui tawaran",
                "renew offer",
                "ya",
                "yes",
                "konfirmasi",
                "confirm",
                "lanjutkan",
                "continue",
              ].includes(text)
            )
              return "confirmation";
          }
        }
        return false;
      },
      SUCCESS_TEXT,
      { timeout: timeoutMs },
    )
    .catch(() => null);
  if (!response) return null;
  try {
    return await response.jsonValue();
  } finally {
    await response.dispose().catch(() => {});
  }
}

async function waitForSuccessSignal(page, timeoutMs = 6500) {
  return page
    .waitForFunction(
      (successText) => {
        const elements = document.querySelectorAll(
          '[role="alert"], [role="status"], [aria-live="polite"], [aria-live="assertive"]',
        );
        for (const element of elements) {
          const text = (element.innerText || "").toLowerCase();
          const found = successText.find((indicator) => text.includes(indicator));
          if (found) return found;
        }
        return false;
      },
      SUCCESS_TEXT,
      { timeout: timeoutMs },
    )
    .then((handle) => {
      handle.dispose().catch(() => {});
      return true;
    })
    .catch(() => false);
}

// --- Verifikasi cooldown setelah reload ---
async function verifyRenewAfterReload(page, listing) {
  try {
    logger.info(
      `[DEBUG] [VERIFIKASI] Reload halaman selling untuk memastikan status "${listing.title}"...`,
    );
    await page.goto(SELLING_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
    // Tunggu tombol opsi kartu benar-benar tampil sebelum mencari target.
    const ready = await page.waitForFunction(
      () =>
        [
          ...document.querySelectorAll(
            '[aria-label^="Opsi lainnya untuk"], [aria-label^="More options for"]',
          ),
        ].some((button) => {
          const rect = button.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        }),
      null,
      { timeout: 15000 },
    );
    await ready?.dispose?.();

    const menu = await openListingMenu(page, listing, { matchAge: false });
    const renewUnavailable = Boolean(menu.opened && isCooldownAction(menu.renewAction));
    let reason = "menu-not-found";
    if (menu.opened) {
      if (!menu.renewAction) reason = "renew-action-missing";
      else if (renewUnavailable) reason = "cooldown-active";
      else if (!menu.renewAction.enabled) reason = "disabled-without-confirmed-cooldown";
      else reason = "renew-still-enabled";
    }
    await closeOverlays(page);
    return { renewUnavailable, reason };
  } catch (error) {
    await closeOverlays(page).catch(() => {});
    logger.warn(
      `[DEBUG] [VERIFIKASI] Gagal verifikasi post-reload "${listing.title}": ${error.message}.`,
    );
    return { renewUnavailable: false, reason: `verify-error:${error.message}` };
  }
}

async function renewListing(page, listing, { beforeClick = async () => {} } = {}) {
  if (!page.url().includes("/marketplace/you/selling")) {
    await page.goto(SELLING_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
    await delay(1200);
  }

  // --- Pembukaan menu dan pemeriksaan opsi perbarui ---
  logger.info(`[DEBUG] [MENU] Membuka opsi titik tiga [...] untuk "${listing.title}"...`);
  const menu = await openListingMenu(page, listing, { matchAge: true });

  if (menu.opened && menu.renewAction) {
    // Tombol nonaktif tidak selalu berarti cooldown; jangan lakukan tindakan.
    if (!menu.renewAction.enabled) {
      const reason = isCooldownAction(menu.renewAction) ? "cooldown-active" : "renew-disabled";
      logger.info(
        `[DEBUG] [SKIP] Opsi perbarui "${listing.title}" nonaktif (${menu.renewAction.text}; ${reason}).`,
      );
      await closeOverlays(page);
      return { success: false, reason };
    }

    // --- Pencatatan niat dan klik perbarui ---
    logger.info(`[DEBUG] [KLIK] Mengklik menu "${menu.renewAction.text || "Perbarui"}"`);
    // Simpan niat sebelum klik agar hasil ambigu atau proses terputus tidak diulang buta.
    await beforeClick();
    let onBumpResponse;
    const bumpResponse = new Promise((resolve) => {
      onBumpResponse = (response) => {
        const request = response.request();
        if (
          request.method() === "POST" &&
          response.url().includes("/api/graphql/") &&
          new URLSearchParams(request.postData() || "").get("fb_api_req_friendly_name") ===
            "useCometMarketplaceBumpItemMutation"
        )
          resolve("network");
      };
      page.on("response", onBumpResponse);
    });
    let response;
    try {
      await menu.renewAction.element.click({ timeout: 4000 });
      // Respons jaringan hanya mempercepat pemeriksaan; cooldown tetap wajib.
      response = await Promise.race([waitForRenewResponse(page), bumpResponse]);
    } finally {
      page.off("response", onBumpResponse);
    }
    if (response === "network")
      logger.info(`[DEBUG] Respons pembaruan diterima; memeriksa cooldown.`);
    const confirmed = response === "confirmation" && (await clickConfirmationIfPresent(page));
    const successSignal =
      response === "success" || (confirmed && (await waitForSuccessSignal(page)));

    // --- Pemeriksaan hasil sundul ---
    // Toast mempercepat pemeriksaan, tetapi sukses hanya dicatat jika kartu
    // yang sama menampilkan cooldown setelah reload.
    if (successSignal)
      logger.info(`[DEBUG] Facebook menampilkan sinyal sukses; memeriksa cooldown.`);
    const reloadCheck = await verifyRenewAfterReload(page, listing);
    if (isRenewVerified({ renewUnavailable: reloadCheck.renewUnavailable })) {
      logger.info(
        `[DEBUG] [STEP LOLOS] Sundul terverifikasi via cooldown post-reload (${reloadCheck.reason}).`,
      );
      return { success: true, reason: "post-reload-cooldown" };
    }

    logger.warn(
      `[DEBUG] [TIDAK TERVERIFIKASI] Klik berhasil, tetapi cooldown "${listing.title}" belum terverifikasi (${reloadCheck.reason}).`,
    );
    return { success: false, reason: "unverified" };
  }

  await closeOverlays(page);
  logger.warn(`[DEBUG] Menu perbarui tidak ditemukan untuk "${listing.title}"; sundul dilewati.`);
  return { success: false, reason: "renew-action-not-found" };
}

// --- Pencocokan judul dan harga dengan katalog aktif ---
function evaluateSundulTarget(listing, recentKeys, localListings) {
  const eligibility = evaluateListingEligibility(listing, { recentKeys });
  if (!eligibility.eligible) return eligibility;
  if (!listing.listingId) return { ...eligibility, eligible: false, reason: "missing-listing-id" };

  const match = findBestListingMatch(listing.title, localListings, 0.75);
  if (!match) return { ...eligibility, eligible: false, reason: "not-in-catalog" };

  const facebookPrice = parseRupiah(listing.priceText);
  const catalogPrice = parseRupiah(match.listing.price);
  if (facebookPrice === null || catalogPrice === null) {
    return { ...eligibility, eligible: false, reason: "price-unavailable" };
  }
  if (facebookPrice !== catalogPrice) {
    return { ...eligibility, eligible: false, reason: "price-mismatch" };
  }
  return eligibility;
}

function selectTargets({ autoMode, titles, listings, recentKeys, localListings = [] }) {
  if (autoMode) {
    const selectedKeys = new Set();

    return listings
      .map((listing) => ({
        listing,
        eligibility: evaluateSundulTarget(listing, recentKeys, localListings),
      }))
      .filter((entry) => {
        if (!entry.eligibility.eligible) return false;
        if (selectedKeys.has(entry.eligibility.key)) return false;
        selectedKeys.add(entry.eligibility.key);
        return true;
      });
  }

  const selected = [];
  const selectedKeys = new Set();
  for (const title of titles) {
    const best = findBestListingMatch(title, listings);
    if (!best) continue;
    const eligibility = evaluateSundulTarget(best.listing, recentKeys, localListings);
    if (!eligibility.eligible) continue;
    if (selectedKeys.has(eligibility.key)) continue;
    selectedKeys.add(eligibility.key);
    selected.push({ listing: best.listing, eligibility });
  }
  return selected;
}

async function processAccount(account, cli) {
  const browser = new BrowserManager({
    accountName: account.name,
    userDataDir: account.profileDir,
  });
  currentBrowser = browser;

  try {
    // --- Pembukaan browser dan pemeriksaan akun ---
    const page = await browser.init({ headless: process.env.HEADLESS === "true" });
    logger.info(`Menuju Dashboard Tawaran Anda: ${SELLING_URL}`);
    await page.goto(SELLING_URL, { waitUntil: "domcontentloaded", timeout: 60000 });
    // Jangan memindai sebelum kartu atau pesan pembatasan Facebook tampil.
    const ready = await page.waitForFunction(
      (indicators) => {
        const body = (document.body?.innerText || "").toLowerCase();
        if (
          indicators.some(
            (indicator) => indicator.length >= 10 && body.includes(indicator.toLowerCase()),
          )
        )
          return true;
        if (
          /no listings yet|you have no listings|belum ada tawaran|anda belum memiliki tawaran/.test(
            body,
          )
        )
          return true;
        return [
          ...document.querySelectorAll(
            '[aria-label^="Opsi lainnya untuk"], [aria-label^="More options for"]',
          ),
        ].some((button) => {
          const rect = button.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        });
      },
      SELECTORS.RESTRICTION_INDICATORS,
      { timeout: 30000 },
    );
    await ready.dispose();

    const restriction = await detectRestriction(page);
    if (restriction) {
      logger.warn(`STOP: Marketplace membatasi akun ini: "${restriction}".`);
      return {
        successCount: 0,
        attemptedCount: 0,
        failedCount: 0,
        unverifiedCount: 0,
        skippedCount: 0,
        restricted: true,
      };
    }

    // --- Persiapan riwayat dan katalog aktif ---
    logger.info("Memindai kartu listing Facebook dan mencocokkan dengan katalog aktif aplikasi...");
    // Skala target scan dengan kebutuhan: judul spesifik tak perlu sapu 250 kartu.
    const scanTarget = cli.autoMode
      ? 250
      : Math.min(250, Math.max(30, (cli.titles || []).length * 10));
    const recentRenewals = DataService.getRecentMarketplaceRenewals(account.id, 7);
    const pendingRenewals = DataService.getPendingMarketplaceRenewals(account.id);
    const recentKeys = new Set([
      ...recentRenewals.map((renewal) => renewal.listing_key),
      ...pendingRenewals.map((renewal) => renewal.listing_key),
    ]);
    const localListings = (await DataService.getListings()).filter(
      (l) => l.isActive !== false && l.postMarketplace !== false,
    );
    // --- Pemeriksaan ulang sundul yang belum terverifikasi ---
    // Pending diperiksa ulang tanpa klik; tetap diblokir bila belum terverifikasi.
    let unverifiedCount = 0;
    for (const pending of pendingRenewals) {
      if (cli.dryRun) {
        unverifiedCount += 1;
        logger.warn(`Sundul "${pending.title}" masih menunggu verifikasi; dilewati.`);
        continue;
      }
      const check = await verifyRenewAfterReload(page, {
        title: pending.title,
        listingId: pending.listing_key,
        priceText: pending.price_text,
      });
      if (check.renewUnavailable) {
        DataService.completeMarketplaceRenewal(account.id, pending.listing_key, pending.title);
        logger.success(`Sundul sebelumnya terverifikasi: "${pending.title}".`);
      } else {
        unverifiedCount += 1;
        logger.warn(
          `Sundul "${pending.title}" masih menunggu verifikasi (${check.reason}); dilewati.`,
        );
      }
    }

    // --- Pemindaian dan pemilihan target ---
    // Berhenti memindai jika jumlah target valid sudah mencukupi batas run.
    const listings = await discoverListings(page, scanTarget, {
      isComplete: cli.autoMode
        ? (discovered) =>
            selectTargets({ ...cli, listings: discovered, recentKeys, localListings }).length >=
            cli.maxActions
        : undefined,
    });
    const eligibleTargets = selectTargets({ ...cli, listings, recentKeys, localListings });
    const targets = eligibleTargets.slice(0, cli.maxActions);
    if (eligibleTargets.length > targets.length) {
      logger.info(
        `Dibatasi ke ${targets.length} dari ${eligibleTargets.length} target eligible ` +
          `(max ${cli.maxActions} per run). Sisa target akan dicoba pada run berikutnya.`,
      );
    }

    const eligibilitySummary = listings.reduce((summary, listing) => {
      const result = evaluateSundulTarget(listing, recentKeys, localListings);
      summary[result.reason] = (summary[result.reason] || 0) + 1;
      return summary;
    }, {});
    logger.info(
      `Hasil scan: ${listings.length} kartu FB, ${eligibleTargets.length} eligible (sesuai katalog aktif ${localListings.length} produk). ` +
        `Status: ${JSON.stringify(eligibilitySummary)}.`,
    );

    for (const listing of listings) {
      const el = evaluateSundulTarget(listing, recentKeys, localListings);
      if (!el.eligible) {
        logger.info(
          `[DEBUG] [SCAN SKIP] "${listing.title}" -> Belum eligible (${el.reason}, harga FB: ${listing.priceText || "tidak terbaca"}, umur: ${el.ageDays ?? "unknown"} hari).`,
        );
      } else {
        logger.info(
          `[DEBUG] [SCAN SIAP] "${listing.title}" -> SIAP DISUNDUL (Umur: ${el.ageDays} hari, DirectTip: ${listing.hasDirectRenew ? "YA" : "TIDAK"}).`,
        );
      }
    }
    // --- Hasil simulasi tanpa tindakan Facebook ---
    if (cli.dryRun) {
      for (const listing of listings) {
        const eligibility = evaluateListingEligibility(listing, { recentKeys });
        if (eligibility.reason === "unknown-age" || eligibility.reason === "too-new") {
          logger.info(
            `Dry run skip ${eligibility.reason}: "${listing.title}" ` +
              `(teks umur: "${listing.ageText || "kosong"}").`,
          );
        }
      }
      logger.info(`Dry run selesai. Tidak ada tombol Facebook yang diklik.`);
      return {
        successCount: 0,
        attemptedCount: 0,
        failedCount: 0,
        unverifiedCount,
        skippedCount: 0,
        restricted: false,
      };
    }

    // --- Proses sundul dan pencatatan hasil ---
    let successCount = 0;
    let attemptedCount = 0;
    let failedCount = 0;
    let skippedCount = 0;
    for (let index = 0; index < targets.length; index += 1) {
      const { listing, eligibility } = targets[index];
      attemptedCount += 1;

      logger.info(
        `[${index + 1}/${targets.length}] Renew "${listing.title}" ` +
          `(umur ${eligibility.ageDays} hari, target_id ${eligibility.key}, harga ${listing.priceText}).`,
      );
      logger.info(
        `[DEBUG] [METODE] Kartu: tombol opsi terlihat; ID: target_id; aksi: klik menu sekali; verifikasi: cooldown setelah reload.`,
      );
      let pendingStarted = false;
      const result = await renewListing(page, listing, {
        beforeClick: () => {
          DataService.startMarketplaceRenewal(
            account.id,
            buildListingKey(listing),
            listing.title,
            listing.priceText,
          );
          pendingStarted = true;
        },
      }).catch((error) => ({
        success: false,
        reason: `error:${error.message}`,
      }));

      if (!result.success) {
        if (pendingStarted) {
          unverifiedCount += 1;
          logger.warn(
            `Sundul "${listing.title}" belum terverifikasi setelah klik (${result.reason}); batch dihentikan tanpa mengulang.`,
          );
          break;
        }
        if (["cooldown-active", "renew-disabled"].includes(result.reason)) skippedCount += 1;
        else failedCount += 1;
        logger.warn(`Sundul "${listing.title}" tidak berhasil diverifikasi: ${result.reason}.`);
        continue;
      }

      const key = buildListingKey(listing);
      DataService.completeMarketplaceRenewal(account.id, key, listing.title);
      recentKeys.add(key);
      successCount += 1;
      logger.success(`Sundul terverifikasi: "${listing.title}" (${result.reason}).`);
    }

    return {
      successCount,
      attemptedCount,
      failedCount,
      unverifiedCount,
      skippedCount,
      restricted: false,
    };
  } finally {
    await browser.close().catch(() => {});
  }
}
let currentBrowser = null;

// --- Penutupan browser saat proses dihentikan ---
async function gracefulShutdown(signal) {
  logger.info(`Menerima sinyal ${signal}. Menutup browser...`);
  try {
    if (currentBrowser) {
      await currentBrowser.close();
    }
  } catch (e) {}
  process.exit(0);
}
process.on("SIGINT", gracefulShutdown);
process.on("SIGTERM", gracefulShutdown);

// --- Ringkasan hasil seluruh akun ---
function summarizeSundul({
  successCount,
  attemptedCount,
  failedCount,
  unverifiedCount,
  skippedCount,
  failedAccounts,
  restrictedAccounts,
  dryRun,
}) {
  const hasErrors =
    failedCount > 0 || unverifiedCount > 0 || failedAccounts > 0 || restrictedAccounts > 0;
  let status;
  if (dryRun && failedAccounts === 0 && restrictedAccounts === 0) status = "dry_run";
  else if (successCount > 0 && (hasErrors || skippedCount > 0)) status = "partial";
  else if (hasErrors) status = unverifiedCount > 0 ? "unverified" : "failed";
  else if (successCount > 0) status = "success";
  else if (skippedCount > 0) status = "skipped";
  else status = "no_targets";
  return {
    status,
    success: ["success", "skipped", "no_targets", "dry_run"].includes(status),
    successCount,
    attemptedCount,
    failedCount,
    unverifiedCount,
    skippedCount,
    failedAccounts,
    restrictedAccounts,
  };
}

async function processSundul(argv = process.argv.slice(2)) {
  const cli = parseCliArgs(argv);
  if (!cli.autoMode && cli.titles.length === 0) {
    throw new Error("Dibutuhkan argument --auto atau --titles=judul1,judul2");
  }

  const accounts = await getAccountsToProcess();
  if (accounts.length === 0) throw new Error("Tidak ada akun aktif yang ditautkan.");

  let globalSuccessCount = 0;
  let globalAttemptedCount = 0;
  let failedAccounts = 0;
  let restrictedAccounts = 0;
  let failedCount = 0;
  let unverifiedCount = 0;
  let skippedCount = 0;
  for (let index = 0; index < accounts.length; index += 1) {
    const account = accounts[index];
    logger.info(`[AKUN ${index + 1}/${accounts.length}] Memulai Sundul untuk ${account.name}.`);
    try {
      const result = await processAccount(account, cli);
      globalSuccessCount += result.successCount;
      globalAttemptedCount += result.attemptedCount;
      failedCount += result.failedCount;
      unverifiedCount += result.unverifiedCount;
      skippedCount += result.skippedCount;
      if (result.restricted) {
        restrictedAccounts += 1;
      } else {
        const message = `Sundul ${account.name}: terverifikasi ${result.successCount}/${result.attemptedCount}, gagal ${result.failedCount}, belum terverifikasi ${result.unverifiedCount}, dilewati ${result.skippedCount}.`;
        if (result.failedCount || result.unverifiedCount) logger.warn(message);
        else logger.info(message);
      }
      if (result.unverifiedCount > 0) {
        logger.warn(
          `Sundul dihentikan pada akun ${account.name} karena ada pembaruan yang belum terverifikasi.`,
        );
        break;
      }
    } catch (error) {
      failedAccounts += 1;
      logger.error(`Kesalahan bot Sundul untuk ${account.name}`, error);
    }
  }

  const result = summarizeSundul({
    successCount: globalSuccessCount,
    attemptedCount: globalAttemptedCount,
    failedCount,
    unverifiedCount,
    skippedCount,
    failedAccounts,
    restrictedAccounts,
    dryRun: cli.dryRun,
  });
  const summary = `Status ${result.status}; terverifikasi ${globalSuccessCount}/${globalAttemptedCount}, gagal ${failedCount}, belum terverifikasi ${unverifiedCount}, dilewati ${skippedCount}, akun gagal ${failedAccounts}, akun dibatasi ${restrictedAccounts}.`;
  if (result.status === "success") logger.success(`Sundul selesai. ${summary}`);
  else if (!result.success) logger.error(`Sundul selesai dengan masalah. ${summary}`);
  else logger.info(`Sundul selesai. ${summary}`);
  return result;
}

if (require.main === module) {
  processSundul()
    .then((result) => {
      if (!result.success) process.exitCode = 1;
    })
    .catch((error) => {
      logger.error("Proses Sundul gagal", error);
      process.exitCode = 1;
    });
}

module.exports = {
  discoverListings,
  parseCliArgs,
  processSundul,
  renewListing,
  selectTargets,
  summarizeSundul,
};

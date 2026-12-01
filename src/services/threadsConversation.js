const { normalizeThreadsPostUrl } = require("./threadsReplies");

async function readConversationPage(page, canonical) {
  const pathname = new URL(canonical).pathname;
  return page.evaluate((rootPath) => {
    const rootTime = [...document.querySelectorAll('a[href*="/post/"] time[datetime]')].find(
      (t) => t.closest("a")?.getAttribute("href")?.split("?")[0]?.replace(/\/$/, "") === rootPath,
    );
    const scope = rootTime?.closest('[aria-label="Column body"]');
    if (!rootTime || !scope) return null;
    const canonicalPath = (a) => {
      try {
        const u = new URL(a.href);
        return /^(?:www\.)?threads\.(?:com|net)$/i.test(u.hostname) &&
          /^\/@[^/]+\/post\/[A-Za-z0-9_-]+\/?$/.test(u.pathname)
          ? u.pathname.replace(/\/$/, "")
          : "";
      } catch {
        return "";
      }
    };
    const rootAnchor = rootTime.closest("a");
    rootAnchor.setAttribute("data-local-conversation-root", "true");
    function cardOf(anchor, root = false) {
      let n = anchor;
      for (let depth = 0; n && n !== scope && depth < 13; depth++, n = n.parentElement) {
        const anchors = [...n.querySelectorAll('a[href*="/post/"] time[datetime]')].map((t) =>
          t.closest("a"),
        );
        const next = anchors.find(
          (a) =>
            a !== anchor && anchor.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING,
        );
        const spans = [...n.querySelectorAll('span[dir="auto"]')].filter((el) => {
          const link = el.closest("a");
          return (
            !el.closest('button,[role="button"]') &&
            (!link || canonicalPath(link) === canonicalPath(anchor)) &&
            !el.contains(anchor) &&
            anchor.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING &&
            (!next || el.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING)
          );
        });
        for (const span of spans) {
          const clone = span.cloneNode(true);
          clone.querySelectorAll('time,button,[role="button"]').forEach((el) => el.remove());
          const text = (clone.textContent || "").replace(/\s+/g, " ").trim();
          if (
            text &&
            !/^(?:·|author|penulis|translate|terjemahkan)$/i.test(text) &&
            !/^(?:replying to|membalas)\b/i.test(text)
          )
            return { card: n, body: text.slice(0, 4000) };
        }
        if (!root && anchors.length > 1) break;
      }
      return null;
    }
    const rootCard = cardOf(rootAnchor, true);
    if (!rootCard) return null;
    const quotePaths = new Set();
    for (const t of scope.querySelectorAll('a[href*="/post/"] time[datetime]')) {
      const anchor = t.closest("a");
      const path = canonicalPath(anchor);
      const card = path === rootPath ? rootCard : cardOf(anchor);
      if (!card) continue;
      for (const nested of card.card.querySelectorAll('a[href*="/post/"] time[datetime]')) {
        const nestedPath = canonicalPath(nested.closest("a"));
        if (nestedPath && nestedPath !== path && nestedPath !== rootPath)
          quotePaths.add(nestedPath);
      }
    }
    function hasOwnImage(anchor) {
      for (
        let node = anchor, depth = 0;
        node && node !== scope && depth < 12;
        node = node.parentElement, depth++
      ) {
        if (node.querySelectorAll('a[href*="/post/"] time[datetime]').length > 1) break;
        if (
          [...node.querySelectorAll("img")].some((img) => {
            const rect = img.getBoundingClientRect();
            const link = img.closest('a[href*="/post/"]');
            return (
              rect.width >= 180 &&
              rect.height >= 120 &&
              img.naturalWidth >= 180 &&
              img.naturalHeight >= 120 &&
              (!link || canonicalPath(link) === canonicalPath(anchor))
            );
          })
        )
          return true;
      }
      return false;
    }
    const items = [];
    const seen = new Set();
    for (const t of scope.querySelectorAll('a[href*="/post/"] time[datetime]')) {
      try {
        const anchor = t.closest("a");
        const postPath = canonicalPath(anchor);
        const match = postPath.match(/^\/@([^/]+)\/post\/([A-Za-z0-9_-]+)$/);
        const dt = t.getAttribute("datetime");
        if (
          !match ||
          !dt ||
          !/^\d{4}-\d{2}-\d{2}T/.test(dt) ||
          !Number.isFinite(Date.parse(dt)) ||
          seen.has(postPath)
        )
          continue;
        const kind = postPath === rootPath ? "root" : quotePaths.has(postPath) ? "quote" : "reply";
        const card = kind === "root" ? rootCard : cardOf(anchor);
        let branchKey = null;
        if (kind === "reply") {
          for (let n = anchor.parentElement; n && n !== scope; n = n.parentElement) {
            const anchors = [...n.querySelectorAll('a[href*="/post/"] time[datetime]')]
              .map((x) => canonicalPath(x.closest("a")))
              .filter((path) => path && !quotePaths.has(path));
            const unique = [...new Set(anchors)];
            if (unique.includes(rootPath)) break;
            if (unique.length >= 2 && unique.length <= 8) {
              branchKey = `https://www.threads.com${unique[0]}`;
              break;
            }
            if (unique.length > 8) break;
          }
        }
        seen.add(postPath);
        items.push({
          url: `https://www.threads.com${postPath}`,
          author: decodeURIComponent(match[1]).slice(0, 100),
          body: card?.body || "",
          publishedAt: new Date(dt).toISOString(),
          kind,
          branchKey,
          hasImage: hasOwnImage(anchor),
        });
        if (items.length >= 100) break;
      } catch {
        /* Unreadable entries are omitted. */
      }
    }
    return {
      items,
      empty: /^(no replies yet|belum ada balasan)\.?$/im.test(
        /** @type {HTMLElement} */ (scope).innerText || "",
      ),
    };
  }, pathname);
}

async function readThreadsConversation(page, postUrl) {
  const canonical = normalizeThreadsPostUrl(postUrl);
  if (!canonical) throw new Error("URL posting Threads tidak valid.");
  await page.goto(canonical, { waitUntil: "domcontentloaded", timeout: 60_000 });
  if (normalizeThreadsPostUrl(page.url()) !== canonical)
    throw new Error("Posting yang diminta tidak terbuka atau sesi perlu login ulang.");
  await page.waitForFunction(
    (path) =>
      [...document.querySelectorAll('a[href*="/post/"] time[datetime]')].some(
        (t) =>
          t.closest("a")?.getAttribute("href")?.split("?")[0]?.replace(/\/$/, "") === path &&
          t.closest('[aria-label="Column body"]'),
      ),
    new URL(canonical).pathname,
    { timeout: 20_000 },
  );
  const results = new Map();
  let expansions = 0;
  let reason = "Batas scroll tercapai.";
  for (let step = 0; step < 30; step++) {
    const snapshot = await readConversationPage(page, canonical);
    if (!snapshot) {
      reason = "Struktur posting tidak dapat dipastikan.";
      break;
    }
    for (const item of snapshot.items) if (!results.has(item.url)) results.set(item.url, item);
    if (results.size >= 100) {
      reason = "Batas 100 posting dan balasan tercapai.";
      break;
    }
    if (snapshot.empty) {
      reason = "Threads menampilkan belum ada balasan.";
      break;
    }
    const rootAnchor = page
      .locator('a[data-local-conversation-root="true"] time[datetime]')
      .first();
    const column = page.locator('[aria-label="Column body"]').filter({ has: rootAnchor }).first();
    const buttons = column
      .locator(
        '[role="button"]:visible:not([data-local-read-expanded]),button:visible:not([data-local-read-expanded])',
      )
      .filter({ hasText: /^(show replies|lihat balasan)$/i });
    const button = buttons.first();
    if (expansions < 10 && (await button.count())) {
      const before = await column.locator('a[href*="/post/"] time[datetime]').count();
      const token = `read-${++expansions}`;
      try {
        await button.evaluate(
          (el, value) => el.setAttribute("data-local-read-expanded", value),
          token,
          { timeout: 8_000 },
        );
        await column.locator(`[data-local-read-expanded="${token}"]`).click({ timeout: 10_000 });
        if (normalizeThreadsPostUrl(page.url()) !== canonical) {
          reason = "Threads membuka halaman lain; pembacaan dihentikan.";
          break;
        }
        await page.waitForFunction(
          ({ path, token, count }) => {
            const root = [...document.querySelectorAll('a[href*="/post/"] time[datetime]')].find(
              (t) =>
                t.closest("a")?.getAttribute("href")?.split("?")[0]?.replace(/\/$/, "") === path,
            );
            const scope = root?.closest('[aria-label="Column body"]');
            const button = /** @type {HTMLElement | null} */ (
              scope?.querySelector(`[data-local-read-expanded="${token}"]`)
            );
            return (
              scope &&
              (!button ||
                !/^(show replies|lihat balasan)$/i.test((button.innerText || "").trim()) ||
                !button.getClientRects().length ||
                scope.querySelectorAll('a[href*="/post/"] time[datetime]').length > count)
            );
          },
          { path: new URL(canonical).pathname, token, count: before },
          { timeout: 8_000 },
        );
      } catch (error) {
        if (process.env.THREADS_CONVERSATION_DEBUG === "1")
          console.warn(
            `[THREADS CONVERSATION] ${error.name}: ${String(error.message || "").split("\n")[0]}`,
          );
        reason =
          error.name === "TimeoutError"
            ? "Sebagian balasan tidak dapat dibuka sebelum batas waktu."
            : "Pemeriksaan balasan terhenti karena kesalahan halaman.";
        break;
      }
      continue;
    }
    const before = await page.evaluate(() => {
      const y = window.scrollY;
      const count = document.querySelectorAll('a[href*="/post/"] time[datetime]').length;
      window.scrollBy({ top: Math.max(1, Math.floor(innerHeight * 0.7)), behavior: "instant" });
      return { y, count };
    });
    try {
      await page.waitForFunction(
        ({ y, count }) =>
          scrollY > y ||
          document.querySelectorAll('a[href*="/post/"] time[datetime]').length > count,
        before,
        { timeout: 8_000 },
      );
    } catch (error) {
      if (error.name !== "TimeoutError") throw error;
      reason = "Halaman tidak memuat atau tidak bergeser lagi sebelum batas waktu.";
      break;
    }
  }
  if (normalizeThreadsPostUrl(page.url()) === canonical) {
    const finalSnapshot = await readConversationPage(page, canonical);
    for (const item of finalSnapshot?.items || []) {
      if (results.size >= 100) break;
      if (!results.has(item.url)) results.set(item.url, item);
    }
  }
  if (!results.has(canonical)) throw new Error("Posting utama tidak dapat dibaca dengan pasti.");
  if (expansions >= 10) reason += " Batas 10 pembukaan balasan tercapai.";
  return { results: [...results.values()], reason, expansions };
}
module.exports = { readConversationPage, readThreadsConversation };

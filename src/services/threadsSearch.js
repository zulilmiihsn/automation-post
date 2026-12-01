async function searchVisibleThreads(page, query) {
  const params = new URLSearchParams({ q: query, filter: "recent" });
  await page.goto(`https://www.threads.com/search?${params}`, {
    waitUntil: "domcontentloaded",
    timeout: 60_000,
  });
  if (/\/(login|accounts|challenge)(\/|\?|$)/i.test(page.url()))
    throw new Error("Sesi Threads memerlukan login ulang.");
  await page.waitForFunction(
    () => {
      const hasPost = Boolean(document.querySelector('a[href*="/post/"] time[datetime]'));
      const empty = /^(no results\.?|tidak ada hasil\.?)$/im.test(document.body?.innerText || "");
      return hasPost || empty;
    },
    null,
    { timeout: 20_000 },
  );
  return readThreadsPage(page, false);
}

async function readThreadsPage(page, viewportOnly, includeImages = false) {
  return page.evaluate(
    ({ onlyViewport, withImages }) => {
      const results = [];
      const seen = new Set();
      for (const time of document.querySelectorAll('a[href*="/post/"] time[datetime]')) {
        try {
          const anchor = time.closest("a");
          const url = new URL(anchor.href);
          const rect = anchor.getBoundingClientRect();
          const match = url.pathname.match(/^\/@([^/]+)\/post\/([A-Za-z0-9_-]+)\/?$/);
          if (!match || !/(^|\.)threads\.(com|net)$/i.test(url.hostname)) continue;
          const rawDate = time.getAttribute("datetime");
          if (!rawDate || !/^\d{4}-\d{2}-\d{2}T/.test(rawDate)) continue;
          const date = new Date(rawDate);
          if (!Number.isFinite(date.getTime())) continue;
          const postUrl = `https://www.threads.com${url.pathname.replace(/\/$/, "")}`;
          if (seen.has(postUrl)) continue;
          /** @type {HTMLElement | null} */
          let node = anchor;
          let body = "";
          let card = null;
          for (let depth = 0; node && depth < 12; depth++, node = node.parentElement) {
            if (node.querySelectorAll('a[href*="/post/"] time').length !== 1) continue;
            const profile = [...node.querySelectorAll('a[href^="/@"]')].some(
              (a) =>
                a.getAttribute("href")?.replace(/\/$/, "").toLowerCase() ===
                `/@${match[1]}`.toLowerCase(),
            );
            if (!profile) continue;
            card = node;
            const spans = [...node.querySelectorAll('span[dir="auto"]')].filter(
              (el) =>
                !el.closest('a,button,[role="button"]') &&
                !el.contains(anchor) &&
                anchor.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING,
            );
            for (const span of spans) {
              const clone = /** @type {HTMLElement} */ (span.cloneNode(true));
              clone.querySelectorAll('time,button,[role="button"]').forEach((el) => el.remove());
              const text = (clone.textContent || "").replace(/\s+/g, " ").trim();
              if (
                text &&
                !/^(replying to|membalas)\b/i.test(text) &&
                text.toLowerCase() !== decodeURIComponent(match[1]).toLowerCase()
              ) {
                body = text;
                break;
              }
            }
            if (body) break;
          }
          let image = null;
          let hasImage = false;
          if (withImages && card) {
            for (
              let parent = card, depth = 0;
              parent && depth < 4;
              parent = parent.parentElement, depth++
            ) {
              if (parent.querySelectorAll('a[href*="/post/"] time').length !== 1) break;
              const img = [...parent.querySelectorAll("img")].find((el) => {
                const bounds = el.getBoundingClientRect();
                return (
                  bounds.width >= 180 &&
                  bounds.height >= 120 &&
                  el.naturalWidth >= 180 &&
                  el.naturalHeight >= 120
                );
              });
              if (!img) continue;
              hasImage = true;
              const bounds = img.getBoundingClientRect();
              const left = Math.max(0, bounds.left),
                top = Math.max(0, bounds.top);
              const right = Math.min(innerWidth, bounds.right),
                bottom = Math.min(innerHeight, bounds.bottom);
              if (right - left >= 120 && bottom - top >= 80) {
                img.setAttribute("data-local-ocr-post", postUrl);
                image = { postUrl };
              }
              break;
            }
          }
          const anchorVisible =
            rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth;
          if (onlyViewport && !anchorVisible && !image) continue;
          if (!body && !hasImage) continue;
          seen.add(postUrl);
          results.push({
            url: postUrl,
            author: decodeURIComponent(match[1]).slice(0, 100),
            body: body.slice(0, 4000),
            publishedAt: date.toISOString(),
            ...(withImages ? { image, hasImage } : {}),
          });
          if (results.length >= 25) break;
        } catch {
          /* Malformed items are not shown as verified results. */
        }
      }
      const empty = /^(no results\.?|tidak ada hasil\.?)$/im.test(document.body?.innerText || "");
      return { results, empty: empty && results.length === 0 };
    },
    { onlyViewport: viewportOnly, withImages: includeImages },
  );
}
module.exports = { searchVisibleThreads, readThreadsPage };

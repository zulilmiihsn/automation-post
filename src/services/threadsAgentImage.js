const { normalizeThreadsPostUrl } = require("./threadsReplies");
const { readImageText } = require("./threadsOcr");

// A single, previously observed post; capture only an image in its own card.
async function inspectPostImage(page, postUrl) {
  const canonical = normalizeThreadsPostUrl(postUrl);
  if (!canonical) throw new Error("URL posting tidak valid.");
  await page.goto(canonical, { waitUntil: "domcontentloaded", timeout: 60_000 });
  if (normalizeThreadsPostUrl(page.url()) !== canonical)
    throw new Error("Posting yang diminta tidak terbuka.");
  const rootPath = new URL(canonical).pathname;
  await page.waitForFunction(
    (path) =>
      [...document.querySelectorAll('a[href*="/post/"] time[datetime]')].some(
        (t) => t.closest("a")?.getAttribute("href")?.split("?")[0]?.replace(/\/$/, "") === path,
      ),
    rootPath,
    { timeout: 20_000 },
  );
  const found = await page.evaluate(
    ({ path, canonical }) => {
      const time = [...document.querySelectorAll('a[href*="/post/"] time[datetime]')].find(
        (t) => t.closest("a")?.getAttribute("href")?.split("?")[0]?.replace(/\/$/, "") === path,
      );
      const anchor = time?.closest("a");
      /** @type {HTMLElement | null} */
      let node = anchor || null;
      for (let depth = 0; node && depth < 12; depth++, node = node.parentElement) {
        const times = [...node.querySelectorAll('a[href*="/post/"] time[datetime]')];
        if (times.length > 1) break;
        const image = [...node.querySelectorAll("img")].find((img) => {
          const rect = img.getBoundingClientRect();
          const link = img.closest('a[href*="/post/"]');
          return (
            rect.width >= 180 &&
            rect.height >= 120 &&
            img.naturalWidth >= 180 &&
            img.naturalHeight >= 120 &&
            (!link || link.getAttribute("href")?.split("?")[0]?.replace(/\/$/, "") === path)
          );
        });
        if (image) {
          image.setAttribute("data-local-ocr-post", canonical);
          return true;
        }
      }
      return false;
    },
    { path: rootPath, canonical },
  );
  if (!found) return { status: "not_found", text: "" };
  const image = page.locator("img[data-local-ocr-post]").filter({ visible: true }).first();
  await image.scrollIntoViewIfNeeded({ timeout: 10_000 });
  return readImageText(page, { postUrl: canonical });
}
module.exports = { inspectPostImage };

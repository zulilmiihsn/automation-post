const { readThreadsPage } = require("./threadsSearch");
const { readImageText } = require("./threadsOcr");

// Only the selected visible feed is read. A scan is bounded and never interacts with posts.
async function readThreadsFeed(page, { targetType = "home", target = "", ocrEnabled = true } = {}) {
  let url = "https://www.threads.com/";
  if (
    targetType === "topic" &&
    typeof target === "string" &&
    target.trim() &&
    target.length <= 100
  ) {
    url += `search?${new URLSearchParams({ q: target.trim(), serp_type: "tags", filter: "recent" })}`;
  } else if (
    targetType === "search" &&
    typeof target === "string" &&
    target.trim() &&
    target.length <= 100
  ) {
    url += `search?${new URLSearchParams({ q: target.trim(), filter: "recent" })}`;
  } else if (
    targetType === "profile" &&
    typeof target === "string" &&
    /^[a-z0-9._]{1,30}$/i.test(target)
  ) {
    url += `@${target}`;
  } else if (targetType !== "home" || target !== "") throw new Error("Target Threads tidak valid.");
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
  if (/\/(login|accounts|challenge)(\/|\?|$)/i.test(page.url()))
    throw new Error("Sesi Threads memerlukan login ulang.");
  if (!/^https:\/\/(?:www\.)?threads\.(?:com|net)\//i.test(page.url()))
    throw new Error("Threads mengalihkan ke halaman yang tidak dikenal.");
  const opened = new URL(page.url());
  if (
    targetType === "topic" &&
    (opened.pathname !== "/search" ||
      opened.searchParams.get("serp_type") !== "tags" ||
      opened.searchParams.get("filter") !== "recent" ||
      opened.searchParams.get("q")?.toLowerCase() !== target.trim().toLowerCase())
  )
    throw new Error("Halaman topik terbaru yang diminta tidak terbuka.");
  if (
    targetType === "search" &&
    (opened.pathname !== "/search" ||
      opened.searchParams.get("filter") !== "recent" ||
      opened.searchParams.get("q")?.toLowerCase() !== target.trim().toLowerCase())
  )
    throw new Error("Halaman pencarian yang diminta tidak terbuka.");
  if (
    targetType === "profile" &&
    opened.pathname.replace(/\/$/, "").toLowerCase() !== `/@${target.toLowerCase()}`
  )
    throw new Error("Profil Threads yang diminta tidak terbuka.");
  await page.waitForFunction(
    () =>
      Boolean(document.querySelector('a[href*="/post/"] time[datetime]')) ||
      /^(no results\.?|tidak ada hasil\.?)$/im.test(document.body?.innerText || ""),
    null,
    { timeout: 20_000 },
  );
  const results = new Map();
  let reason = "Batas scroll tercapai.";
  for (let step = 0; step < 30; step++) {
    const current = await readThreadsPage(page, true, true);
    if (
      current.empty &&
      results.size === 0 &&
      (targetType === "topic" || targetType === "search")
    ) {
      reason = "Threads menampilkan tidak ada hasil.";
      break;
    }
    for (const post of current.results) {
      if (targetType === "profile" && post.author.toLowerCase() !== target.toLowerCase()) continue;
      if (!results.has(post.url)) results.set(post.url, post);
      const saved = results.get(post.url);
      if (ocrEnabled && post.hasImage && (!saved.ocr || saved.ocr.status === "not_visible")) {
        if (post.image) saved.ocr = await readImageText(page, post.image);
        else saved.ocr = { status: "not_visible", text: "" };
      }
      if (results.size === 25) break;
    }
    if (results.size === 25) {
      reason = "Batas 25 posting tercapai.";
      break;
    }
    const before = await page.evaluate(() => {
      const y = window.scrollY;
      const links = [...document.querySelectorAll('a[href*="/post/"] time[datetime]')].map(
        (t) => t.closest("a").href,
      );
      window.scrollBy({
        top: Math.max(1, Math.floor(window.innerHeight * 0.7)),
        behavior: "instant",
      });
      return { y, links };
    });
    try {
      await page.waitForFunction(
        ({ y, links }) =>
          window.scrollY > y ||
          [...document.querySelectorAll('a[href*="/post/"] time[datetime]')].some(
            (t) => !links.includes(t.closest("a").href),
          ),
        before,
        { timeout: 8_000 },
      );
    } catch (error) {
      if (error.name !== "TimeoutError") throw error;
      reason = "Feed tidak memuat atau tidak bergeser lagi sebelum batas waktu.";
      break;
    }
  }
  return { results: [...results.values()], reason };
}
module.exports = { readThreadsFeed };

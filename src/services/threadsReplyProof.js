const { normalizeThreadsPostUrl, getThreadsReplyAccountUsername } = require("./threadsReplies");
const { readThreadsPage } = require("./threadsSearch");

const normalizeText = (value) =>
  String(value || "")
    .replace(/\s+/g, " ")
    .trim();

function selectReplyCandidate(posts, { target, username, text, beforeUrls, submittedAt }) {
  const start = Date.parse(submittedAt);
  if (!Number.isFinite(start)) throw new Error("Waktu submit balasan tidak tersedia.");
  const known = new Set(beforeUrls.map(normalizeThreadsPostUrl).filter(Boolean));
  const candidates = new Map();
  for (const post of posts) {
    const url = normalizeThreadsPostUrl(post.url);
    const published = Date.parse(post.publishedAt);
    if (
      !url ||
      url === target ||
      known.has(url) ||
      decodeURIComponent(new URL(url).pathname.split("/")[1].slice(1)).toLowerCase() !==
        username.toLowerCase() ||
      post.author?.toLowerCase() !== username.toLowerCase() ||
      normalizeText(post.body) !== normalizeText(text) ||
      !Number.isFinite(published) ||
      published < Math.floor(start / 1000) * 1000 ||
      published > start + 120_000 ||
      published > Date.now() + 5000
    )
      continue;
    candidates.set(url, { ...post, url });
  }
  if (candidates.size > 1)
    throw new Error("Lebih dari satu balasan cocok; atribusi tidak dapat dipastikan.");
  return [...candidates.values()][0] || null;
}

async function assertAccount(page, username) {
  if ((await getThreadsReplyAccountUsername(page)).toLowerCase() !== username.toLowerCase())
    throw new Error("Akun berubah saat memverifikasi balasan.");
}

// On a reply's own permalink Threads renders the ancestor chain before the root.
// Require the requested target to be the immediately preceding timed post, not
// merely any earlier ancestor, sibling, quote or matching text on the page.
async function hasDirectParent(page, replyUrl, target) {
  if (normalizeThreadsPostUrl(page.url()) !== replyUrl) return false;
  return page.evaluate(
    ({ replyPath, parentPath }) => {
      const pathOf = (anchor) => {
        try {
          const url = new URL(anchor.href);
          return url.protocol === "https:" && /^(?:www\.)?threads\.(?:com|net)$/.test(url.hostname)
            ? url.pathname.replace(/\/$/, "")
            : null;
        } catch {
          return null;
        }
      };
      const roots = [...document.querySelectorAll('a[href*="/post/"] time[datetime]')].filter(
        (time) => pathOf(time.closest("a")) === replyPath && !time.closest('[role="dialog"]'),
      );
      if (roots.length !== 1) return false;
      const column = roots[0].closest('[aria-label="Column body"]');
      if (!column) return false;
      const chain = [...column.querySelectorAll('a[href*="/post/"] time[datetime]')];
      const index = chain.indexOf(roots[0]);
      if (index < 1 || pathOf(chain[index - 1].closest("a")) !== parentPath) return false;
      if (chain.filter((time) => pathOf(time.closest("a")) === parentPath).length !== 1)
        return false;
      for (
        let node = chain[index - 1].parentElement;
        node && node !== column;
        node = node.parentElement
      ) {
        if (node.contains(roots[0])) break;
        if (node.querySelectorAll('a[href*="/post/"] time[datetime]').length > 1) return false;
      }
      return true;
    },
    { replyPath: new URL(replyUrl).pathname, parentPath: new URL(target).pathname },
  );
}

async function verifyThreadsReplyPublication(page, context) {
  try {
    const { target, username, text } = context;
    if (
      !normalizeThreadsPostUrl(target) ||
      !normalizeText(text) ||
      !/^[a-z0-9._]{1,30}$/i.test(username)
    )
      throw new Error("Konteks verifikasi balasan tidak valid.");
    await page
      .getByRole("dialog")
      .filter({ visible: true })
      .waitFor({ state: "hidden", timeout: 15_000 });
    let candidate = null;
    const observed = new Map();
    for (let scan = 0; scan < 10; scan++) {
      if (normalizeThreadsPostUrl(page.url()) !== target)
        throw new Error("Halaman target berubah setelah submit.");
      await assertAccount(page, username);
      const snapshot = await readThreadsPage(page, true);
      for (const post of snapshot.results) observed.set(post.url, post);
      candidate = selectReplyCandidate([...observed.values()], context);
      if (candidate) break;
      // Only read/scroll while publication settles. Never navigate away from a
      // pending submit and never click Post again, including after a timeout.
      const previous = await page.evaluate(() => {
        const links = [...document.querySelectorAll('a[href*="/post/"] time[datetime]')].map(
          (time) => time.closest("a").href,
        );
        window.scrollBy({ top: innerHeight * 0.7, behavior: "instant" });
        return links;
      });
      await page
        .waitForFunction(
          (links) =>
            [...document.querySelectorAll('a[href*="/post/"] time[datetime]')].some(
              (time) => !links.includes(time.closest("a").href),
            ),
          previous,
          { timeout: 1500 },
        )
        .catch((error) => {
          if (error.name !== "TimeoutError") throw error;
        });
    }
    if (!candidate) throw new Error("URL balasan baru belum ditemukan dalam batas pembacaan.");
    // A fresh permalink load rules out a merely optimistic card in the composer.
    await page.goto(candidate.url, { waitUntil: "domcontentloaded", timeout: 25_000 });
    await page
      .getByText(text, { exact: true })
      .first()
      .waitFor({ state: "visible", timeout: 15_000 });
    await assertAccount(page, username);
    for (let check = 0; check < 8; check++) {
      await assertAccount(page, username);
      const confirmed = selectReplyCandidate((await readThreadsPage(page, false)).results, context);
      if (
        confirmed &&
        confirmed.url === candidate.url &&
        confirmed.publishedAt === candidate.publishedAt &&
        (await hasDirectParent(page, candidate.url, target))
      ) {
        return {
          replyUrl: candidate.url,
          reason:
            "Balasan baru cocok dengan akun, teks, waktu submit, dan induk pada permalink yang dimuat ulang.",
        };
      }
      // The reply can render before its ancestor chain finishes loading.
      // Wait for evidence to change, not another submit or an optimistic count.
      const previous = await page.locator('[aria-label="Column body"]').innerText();
      await page
        .waitForFunction(
          (value) =>
            /** @type {HTMLElement | null} */ (document.querySelector('[aria-label="Column body"]'))
              ?.innerText !== value,
          previous,
          { timeout: 1250 },
        )
        .catch((error) => {
          if (error.name !== "TimeoutError") throw error;
        });
    }
    throw new Error("Isi, waktu, akun, atau induk balasan pada permalink tidak cocok.");
  } catch (error) {
    return {
      replyUrl: null,
      reason: String(error.message || "Bukti balasan tidak tersedia.").slice(0, 500),
    };
  }
}
module.exports = { selectReplyCandidate, hasDirectParent, verifyThreadsReplyPublication };

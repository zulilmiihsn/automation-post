function normalizeThreadsPostUrl(value) {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      !/(^|\.)threads\.(com|net)$/i.test(url.hostname) ||
      !/^\/@[^/]+\/post\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)
    )
      return null;
    return `https://www.threads.com${url.pathname.replace(/\/$/, "")}`;
  } catch {
    return null;
  }
}

async function getThreadsReplyAccountUsername(page) {
  const profileLink = page
    .locator('[role="navigation"]')
    .first()
    .getByRole("link", { name: /^(profile|profil)(\s+(profile|profil))?$/i });
  await profileLink.waitFor({ state: "visible", timeout: 15_000 });
  const href = await profileLink.getAttribute("href");
  const match = String(href || "").match(/^\/@([^/?#]+)\/?$/);
  if (!match) throw new Error("Identitas profil Threads tidak dapat dipastikan.");
  return decodeURIComponent(match[1]);
}

async function readVisibleReplies(page, postUrl, ownUsername) {
  const canonical = normalizeThreadsPostUrl(postUrl);
  if (!canonical || !ownUsername) throw new Error("URL posting atau identitas akun tidak valid.");
  const postPath = new URL(canonical).pathname;
  const author = decodeURIComponent(postPath.split("/")[1].slice(1));
  if (author.toLowerCase() !== ownUsername.toLowerCase())
    throw new Error("Posting bukan milik akun Threads yang sedang login.");
  await page.goto(canonical, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.waitForFunction(
    ({ expected, owner }) => {
      const anchors = [...document.querySelectorAll('a[href*="/post/"] time')].map((time) =>
        time.closest("a"),
      );
      const pathOf = (anchor) =>
        anchor?.getAttribute("href")?.split("?")[0]?.replace(/\/$/, "") || "";
      if (!anchors.some((anchor) => pathOf(anchor) === expected)) return false;
      const empty = /^(no replies yet|belum ada balasan)$/im.test(document.body?.innerText || "");
      const reply = anchors.some((anchor) => {
        const path = pathOf(anchor);
        const match = path.match(/^\/@([^/]+)\/post\/[A-Za-z0-9_-]+$/);
        return (
          match &&
          path !== expected &&
          decodeURIComponent(match[1]).toLowerCase() !== owner.toLowerCase()
        );
      });
      return empty || reply;
    },
    { expected: postPath, owner: ownUsername },
    { timeout: 20_000 },
  );
  const data = await page.evaluate(
    ({ postPath: root, owner }) => {
      const results = [];
      const seen = new Set();
      const anchors = [...document.querySelectorAll('a[href*="/post/"] time')].map((t) =>
        t.closest("a"),
      );
      for (const anchor of anchors) {
        try {
          const url = new URL(anchor.href);
          const match = url.pathname.match(/^\/@([^/]+)\/post\/([A-Za-z0-9_-]+)\/?$/);
          if (!match || !/(^|\.)threads\.(com|net)$/i.test(url.hostname)) continue;
          const path = url.pathname.replace(/\/$/, "");
          if (
            path === root ||
            decodeURIComponent(match[1]).toLowerCase() === owner.toLowerCase() ||
            seen.has(path)
          )
            continue;
          /** @type {HTMLElement | null} */
          let node = anchor;
          let body = "";
          for (let depth = 0; node && depth < 12; depth++, node = node.parentElement) {
            if (node.querySelectorAll('a[href*="/post/"] time').length !== 1) continue;
            const profile = [...node.querySelectorAll('a[href^="/@"]')].some(
              (a) =>
                a.getAttribute("href")?.replace(/\/$/, "").toLowerCase() ===
                `/@${match[1]}`.toLowerCase(),
            );
            if (!profile) continue;
            const spans = [...node.querySelectorAll('span[dir="auto"]')].filter(
              (el) => !el.closest('a,button,[role="button"]'),
            );
            for (const span of spans) {
              const copy = /** @type {HTMLElement} */ (span.cloneNode(true));
              copy.querySelectorAll('a,time,button,[role="button"]').forEach((el) => el.remove());
              const value = (copy.textContent || "").replace(/\s+/g, " ").trim();
              if (value && value.toLowerCase() !== decodeURIComponent(match[1]).toLowerCase()) {
                body = value;
                break;
              }
            }
            if (body) break;
          }
          if (!body) continue;
          seen.add(path);
          results.push({
            url: `https://www.threads.com${path}`,
            author: decodeURIComponent(match[1]).slice(0, 100),
            body: body.slice(0, 4000),
            publishedAt: anchor.querySelector("time")?.getAttribute("datetime") || null,
          });
          if (results.length >= 100) break;
        } catch {
          /* Ignore malformed anchors. */
        }
      }
      return {
        replies: results,
        empty: /^(no replies yet|belum ada balasan)$/im.test(document.body?.innerText || ""),
      };
    },
    { postPath, owner: ownUsername },
  );
  return {
    replies: data.replies,
    status: data.empty && data.replies.length === 0 ? "empty" : "partial",
    message:
      data.empty && data.replies.length === 0
        ? "Threads menampilkan belum ada balasan."
        : "Hanya balasan yang sudah terlihat; balasan tersembunyi atau belum dimuat mungkin tidak tercakup.",
  };
}
module.exports = { getThreadsReplyAccountUsername, normalizeThreadsPostUrl, readVisibleReplies };

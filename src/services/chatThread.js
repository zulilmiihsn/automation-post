const escRx = (s) => String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const BUBBLE_SELECTOR = 'div[role="presentation"], [data-testid="message-text"]';

const MAX_THREADS_PER_SYNC = 30;

function normalizeThreadUrl(value) {
  try {
    const url = new URL(value, "https://www.facebook.com");
    const hostname = url.hostname.toLowerCase();
    if (
      url.protocol !== "https:" ||
      !(hostname === "facebook.com" || hostname.endsWith(".facebook.com")) ||
      url.username ||
      url.password ||
      (url.port && url.port !== "443") ||
      !/^\/(?:messages\/t|marketplace\/inbox\/thread)\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)
    )
      return null;
    return `https://www.facebook.com${url.pathname.replace(/\/$/, "")}`;
  } catch (_error) {
    return null;
  }
}

const THREAD_ROW_JS = ({ max = 50 } = {}) => {
  const limit = Math.min(Math.max(Number(max) || 50, 1), 100);
  const root = document.querySelector('[role="main"]');
  if (!root) return [];
  const out = [];
  for (const el of /** @type {HTMLElement[]} */ (
    Array.from(root.querySelectorAll('div[role="button"], a[role="link"]'))
  )) {
    const t = (el.innerText || "").trim();
    if (!t || t.length < 10 || t.length > 350 || !/·/.test(t)) continue;
    if (/pesan belum dibaca|dalam \d+\s*km|telusuri|notifikasi|pengaturan/i.test(t)) continue;
    const lines = t
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && l !== "·" && !/^(?:belum dibaca|unread)$/i.test(l));
    const buyer = (lines[0] || "").slice(0, 80);
    if (!buyer || buyer.length > 40 || /[:\d]{4,}/.test(buyer)) continue;
    const topicLine = lines.find((l) => /·/.test(l)) || "";
    const topic = topicLine.replace(/^·\s*/, "").trim().slice(0, 80);
    if (topic.length < 2) continue;
    const line = t.slice(0, 150);
    if (out.some((o) => o.line === line)) continue;
    // Only an href on the row itself is evidence of its thread; do not infer it
    // from a nested profile link or a neighboring inbox row.
    const href = el.tagName === "A" ? el.getAttribute("href") || "" : "";
    out.push({ buyer, topic, line, href, rowText: t });
    if (out.length >= limit) break;
  }
  return out;
};

const THREAD_SCROLL_JS = () => {
  const root = document.querySelector('[role="main"]');
  const matches = root
    ? /** @type {HTMLElement[]} */ (
        Array.from(root.querySelectorAll('div[role="button"], a[role="link"]'))
      ).filter((el) => {
        const t = (el.innerText || "").trim();
        return t.length >= 10 && t.length <= 350 && /·/.test(t);
      })
    : [];
  const row = matches.find((el) => {
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });

  if (!row) {
    return { scrolled: false, reason: "no-row" };
  }

  let el = row;
  while (el && el !== document.documentElement && el !== document.body) {
    const style = window.getComputedStyle(el);
    if (el.scrollHeight > el.clientHeight + 20 && /(auto|scroll|overlay)/i.test(style.overflowY)) {
      const before = el.scrollTop;
      const step = Math.max(200, Math.floor(el.clientHeight * 0.9));
      el.scrollTop = Math.min(el.scrollTop + step, el.scrollHeight);
      return {
        scrolled: el.scrollTop > before,
        atBottom: el.scrollTop + el.clientHeight >= el.scrollHeight - 2,
        reason: "container",
      };
    }
    el = el.parentElement;
  }

  return { scrolled: false, reason: "no-scroll-container" };
};

async function collectThreadRows(page, target = MAX_THREADS_PER_SYNC, options = {}) {
  const limit = Math.min(Math.max(Number(target) || MAX_THREADS_PER_SYNC, 1), 100);
  const maxAttempts = Math.max(Number(options.maxAttempts) || 30, 1);
  const stagnantLimit = Math.max(Number(options.stagnantLimit) || 8, 1);
  const waitMs = Number.isFinite(Number(options.waitMs))
    ? Math.max(Number(options.waitMs), 0)
    : 1200;
  const rows = new Map();

  const collect = async () => {
    const batch = await page.evaluate(THREAD_ROW_JS, { max: 50 }).catch(() => []);
    for (const row of Array.isArray(batch) ? batch : []) {
      if (!row || !row.buyer || !row.topic) continue;
      const key = row.line;
      if (!key) continue;
      if (!rows.has(key)) rows.set(key, row);
    }
  };
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  await collect();
  let stagnant = 0;
  for (let attempt = 0; attempt < maxAttempts && rows.size < limit; attempt++) {
    const before = rows.size;
    await page.evaluate(THREAD_SCROLL_JS).catch(() => null);
    await wait(waitMs);
    await collect();
    if (rows.size === before) stagnant++;
    else stagnant = 0;
    if (stagnant >= stagnantLimit) break;
  }

  return [...rows.values()].slice(0, limit);
}

const BUBBLES_JS = ({ buyerFirst }) => {
  const roots = [...document.querySelectorAll('[role="main"] [role="log"]')].filter(
    (log) => log.getClientRects().length > 0,
  );
  if (roots.length !== 1) return [];
  const log = roots[0];
  const articles = /** @type {HTMLElement[]} */ ([...log.querySelectorAll('[role="article"]')]);
  const idsByArticle = new Map();
  const seenIds = new Set();
  for (const element of log.querySelectorAll("[data-message-id]")) {
    if (!element.getClientRects().length) continue;
    const article = element.closest('[role="article"]');
    const id = element.getAttribute("data-message-id");
    if (!article || !log.contains(article) || idsByArticle.has(article) || !id || seenIds.has(id))
      return [];
    idsByArticle.set(article, element);
    seenIds.add(id);
  }
  const out = [];
  for (const article of articles) {
    // Nested presentation wrappers are the same message, not repeated messages.
    const r = article.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const messageElement = idsByArticle.get(article);
    let t = messageElement?.innerText.trim() ?? "";
    const label = messageElement?.getAttribute("aria-label") ?? "";
    const fields = /^(?:Pukul|At)\s+([^,\n]+),\s*([^:\n]*):/i.exec(label);
    const named = fields?.[2].trim() ?? "";
    const sentAt = fields?.[1].trim().slice(0, 40) ?? "";
    // Never silently drop a short, long or non-text latest message and then
    // decide to reply to an older one. Unknown media remains an ambiguity.
    const hasText = Boolean(t);
    if (!hasText) t = "[Pesan nonteks: isi tidak dapat diverifikasi]";
    // The caller passes the complete observed name, despite the legacy argument
    // name buyerFirst. Prefixes and bubble position cannot establish identity.
    const normalizeName = (value) =>
      String(value || "")
        .normalize("NFKC")
        .trim()
        .replace(/\s+/g, " ")
        .toLowerCase();
    const author = normalizeName(named);
    const buyer = normalizeName(buyerFirst);
    // Identity comes only from the observed per-message label: the exact
    // counterpart name (incoming) or Anda/You (outgoing). A local account
    // name is never used to claim authorship.
    const buyerMatch = Boolean(author && buyer && author === buyer);
    const selfMatch = Boolean(author && (author === "anda" || author === "you"));
    const messageId = messageElement?.getAttribute("data-message-id") || null;
    const directionVerified = Boolean(messageId && hasText && buyerMatch !== selfMatch);
    out.push({
      text: t,
      out: directionVerified ? selfMatch : null,
      sys: false,
      sentAt,
      messageId,
      senderPending: !messageElement || (hasText && !named),
      directionVerified,
    });
  }
  const counts = new Map();
  for (const message of out) counts.set(message.text, (counts.get(message.text) || 0) + 1);
  return out
    .slice(-30)
    .map((message) => ({ ...message, duplicateText: counts.get(message.text) > 1 }));
};

// Messenger hydrates the sender on the message itself after rendering the text.
async function readChatBubbles(page, identity, threadUrl, timeoutMs = 8000) {
  const target = normalizeThreadUrl(threadUrl);
  const deadline = Date.now() + timeoutMs;
  while (true) {
    if (!target || normalizeThreadUrl(page.url()) !== target)
      throw new Error("URL thread tidak cocok saat membaca pesan.");
    const rows = await page.evaluate(BUBBLES_JS, identity);
    if (normalizeThreadUrl(page.url()) !== target)
      throw new Error("Thread berubah saat membaca pesan.");
    const messages = rows.filter((row) => !row.sys);
    const lastBuyer = messages.findLastIndex((row) => row.directionVerified && row.out === false);
    const pending =
      !messages.length || messages.slice(lastBuyer + 1).some((row) => row.senderPending);
    const remaining = deadline - Date.now();
    if (!pending || remaining <= 0) return rows;
    await page.waitForTimeout(Math.min(250, remaining));
  }
}

// Resolve only a unique observed inbox row; never choose by buyer name alone.
async function resolveInboxThreadUrl(page, thread, timeout = 30000) {
  if (!thread.rowText || !thread.buyer || !thread.topic)
    throw new Error("Identitas baris inbox tidak lengkap");
  const candidates = page.locator('div[role="button"], a[role="link"]').filter({ visible: true });
  // Playwright hasText uses textContent, whereas the observed row uses innerText
  // (including layout newlines). Compare the same representation on both sides.
  const indices = await candidates.evaluateAll(
    (elements, text) =>
      elements.flatMap((element, index) =>
        (element.innerText || "").trim() === text ? [index] : [],
      ),
    thread.rowText,
  );
  if (indices.length !== 1) throw new Error("Baris inbox tidak unik atau berubah");
  const row = candidates.nth(indices[0]);
  if ((await row.innerText()).trim() !== thread.rowText)
    throw new Error("Baris inbox berubah sebelum klik");
  const existingClose = page
    .getByRole("button", { name: /^(Tutup obrolan|Close chat)$/i })
    .filter({ visible: true });
  while ((await existingClose.count()) > 0) {
    await existingClose
      .last()
      .click()
      .catch(() => {});
    await page.waitForTimeout(250);
  }
  await row.click();
  const boxes = page
    .locator('div[role="textbox"][contenteditable="true"]')
    .filter({ visible: true });
  await boxes.first().waitFor({ state: "visible", timeout });
  if ((await boxes.count()) !== 1) throw new Error("Panel chat tidak unik");
  const expected = `${thread.buyer} · ${thread.topic}`;
  const labels = [`Tulis ke ${expected}`, `Write to ${expected}`];
  // Facebook renders an empty recipient label before populating the panel title.
  // Wait for the exact expected identity, not merely an editable element.
  try {
    await page.waitForFunction(
      ({ element, labels }) =>
        element?.isConnected && labels.includes(element.getAttribute("aria-label")),
      { element: await boxes.first().elementHandle(), labels },
      { timeout },
    );
  } catch (_error) {
    throw new Error("Identitas panel chat tidak cocok dengan baris inbox");
  }
  if ((await boxes.count()) !== 1) throw new Error("Panel chat tidak unik");
  const label = await boxes.first().getAttribute("aria-label");
  const settings = page
    .getByRole("button", {
      name: new RegExp(`^(?:${escRx(expected)},\\s*)?(?:Pengaturan Obrolan|Chat settings)$`, "i"),
    })
    .filter({ visible: true });
  await settings
    .first()
    .waitFor({ state: "visible", timeout: Math.min(timeout, 5000) })
    .catch(() => {});
  if ((await settings.count()) !== 1) throw new Error("Pengaturan panel chat tidak unik");
  await settings.click();
  const link = page
    .getByRole("menuitem", { name: /^(Buka di Messenger|Open in Messenger)$/i })
    .filter({ visible: true });
  await link.waitFor({ state: "visible", timeout });
  if ((await link.count()) !== 1 || (await boxes.first().getAttribute("aria-label")) !== label)
    throw new Error("Panel berubah saat membaca link Messenger");
  const target = normalizeThreadUrl(await link.getAttribute("href"));
  if (!target) throw new Error("Link Messenger tidak valid");
  await page.keyboard.press("Escape");
  const closeChat = page
    .getByRole("button", { name: /^(Tutup obrolan|Close chat)$/i })
    .filter({ visible: true })
    .last();
  if ((await closeChat.count()) === 1) {
    await closeChat.click().catch(() => {});
  }
  return target;
}

async function collectResolvedInboxRows(page, target = MAX_THREADS_PER_SYNC) {
  const inbox = "https://www.facebook.com/marketplace/inbox";
  await page.goto(inbox, { waitUntil: "domcontentloaded", timeout: 30000 });
  await assertChatPageReady(page);
  await page.waitForFunction(
    () => {
      const root = document.querySelector('[role="main"]');
      if (!root) return false;
      return /** @type {HTMLElement[]} */ ([
        ...root.querySelectorAll('div[role="button"], a[role="link"]'),
      ]).some((element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && /·/.test(element.innerText || "");
      });
    },
    null,
    { timeout: 30000 },
  );
  const rows = await collectThreadRows(page, target);
  const resolved = [];
  for (const row of rows) {
    // Return to the inbox to discard previous panels and menus before binding
    // the next observed row. A changed row is not silently matched by name.
    await page.goto(inbox, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(
      (text) =>
        /** @type {HTMLElement[]} */ ([
          ...document.querySelectorAll('div[role="button"], a[role="link"]'),
        ]).some((element) => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && (element.innerText || "").trim() === text;
        }),
      row.rowText,
      { timeout: 30000 },
    );
    const href = await resolveInboxThreadUrl(page, row);
    resolved.push({ ...row, href });
  }
  return resolved;
}

async function openThreadByBuyer(page, engine, thread, timeout = 5000) {
  const target = normalizeThreadUrl(thread.href);
  if (!target) return false;
  try {
    if (normalizeThreadUrl(page.url()) !== target)
      await page.goto(target, { waitUntil: "domcontentloaded", timeout });
    await assertChatPageReady(page);
    if (normalizeThreadUrl(page.url()) !== target) return false;
    const boxes = page
      .locator('div[role="textbox"][contenteditable="true"]')
      .filter({ visible: true });
    await boxes.first().waitFor({ state: "visible", timeout });
    return (await boxes.count()) === 1 && normalizeThreadUrl(page.url()) === target;
  } catch (error) {
    if (isChatBlocked(error)) throw error;
    return false;
  }
}

async function waitForChatComposerClear(page, box, threadUrl) {
  const target = normalizeThreadUrl(threadUrl);
  if (!target) throw new Error("URL thread tidak valid setelah Enter");
  await page.waitForFunction(
    (element) => Boolean(element && element.isConnected && !(element.innerText || "").trim()),
    await box.elementHandle(),
    { timeout: 30000 },
  );
  const boxes = page
    .locator('div[role="textbox"][contenteditable="true"]')
    .filter({ visible: true });
  if (normalizeThreadUrl(page.url()) !== target || (await boxes.count()) !== 1)
    throw new Error("Identitas thread atau kotak chat berubah setelah Enter");
}

// A visible composer does not mean the session, history or account is usable.
async function assertChatPageReady(page) {
  const url = new URL(page.url());
  if (
    !/^https:$/.test(url.protocol) ||
    !(url.hostname === "facebook.com" || url.hostname.endsWith(".facebook.com")) ||
    /^\/(?:checkpoint|login(?:\.php)?|recover|two_factor|security|confirm)(?:\/|$)/i.test(
      url.pathname,
    )
  ) {
    /** @type {Error & { code?: string }} */
    const error = new Error(
      "Chat dihentikan: sesi login/checkpoint/pembatasan perlu diperiksa manual.",
    );
    error.code = "CHAT_ACCOUNT_BLOCKED";
    throw error;
  }
  const state = await page.evaluate(() => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
    };
    const headings = /** @type {HTMLElement[]} */ ([
      ...document.querySelectorAll('h1,h2,h3,[role="heading"]'),
    ])
      .filter(visible)
      .map((el) => (el.innerText || "").trim());
    if (
      headings.some((t) =>
        /^(?:Kami menangguhkan profil Anda|We suspended your (?:account|profile)|Your account has been suspended)$/i.test(
          t,
        ),
      )
    )
      return "restricted";
    if (
      [...document.querySelectorAll('input[aria-label="PIN" i]')].some(visible) ||
      headings.some((t) =>
        /^(?:Masukkan PIN untuk memulihkan obrolan Anda|Enter your PIN to restore your chats)$/i.test(
          t,
        ),
      )
    )
      return "pin";
    return null;
  });
  if (state === "restricted" || state === "pin") {
    /** @type {Error & { code?: string }} */
    const error = new Error(
      state === "pin"
        ? "Pemulihan PIN diperlukan; selesaikan manual di Facebook. Tidak ada PIN dimasukkan otomatis."
        : "Profil dibatasi; Chat dihentikan untuk pemeriksaan manual.",
    );
    error.code = state === "pin" ? "CHAT_PIN_REQUIRED" : "CHAT_ACCOUNT_BLOCKED";
    throw error;
  }
}

function isChatBlocked(error) {
  return ["CHAT_ACCOUNT_BLOCKED", "CHAT_PIN_REQUIRED"].includes(error?.code);
}

function assertChatText(text) {
  if (typeof text !== "string" || !text.trim() || text.length > 1000)
    throw new Error("Teks chat wajib berisi 1–1000 karakter");
}

async function sendTextToThread(page, engine, text, options = {}) {
  assertChatText(text);
  if (typeof options.beforeSubmit !== "function" || typeof options.onSubmitted !== "function")
    throw new Error("Reservasi dan pencatatan submit wajib tersedia sebelum mengetik");
  await assertChatPageReady(page);
  const target = normalizeThreadUrl(options.threadUrl);
  if (!target || normalizeThreadUrl(page.url()) !== target)
    throw new Error("URL thread tidak cocok");
  const boxes = page
    .locator('div[role="textbox"][contenteditable="true"]')
    .filter({ visible: true });
  if ((await boxes.count()) !== 1) throw new Error("Kotak chat tidak unik atau tidak tersedia");
  const box = boxes.first();
  if ((await box.innerText()).trim())
    throw new Error("Kotak chat sudah berisi draft; tidak ditimpa");
  // Read the current incoming/outgoing message before reservation, then recheck
  // after typing. AI generation and reservation callbacks can both yield.
  if (options.beforeEnter) await options.beforeEnter();
  if (!(await options.beforeSubmit(target))) {
    /** @type {Error & { code?: string }} */
    const error = new Error(
      "Reservasi chat sudah ada atau tidak tersedia; jangan kirim ulang sebelum diperiksa.",
    );
    error.code = "CHAT_ATTEMPT_BLOCKED";
    throw error;
  }
  const buyerFirst = String(options.buyerFirst || "");
  let deliveryVerified = false;
  let verifiedMessageId = null;
  try {
    await assertChatPageReady(page);
    if (
      normalizeThreadUrl(page.url()) !== target ||
      (await boxes.count()) !== 1 ||
      (await box.innerText()).trim()
    )
      throw new Error("Thread/kotak chat berubah setelah reservasi; draft tidak ditimpa");
    const rawBefore = await page.evaluate(BUBBLES_JS, { buyerFirst }).catch(() => null);
    const hasBaseline = Array.isArray(rawBefore);
    const beforeIds = new Set(
      hasBaseline ? rawBefore.map((row) => row?.messageId).filter(Boolean) : [],
    );
    await box.click();
    await page.keyboard.insertText(text);
    if (options.beforeEnter) await options.beforeEnter();
    await assertChatPageReady(page);
    const expectedText = text.replace(/\r\n/g, "\n").trim();
    if (
      normalizeThreadUrl(page.url()) !== target ||
      (await boxes.count()) !== 1 ||
      (await box.innerText()).replace(/\r\n/g, "\n").trim() !== expectedText
    )
      throw new Error("Thread atau teks berubah sebelum Enter; submit dibatalkan");
    await box.press("Enter");
    await waitForChatComposerClear(page, box, target);
    await assertChatPageReady(page);

    for (let attempt = 0; hasBaseline && attempt < 6; attempt += 1) {
      if (normalizeThreadUrl(page.url()) !== target) {
        verifiedMessageId = null;
        break;
      }
      const rawAfter = await page.evaluate(BUBBLES_JS, { buyerFirst }).catch(() => null);
      if (Array.isArray(rawAfter)) {
        const match = rawAfter.find((row) => {
          if (
            !row ||
            row.sys ||
            row.directionVerified !== true ||
            row.out !== true ||
            !row.messageId ||
            beforeIds.has(row.messageId)
          )
            return false;
          // FB bubble innerText wraps the body with observed chrome lines
          // ("Anda mengirim" / "Terkirim"); the remaining body must match
          // the sent text exactly.
          const bodyText = String(row.text || "")
            .replace(/\r\n/g, "\n")
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => line && !/^(Anda mengirim|You sent|Terkirim|Sent)$/i.test(line))
            .join("\n");
          return bodyText === expectedText;
        });
        if (match) {
          if (normalizeThreadUrl(page.url()) === target) {
            verifiedMessageId = match.messageId;
          }
          break;
        }
      }
      if (attempt < 5 && typeof page.waitForTimeout === "function") {
        await page.waitForTimeout(400);
      } else {
        break;
      }
    }

    deliveryVerified = Boolean(verifiedMessageId);
    if ((await options.onSubmitted(deliveryVerified)) === false)
      throw new Error("Pencatatan status submit tidak berhasil; reservasi harus diperiksa");
  } catch (cause) {
    /** @type {Error & { code?: string, cause?: unknown }} */
    const error = new Error(
      `Percobaan chat dihentikan; jangan kirim ulang sebelum diperiksa: ${cause.message}`,
    );
    error.code = "CHAT_SUBMIT_UNCERTAIN";
    error.cause = cause;
    throw error;
  }
  return {
    status: deliveryVerified ? "submitted" : "unverified",
    deliveryVerified,
    messageId: verifiedMessageId,
  };
}

module.exports = {
  escRx,
  normalizeThreadUrl,
  BUBBLE_SELECTOR,
  MAX_THREADS_PER_SYNC,
  THREAD_ROW_JS,
  THREAD_SCROLL_JS,
  BUBBLES_JS,
  readChatBubbles,
  collectThreadRows,
  resolveInboxThreadUrl,
  collectResolvedInboxRows,
  openThreadByBuyer,
  sendTextToThread,
  assertChatText,
  waitForChatComposerClear,
  assertChatPageReady,
  isChatBlocked,
};

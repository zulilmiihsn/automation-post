const { getThreadsReplyAccountUsername, normalizeThreadsPostUrl } = require("./threadsReplies");
const { readThreadsPage } = require("./threadsSearch");
const { verifyThreadsReplyPublication } = require("./threadsReplyProof");
const interactions = require("../web/services/threadsInteractionStore");

const LABELS = {
  like: /^(like|suka)(?:\s+[\d.,]+[kmb]?)*$/i,
  reply: /^(reply|balas)(?:\s+[\d.,]+[kmb]?)?$/i,
  repost: /^(repost|posting ulang)(?:\s+(?:repost|posting ulang))?(?:\s+[\d.,]+[kmb]?)?$/i,
};
const DONE = {
  like: /^(unlike|batal suka)(?:\s+[\d.,]+[kmb]?)*$/i,
  repost:
    /^(?:remove(?:\s+remove)?|(?:remove repost|undo repost|hapus posting ulang|batalkan posting ulang)(?:\s+(?:repost|remove repost|undo repost|hapus posting ulang|batalkan posting ulang))?)$/i,
};

// Require a single visible permalink and a card containing no other post. Do not
// fall back to global action buttons: replies and quoted posts have their own controls.
async function targetCard(page, url) {
  if (normalizeThreadsPostUrl(page.url()) !== url)
    throw new Error("Identitas halaman Threads berubah.");
  const found = await page.evaluate((path) => {
    document
      .querySelectorAll("[data-local-interaction]")
      .forEach((el) => el.removeAttribute("data-local-interaction"));
    const visible = (el) => Boolean(el.getClientRects().length);
    const anchors = /** @type {HTMLAnchorElement[]} */ ([
      ...document.querySelectorAll('a[href*="/post/"]'),
    ]).filter((a) => {
      try {
        return (
          new URL(a.href).pathname.replace(/\/$/, "") === path &&
          a.querySelector("time[datetime]") &&
          !a.closest('[role="dialog"]') &&
          visible(a)
        );
      } catch {
        return false;
      }
    });
    if (anchors.length !== 1) return false;
    for (let node = anchors[0].parentElement, depth = 1; node; node = node.parentElement, depth++) {
      if (node.querySelectorAll('a[href*="/post/"] time[datetime]').length !== 1) break;
      if ([...node.querySelectorAll('button,[role="button"]')].filter(visible).length >= 3) {
        node.setAttribute("data-local-interaction", "target");
        return { depth, href: anchors[0].getAttribute("href") };
      }
    }
    return false;
  }, new URL(url).pathname);
  if (!found) throw new Error("Kartu target tidak dapat dipastikan; tidak ada interaksi.");
  // React replaces DOM nodes during hydration. Resolve from the permalink again
  // rather than relying on an attribute that disappears on the replaced card.
  const anchor = page
    .locator(`a[href=${JSON.stringify(found.href)}]:not([role="dialog"] a)`)
    .filter({ has: page.locator("time[datetime]"), visible: true });
  return anchor.locator(`xpath=ancestor::*[${found.depth}]`);
}
async function unique(locator) {
  if ((await locator.count()) !== 1)
    throw new Error("Kontrol Threads tidak unik atau tidak tersedia.");
  return locator;
}
async function checkReplyTarget(dialog, url, original) {
  const matches = await dialog.evaluate(
    (element, target) =>
      [...element.querySelectorAll('a[href*="/post/"]')].filter((anchor) => {
        try {
          const link = new URL(anchor.href);
          return (
            /^(?:www\.)?threads\.(?:com|net)$/.test(link.hostname) &&
            link.protocol === "https:" &&
            `https://www.threads.com${link.pathname.replace(/\/$/, "")}` === target &&
            anchor.querySelector("time[datetime]")
          );
        } catch {
          return false;
        }
      }).length,
    url,
  );
  if (matches === 1) return;
  // Expanded composers omit the permalink; bind author, time, body and placeholder.
  const bound =
    original &&
    (await dialog.evaluate((element, post) => {
      const norm = (value) =>
        String(value || "")
          .replace(/\s+/g, " ")
          .trim();
      if (element.querySelector('a[href*="/post/"]')) return false;
      const profile = [...element.querySelectorAll("a[href]")].some((a) => {
        try {
          return new URL(a.href).pathname.replace(/\/$/, "") === `/@${post.author}`;
        } catch {
          return false;
        }
      });
      const times = [...element.querySelectorAll("time[datetime]")];
      const editor = element.querySelector('[contenteditable="true"][role="textbox"]');
      return (
        profile &&
        times.length === 1 &&
        times[0].getAttribute("datetime") === post.publishedAt &&
        Boolean(post.body) &&
        norm(element.innerText).includes(norm(post.body)) &&
        editor?.getAttribute("aria-placeholder") === `Reply to ${post.author}...`
      );
    }, original));
  if (!bound) throw new Error("Target balasan dalam composer tidak dapat dipastikan.");
}
async function performThreadsInteraction({
  page,
  accountId,
  expectedUsername,
  action,
  target,
  text = "",
  canAct,
  store = interactions,
}) {
  const url = normalizeThreadsPostUrl(target);
  if (
    !url ||
    !Object.hasOwn(LABELS, action) ||
    typeof text !== "string" ||
    (action === "reply" ? !text.trim() || text.length > 500 : text !== "")
  )
    throw new Error("Interaksi Threads tidak valid.");
  if (typeof expectedUsername !== "string" || !/^[a-z0-9._]{1,30}$/i.test(expectedUsername))
    throw new Error("Identitas akun tersimpan tidak tersedia; login ulang terlebih dahulu.");
  const checkAccount = async () => {
    const username = await getThreadsReplyAccountUsername(page);
    if (username.toLowerCase() !== expectedUsername.toLowerCase())
      throw new Error("Akun browser tidak cocok dengan akun terpilih.");
  };
  if (!canAct || !canAct()) throw new Error("Izin interaksi dicabut atau agent dihentikan.");
  const id = store.createInteraction({
    accountId,
    postUrl: url,
    action: action === "reply" ? "comment" : action,
    comment: text,
    username: expectedUsername,
  });
  if (!id)
    throw new Error(
      "Interaksi duplikat atau belum terverifikasi; periksa riwayat sebelum mencoba lagi.",
    );
  if (!store.claimInteraction(id)) throw new Error("Interaksi tidak dapat diklaim.");
  let submitted = false;
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.locator('a[href*="/post/"] time[datetime]').first().waitFor({ timeout: 20_000 });
    const column = page.getByRole("region", { name: "Column body", exact: true });
    if ((await column.count()) === 1)
      await column.locator('[contenteditable="true"][role="textbox"]').waitFor({ timeout: 25_000 });
    await checkAccount();
    let card = await targetCard(page, url);
    if (DONE[action] && (await card.getByRole("button", { name: DONE[action] }).count()) === 1) {
      // No click: a pre-existing like/repost must never be toggled off.
      if (!store.markInteractionSubmitted(id)) throw new Error("Reservasi interaksi hilang.");
      store.finishInteraction(id, "verified");
      return { id, status: "verified", message: "Interaksi sudah aktif; tidak diklik ulang." };
    }
    let replyDialog = null;
    let original = null;
    let beforeUrls = [];
    let control = await unique(card.getByRole("button", { name: LABELS[action] }));
    if (action === "reply") {
      const before = (await readThreadsPage(page, false)).results;
      original = before.find((post) => post.url === url);
      beforeUrls = before.map((post) => post.url);
      if (!store.saveReplyBaseline(id, beforeUrls))
        throw new Error("Baseline balasan tidak dapat disimpan.");
      await control.click({ timeout: 10_000 });
      if ((await page.getByRole("dialog").count()) === 0 && (await column.count()) === 1) {
        await column
          .getByRole("button", { name: /^(expand composer|perluas komposer)$/i })
          .click({ timeout: 10_000 });
      }
      await page.getByRole("dialog").waitFor({ state: "visible", timeout: 10_000 });
      const dialog = await unique(page.getByRole("dialog").filter({ visible: true }));
      replyDialog = dialog;
      await checkReplyTarget(dialog, url, original);
      const editor = await unique(
        dialog.locator('[contenteditable="true"][role="textbox"]:visible'),
      );
      if ((await editor.innerText()).trim())
        throw new Error("Composer sudah berisi teks; tidak ditimpa.");
      await checkAccount();
      if (!canAct()) throw new Error("Agent dihentikan sebelum menulis.");
      await editor.fill(text);
      if ((await editor.innerText()).trim() !== text.trim())
        throw new Error("Isi balasan tidak cocok.");
      control = await unique(dialog.getByRole("button", { name: /^(post|posting|kirim)$/i }));
    } else if (action === "repost") {
      await control.click({ timeout: 10_000 }); // Opens a menu, not the submitting action.
      await page.getByRole("menu").waitFor({ state: "visible", timeout: 10_000 });
      const menu = await unique(page.getByRole("menu").filter({ visible: true }));
      if ((await menu.getByRole("menuitem", { name: DONE.repost }).count()) === 1) {
        if (!store.markInteractionSubmitted(id)) throw new Error("Reservasi interaksi hilang.");
        store.finishInteraction(id, "verified");
        return { id, status: "verified", message: "Repost sudah aktif; tidak dikirim ulang." };
      }
      control = await unique(menu.getByRole("menuitem", { name: LABELS.repost }));
    }
    // Recheck the permalink/card and stop flag immediately before the one submit.
    card = await targetCard(page, url);
    if (replyDialog) {
      await checkReplyTarget(replyDialog, url, original);
      const editor = await unique(
        replyDialog.locator('[contenteditable="true"][role="textbox"]:visible'),
      );
      if ((await editor.innerText()).trim() !== text.trim())
        throw new Error("Isi balasan berubah sebelum submit.");
    }
    await checkAccount();
    if (!canAct()) throw new Error("Agent dihentikan sebelum submit.");
    const submittedAt = new Date().toISOString();
    if (!store.markInteractionSubmitted(id)) throw new Error("Reservasi interaksi hilang.");
    submitted = true; // Persist ambiguity BEFORE clicking, including click timeouts/crashes.
    let clickError = null;
    try {
      await control.click({ timeout: 10_000 });
    } catch (error) {
      if (action !== "reply") throw error;
      clickError = error;
    }
    if (action === "reply") {
      const proof = await verifyThreadsReplyPublication(page, {
        target: url,
        username: expectedUsername,
        text,
        beforeUrls,
        submittedAt,
      });
      if (proof.replyUrl) {
        if (!store.finishInteraction(id, "verified", null, proof.replyUrl))
          throw new Error("Bukti balasan ditemukan tetapi status tidak dapat disimpan.");
        return { id, status: "verified", replyUrl: proof.replyUrl, message: proof.reason };
      }
      const reason = `${clickError ? "Klik submit timeout/gagal; " : ""}${proof.reason}`;
      store.recordInteractionUnverified(id, reason);
      return { id, status: "unverified", message: `${reason} Tidak dicoba ulang; periksa manual.` };
    }
    if (DONE[action]) {
      card = await targetCard(page, url);
      let evidence = card.getByRole("button", { name: DONE[action] });
      if (action === "repost" && (await evidence.count()) === 0) {
        await (
          await unique(card.getByRole("button", { name: LABELS.repost }))
        ).click({ timeout: 10_000 });
        await page.getByRole("menu").waitFor({ state: "visible", timeout: 10_000 });
        const menu = await unique(page.getByRole("menu").filter({ visible: true }));
        evidence = menu.getByRole("menuitem", { name: DONE.repost });
      }
      await evidence.waitFor({ timeout: 8_000 });
      await unique(evidence);
      store.finishInteraction(id, "verified");
      return { id, status: "verified", message: "Status aktif terlihat pada kartu target." };
    }
    throw new Error("Bukti interaksi tidak tersedia.");
  } catch (error) {
    if (!submitted) store.finishInteraction(id, "failed", error.message);
    throw new Error(
      `Interaksi #${id}: ${error.message}${submitted ? " Hasil submit belum pasti; tidak dicoba ulang. Periksa manual." : ""}`,
    );
  }
}
// Observation only. Repost opens its menu but never selects Repost/Remove/Quote.
async function inspectThreadsReaction(page, { target, action }) {
  if (!["like", "repost"].includes(action)) throw new Error("Jenis pemeriksaan tidak valid.");
  const card = await targetCard(page, target);
  if ((await card.getByRole("button", { name: DONE[action] }).count()) === 1) return true;
  if (action === "like") {
    if ((await card.getByRole("button", { name: LABELS.like }).count()) === 1) return false;
    throw new Error("Status like tidak dapat dibaca dengan pasti.");
  }
  const control = await unique(card.getByRole("button", { name: LABELS.repost }));
  if (
    (await control.getAttribute("aria-haspopup")) !== "menu" &&
    !["true", "false"].includes(await control.getAttribute("aria-expanded"))
  )
    throw new Error("Kontrol menu repost tidak dapat dipastikan; tidak diklik.");
  await control.click({ timeout: 10000 });
  try {
    const menu = page.getByRole("menu").filter({ visible: true });
    await menu.waitFor({ state: "visible", timeout: 10000 });
    if ((await menu.getByRole("menuitem", { name: DONE.repost }).count()) === 1) return true;
    if ((await menu.getByRole("menuitem", { name: LABELS.repost }).count()) === 1) return false;
    throw new Error("Status repost tidak dapat dibaca dengan pasti.");
  } finally {
    await page.keyboard.press("Escape").catch(() => {});
  }
}
module.exports = { performThreadsInteraction, targetCard, inspectThreadsReaction };

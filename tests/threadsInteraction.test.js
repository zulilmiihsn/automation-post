process.env.NODE_ENV = "test";
jest.mock("../src/services/threadsReplyProof", () => ({
  verifyThreadsReplyPublication: jest.fn(async () => ({
    replyUrl: null,
    reason: "Bukti belum ditemukan",
  })),
}));
const { verifyThreadsReplyPublication } = require("../src/services/threadsReplyProof");
const { chromium } = require("playwright");
const {
  performThreadsInteraction,
  inspectThreadsReaction,
} = require("../src/services/threadsInteraction");
const url = "https://www.threads.com/@buyer/post/ABC";
let browser, page, store, events;
const html = `<nav role="navigation"><a href="/@operator" aria-label="Profile">Profile</a></nav>
<article><a href="/@buyer/post/ABC"><time datetime="2026-01-01T00:00:00Z">today</time></a><p>Looking for a bike</p>
<button aria-label="Like" onclick="window.clicks++;this.setAttribute('aria-label','Unlike')">Like</button>
<button aria-label="Reply" onclick="document.getElementById('composer').hidden=false">Reply</button>
<button aria-label="Repost" aria-haspopup="menu" onclick="document.getElementById('menu').hidden=false">Repost</button></article>
<div role="menu" id="menu" hidden><button role="menuitem" aria-label="Repost" onclick="window.clicks++;document.querySelector('article button[aria-label=Repost]').setAttribute('aria-label','Remove repost');this.parentElement.hidden=true">Repost</button></div>
<div role="dialog" id="composer" hidden><a href="/@buyer/post/ABC"><time datetime="2026-01-01T00:00:00Z">today</time></a><div role="textbox" contenteditable="true"></div><button aria-label="Post" onclick="window.clicks++;this.parentElement.hidden=true">Post</button></div>
<script>window.clicks=0</script>`;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser?.close();
});
beforeEach(async () => {
  page = await browser.newPage();
  await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: html }));
  events = [];
  store = {
    createInteraction: jest.fn(() => 1),
    claimInteraction: jest.fn(() => true),
    markInteractionSubmitted: jest.fn(() => {
      events.push("reserved");
      return true;
    }),
    saveReplyBaseline: jest.fn(() => true),
    finishInteraction: jest.fn(() => true),
    recordInteractionUnverified: jest.fn(() => true),
  };
});
afterEach(async () => {
  await page.close();
});
const run = (action, extra = {}) =>
  performThreadsInteraction({
    page,
    accountId: "a",
    expectedUsername: "operator",
    action,
    target: url,
    canAct: () => true,
    store,
    ...extra,
  });
test.each(["like", "repost"])(
  "%s submits once and verifies only the target card",
  async (action) => {
    const result = await run(action);
    expect(result.status).toBe("verified");
    expect(await page.evaluate(() => window.clicks)).toBe(1);
    expect(events).toEqual(["reserved"]);
    expect(store.finishInteraction).toHaveBeenCalledWith(1, "verified");
  },
);
test("promotional reply on an own listing uses one submit and retains uncertainty", async () => {
  const { LISTING_PROMO_REPLY } = require("../src/services/threadsContent");
  const ownUrl = "https://www.threads.com/@operator/post/ABC";
  await page.unroute("**/*");
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: html.replaceAll("/@buyer/post/ABC", "/@operator/post/ABC"),
    }),
  );
  const result = await run("reply", { target: ownUrl, text: LISTING_PROMO_REPLY });
  expect(result.status).toBe("unverified");
  expect(await page.evaluate(() => window.clicks)).toBe(1);
  expect(store.createInteraction).toHaveBeenCalledWith(
    expect.objectContaining({
      postUrl: ownUrl,
      comment: LISTING_PROMO_REPLY,
      username: "operator",
    }),
  );
  expect(store.markInteractionSubmitted).toHaveBeenCalledTimes(1);
  expect(store.finishInteraction).not.toHaveBeenCalled();
});
test("reply submits once, persists ambiguity, and never claims publication", async () => {
  expect(await run("reply", { text: "What model are you looking for?" })).toMatchObject({
    status: "unverified",
  });
  expect(await page.evaluate(() => window.clicks)).toBe(1);
  expect(store.markInteractionSubmitted).toHaveBeenCalledTimes(1);
  expect(store.finishInteraction).not.toHaveBeenCalled();
});
test("a verified reply saves the permalink after exactly one submit", async () => {
  const replyUrl = "https://www.threads.com/@operator/post/NEW";
  verifyThreadsReplyPublication.mockResolvedValueOnce({
    replyUrl,
    reason: "Fresh permalink and parent matched",
  });
  expect(await run("reply", { text: "What model?" })).toMatchObject({
    status: "verified",
    replyUrl,
  });
  expect(await page.evaluate(() => window.clicks)).toBe(1);
  expect(store.finishInteraction).toHaveBeenCalledWith(1, "verified", null, replyUrl);
});
test("a reply submit timeout is verified by reading, never by submitting a second time", async () => {
  const replyUrl = "https://www.threads.com/@operator/post/ACK";
  verifyThreadsReplyPublication.mockResolvedValueOnce({
    replyUrl,
    reason: "Fresh permalink matched",
  });
  const prototype = Object.getPrototypeOf(page.locator("button"));
  const nativeClick = prototype.click;
  let submits = 0;
  const click = jest.spyOn(prototype, "click").mockImplementation(async function (options) {
    await nativeClick.call(this, options);
    if (this.toString().includes("post|posting|kirim")) {
      submits++;
      throw new Error("Acknowledgement timeout");
    }
  });
  try {
    expect(await run("reply", { text: "What model?" })).toMatchObject({
      status: "verified",
      replyUrl,
    });
    expect(submits).toBe(1);
    expect(await page.evaluate(() => window.clicks)).toBe(1);
  } finally {
    click.mockRestore();
  }
});
test("read-only like inspection never clicks the like control", async () => {
  await page.goto(url);
  expect(await inspectThreadsReaction(page, { target: url, action: "like" })).toBe(false);
  await page
    .getByRole("button", { name: "Like", exact: true })
    .evaluate((button) => button.setAttribute("aria-label", "Unlike 5"));
  expect(await inspectThreadsReaction(page, { target: url, action: "like" })).toBe(true);
  expect(await page.evaluate(() => window.clicks)).toBe(0);
});
test("read-only repost inspection opens only the menu and never selects a mutation", async () => {
  await page.goto(url);
  expect(await inspectThreadsReaction(page, { target: url, action: "repost" })).toBe(false);
  await page
    .getByRole("menuitem")
    .evaluate((item) => item.setAttribute("aria-label", "Remove Remove"));
  expect(await inspectThreadsReaction(page, { target: url, action: "repost" })).toBe(true);
  expect(await page.evaluate(() => window.clicks)).toBe(0);
});
test("unknown repost controls are not clicked during read-only inspection", async () => {
  await page.goto(url);
  await page
    .getByRole("button", { name: "Repost", exact: true })
    .evaluate((button) => button.removeAttribute("aria-haspopup"));
  await expect(inspectThreadsReaction(page, { target: url, action: "repost" })).rejects.toThrow(
    /tidak dapat dipastikan/,
  );
  expect(await page.getByRole("menu").count()).toBe(0);
  expect(await page.evaluate(() => window.clicks)).toBe(0);
});
test("pre-existing like is never toggled off", async () => {
  await page.unroute("**/*");
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: html.replace('aria-label="Like"', 'aria-label="Unlike"'),
    }),
  );
  expect(await run("like")).toMatchObject({ status: "verified" });
  expect(await page.evaluate(() => window.clicks)).toBe(0);
});
test("duplicate reservations do not open the browser", async () => {
  store.createInteraction.mockReturnValue(null);
  await expect(run("reply", { text: "Hello" })).rejects.toThrow(/duplikat/);
  expect(page.url()).toBe("about:blank");
});
test("wrong account never clicks or types", async () => {
  await expect(run("reply", { text: "Hello", expectedUsername: "other" })).rejects.toThrow(
    /tidak cocok/,
  );
  expect(await page.evaluate(() => window.clicks)).toBe(0);
  expect(store.markInteractionSubmitted).not.toHaveBeenCalled();
});
test("stop immediately before submit prevents a click", async () => {
  let checks = 0;
  await expect(run("like", { canAct: () => ++checks === 1 })).rejects.toThrow(/dihentikan/);
  expect(await page.evaluate(() => window.clicks)).toBe(0);
  expect(store.markInteractionSubmitted).not.toHaveBeenCalled();
});
test("reservation failure prevents the click", async () => {
  store.markInteractionSubmitted.mockImplementation(() => {
    events.push("reserved");
    throw new Error("database failed");
  });
  await expect(run("like")).rejects.toThrow(/database failed/);
  expect(await page.evaluate(() => window.clicks)).toBe(0);
});
test("click failure after reservation cannot become a retryable failure", async () => {
  const prototype = Object.getPrototypeOf(page.locator("button"));
  const click = jest.spyOn(prototype, "click").mockRejectedValue(new Error("click timeout"));
  try {
    await expect(run("like")).rejects.toThrow(/belum pasti/);
    expect(events).toEqual(["reserved"]);
    expect(store.finishInteraction).not.toHaveBeenCalled();
    expect(click).toHaveBeenCalledTimes(1);
  } finally {
    click.mockRestore();
  }
});
test("repost status can be verified through the undo item in its menu", async () => {
  const variant = html.replace(
    "document.querySelector('article button[aria-label=Repost]').setAttribute('aria-label','Remove repost')",
    "this.setAttribute('aria-label','Remove repost')",
  );
  await page.unroute("**/*");
  await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: variant }));
  expect(await run("repost")).toMatchObject({ status: "verified" });
  expect(await page.evaluate(() => window.clicks)).toBe(1);
});
test("a pre-existing repost menu is never toggled off", async () => {
  const variant = html.replace(
    'role="menuitem" aria-label="Repost"',
    'role="menuitem" aria-label="Remove repost"',
  );
  await page.unroute("**/*");
  await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: variant }));
  expect(await run("repost")).toMatchObject({ status: "verified" });
  expect(await page.evaluate(() => window.clicks)).toBe(0);
});
test("ambiguous target cards fail before submit", async () => {
  await page.unroute("**/*");
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: html.replace(
        "<p>Looking",
        '<a href="/@buyer/post/ABC"><time datetime="2026-01-01T00:00:00Z">duplicate</time></a><p>Looking',
      ),
    }),
  );
  await expect(run("like")).rejects.toThrow(/Kartu target/);
  expect(store.markInteractionSubmitted).not.toHaveBeenCalled();
});
test("live counter labels and animated counts do not hide successful likes", async () => {
  const variant = html
    .replace('aria-label="Like"', 'aria-label="Like 32"')
    .replace(
      "this.setAttribute('aria-label','Unlike')",
      "this.setAttribute('aria-label','Unlike 32 33')",
    );
  await page.unroute("**/*");
  await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: variant }));
  expect(await run("like")).toMatchObject({ status: "verified" });
  expect(await page.evaluate(() => window.clicks)).toBe(1);
});
test("live duplicated menu labels and Remove status verify a repost", async () => {
  const variant = html
    .replace('role="menuitem" aria-label="Repost"', 'role="menuitem" aria-label="Repost Repost"')
    .replace(
      "document.querySelector('article button[aria-label=Repost]').setAttribute('aria-label','Remove repost')",
      "this.setAttribute('aria-label','Remove Remove')",
    );
  await page.unroute("**/*");
  await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: variant }));
  expect(await run("repost")).toMatchObject({ status: "verified" });
  expect(await page.evaluate(() => window.clicks)).toBe(1);
});
test("expanded inline composer binds the original even without a permalink", async () => {
  let variant = html.replace(
    "<article>",
    '<section role="region" aria-label="Column body"><article><a href="/@buyer">buyer</a>',
  );
  variant = variant.replace(
    "<p>Looking for a bike</p>",
    '<span dir="auto">Looking for a bike</span>',
  );
  variant = variant.replace(
    "onclick=\"document.getElementById('composer').hidden=false\">Reply",
    'onclick="void 0">Reply',
  );
  variant = variant.replace(
    "</article>",
    '</article><div role="textbox" contenteditable="true"></div><button aria-label="Expand composer" onclick="document.getElementById(\'composer\').hidden=false">Expand</button></section>',
  );
  variant = variant.replace(
    '<div role="dialog" id="composer" hidden><a href="/@buyer/post/ABC"><time datetime="2026-01-01T00:00:00Z">today</time></a>',
    '<div role="dialog" id="composer" hidden><a href="/@buyer">buyer</a><time datetime="2026-01-01T00:00:00.000Z">today</time><span>Looking for a bike</span>',
  );
  variant = variant.replace(
    '<div role="textbox" contenteditable="true"></div><button aria-label="Post"',
    '<div role="textbox" contenteditable="true" aria-placeholder="Reply to buyer..."></div><button aria-label="Post"',
  );
  await page.unroute("**/*");
  await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: variant }));
  expect(await run("reply", { text: "What model?" })).toMatchObject({ status: "unverified" });
  expect(await page.evaluate(() => window.clicks)).toBe(1);
});
test("changed reply identity prevents submission", async () => {
  await page.unroute("**/*");
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: html.replace(
        '<div role="dialog" id="composer" hidden><a href="/@buyer/post/ABC">',
        '<div role="dialog" id="composer" hidden><a href="/@other/post/DEF">',
      ),
    }),
  );
  await expect(run("reply", { text: "Hello" })).rejects.toThrow(/Target balasan/);
  expect(store.markInteractionSubmitted).not.toHaveBeenCalled();
});

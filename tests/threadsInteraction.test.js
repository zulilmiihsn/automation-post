process.env.NODE_ENV = "test";
jest.setTimeout(15_000);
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
<section role="region" aria-label="Column body"><article><a href="/@buyer">buyer</a><a href="/@buyer/post/ABC"><time datetime="2026-01-01T00:00:00Z">today</time></a><span dir="auto">Looking for a bike</span>
<button aria-label="Like" onclick="window.clicks++;this.setAttribute('aria-label','Unlike')">Like</button>
<button aria-label="Reply" onclick="window.clicks+=100">Reply</button>
<button aria-label="Repost" aria-haspopup="menu" onclick="document.getElementById('menu').hidden=false">Repost</button></article>
<div role="textbox" contenteditable="true"></div><button aria-label="Expand composer" onclick="document.getElementById('composer').hidden=false">Expand composer</button></section>
<div role="menu" id="menu" hidden><button role="menuitem" aria-label="Repost" onclick="window.clicks++;this.setAttribute('aria-label','Remove repost');this.parentElement.hidden=true">Repost</button></div>
<div role="dialog" id="composer" hidden><a href="/@buyer">buyer</a><time datetime="2026-01-01T00:00:00.000Z">today</time><span>Looking for a bike</span><div role="textbox" contenteditable="true" aria-placeholder="Reply to buyer..."></div><button aria-label="Post" onclick="window.clicks++;this.parentElement.hidden=true">Post</button></div>
<script>window.clicks=0</script>`;
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser?.close();
}, 45_000);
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
      body: html.replaceAll("buyer", "operator"),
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
test("read-only repost inspection reads the menu without activating an item", async () => {
  await page.goto(url);
  expect(await inspectThreadsReaction(page, { target: url, action: "repost" })).toBe(false);
  await page.locator("#menu").evaluate((menu) => {
    menu.hidden = true;
    menu.querySelector("button").setAttribute("aria-label", "Remove repost");
  });
  expect(await inspectThreadsReaction(page, { target: url, action: "repost" })).toBe(true);
  expect(await page.getByRole("menu").count()).toBe(1);
  expect(await page.evaluate(() => window.clicks)).toBe(0);
});
test("unknown repost controls are not clicked before submitting", async () => {
  await page.unroute("**/*");
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: html.replace(' aria-haspopup="menu"', "") }),
  );
  await expect(run("repost")).rejects.toThrow(/tidak dapat dipastikan/);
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
test("repost without active menu proof stays unresolved after one submit", async () => {
  const variant = html.replace("this.setAttribute('aria-label','Remove repost');", "");
  await page.unroute("**/*");
  await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: variant }));
  await expect(run("repost")).rejects.toThrow(/belum pasti/);
  expect(store.finishInteraction).not.toHaveBeenCalled();
  expect(await page.getByRole("menu").count()).toBe(1);
  expect(await page.evaluate(() => window.clicks)).toBe(1);
});
test("a pre-existing repost menu is never toggled off", async () => {
  const variant = html.replace(
    'role="menuitem" aria-label="Repost"',
    'role="menuitem" aria-label="Remove repost"',
  );
  await page.unroute("**/*");
  await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: variant }));
  await expect(run("repost")).resolves.toMatchObject({ status: "verified" });
  expect(await page.evaluate(() => window.clicks)).toBe(0);
});
test("ambiguous target cards fail before submit", async () => {
  await page.unroute("**/*");
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: html.replace(
        '<span dir="auto">Looking',
        '<a href="/@buyer/post/ABC"><time datetime="2026-01-01T00:00:00Z">duplicate</time></a><span dir="auto">Looking',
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
      "this.setAttribute('aria-label','Remove repost')",
      "this.setAttribute('aria-label','Remove Remove')",
    );
  await page.unroute("**/*");
  await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: variant }));
  expect(await run("repost")).toMatchObject({ status: "verified" });
  expect(await page.evaluate(() => window.clicks)).toBe(1);
});
test("reply does not try the card button when the target column has no expand control", async () => {
  const variant = html.replace('aria-label="Expand composer"', 'aria-label="Unknown control"');
  await page.unroute("**/*");
  await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: variant }));
  await expect(run("reply", { text: "What model?" })).rejects.toThrow(/Kontrol Threads/);
  expect(store.markInteractionSubmitted).not.toHaveBeenCalled();
  expect(await page.evaluate(() => window.clicks)).toBe(0);
});

test("a reply dialog without matching parent text is rejected before submit", async () => {
  const variant = html.replace("<span>Looking for a bike</span>", "<span>Different post</span>");
  await page.unroute("**/*");
  await page.route("**/*", (route) => route.fulfill({ contentType: "text/html", body: variant }));
  await expect(run("reply", { text: "What model?" })).rejects.toThrow(/Target balasan/);
  expect(store.markInteractionSubmitted).not.toHaveBeenCalled();
  expect(await page.evaluate(() => window.clicks)).toBe(0);
});
test("changed reply identity prevents submission", async () => {
  await page.unroute("**/*");
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: html.replace(
        '<div role="dialog" id="composer" hidden><a href="/@buyer">',
        '<div role="dialog" id="composer" hidden><a href="/@other">',
      ),
    }),
  );
  await expect(run("reply", { text: "Hello" })).rejects.toThrow(/Target balasan/);
  expect(store.markInteractionSubmitted).not.toHaveBeenCalled();
});

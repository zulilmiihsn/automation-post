process.env.NODE_ENV = "test";
jest.setTimeout(30000);
const { chromium } = require("playwright");
const {
  selectReplyCandidate,
  verifyThreadsReplyPublication,
  hasDirectParent,
} = require("../src/services/threadsReplyProof");
const target = "https://www.threads.com/@buyer/post/ROOT";
const replyUrl = "https://www.threads.com/@operator/post/NEW";
const text = "Model apa yang dicari?";
let browser, page, context, candidate;
function post(url, body, publishedAt) {
  const pathname = new URL(url).pathname;
  const author = pathname.split("/")[1].slice(1);
  return `<article><a href="/@${author}">${author}</a><a href="${pathname}"><time datetime="${publishedAt}">now</time></a><span dir="auto">${body}</span></article>`;
}
function documentWith(posts, username = "operator") {
  return `<nav role="navigation"><a href="/@${username}" aria-label="Profile">Profile</a></nav><main role="region" aria-label="Column body">${posts}</main>`;
}
beforeAll(async () => {
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => {
  await browser?.close();
});
beforeEach(async () => {
  page = await browser.newPage();
  context = {
    target,
    username: "operator",
    text,
    beforeUrls: [target],
    submittedAt: new Date(Date.now() - 1000).toISOString(),
  };
  candidate = {
    url: replyUrl,
    author: "operator",
    body: text,
    publishedAt: new Date().toISOString(),
  };
});
afterEach(async () => {
  await page.close();
});
test("candidate requires exact text, account, new URL, and a post-submit timestamp", () => {
  expect(selectReplyCandidate([candidate], context)).toEqual(candidate);
  for (const changed of [
    { ...candidate, author: "other" },
    { ...candidate, body: `${text} extra` },
    { ...candidate, publishedAt: "2020-01-01T00:00:00.000Z" },
    { ...candidate, publishedAt: new Date(Date.now() + 60000).toISOString() },
    { ...candidate, url: target },
    { ...candidate, publishedAt: null },
    { ...candidate, url: "https://www.threads.com/@other/post/FORGED" },
  ])
    expect(selectReplyCandidate([changed], context)).toBeNull();
  expect(selectReplyCandidate([candidate], { ...context, beforeUrls: [replyUrl] })).toBeNull();
  const historical = { ...context, submittedAt: new Date(Date.now() - 600000).toISOString() };
  const muchLater = { ...candidate, publishedAt: new Date(Date.now() - 300000).toISOString() };
  expect(selectReplyCandidate([muchLater], historical)).toBeNull();
  expect(() =>
    selectReplyCandidate(
      [candidate, { ...candidate, url: "https://www.threads.com/@operator/post/SECOND" }],
      context,
    ),
  ).toThrow(/Lebih dari satu/);
});
test("fresh permalink verifies exact content and its immediate parent without any submit", async () => {
  const html = documentWith(
    post(target, "Cari motor", "2020-01-01T00:00:00Z") +
      post(replyUrl, text, candidate.publishedAt),
  );
  let navigations = 0;
  await page.route("**/*", (route) => {
    navigations++;
    return route.fulfill({ contentType: "text/html", body: html });
  });
  await page.goto(target);
  expect(await verifyThreadsReplyPublication(page, context)).toMatchObject({ replyUrl });
  expect(page.url()).toBe(replyUrl);
  expect(navigations).toBe(2);
});
test("waits for a late-rendered parent chain instead of treating the first frame as final", async () => {
  const parent = post(target, "Parent", "2020-01-01T00:00:00Z");
  const own = post(replyUrl, text, candidate.publishedAt);
  await page.route("**/*", (route) => {
    const body =
      route.request().url() === replyUrl
        ? documentWith(own) +
          `<script>setTimeout(()=>document.querySelector('article').insertAdjacentHTML('beforebegin',${JSON.stringify(parent)}),250)</script>`
        : documentWith(parent + own);
    return route.fulfill({ contentType: "text/html", body });
  });
  await page.goto(target);
  expect(await verifyThreadsReplyPublication(page, context)).toMatchObject({ replyUrl });
});
test("an identical reply under a different parent is not verified", async () => {
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: documentWith(
        post(
          route.request().url() === replyUrl ? "https://www.threads.com/@other/post/WRONG" : target,
          "Parent",
          "2020-01-01T00:00:00Z",
        ) + post(replyUrl, text, candidate.publishedAt),
      ),
    }),
  );
  await page.goto(target);
  const result = await verifyThreadsReplyPublication(page, context);
  expect(result.replyUrl).toBeNull();
  expect(result.reason).toMatch(/induk/);
});
test("a grandparent target does not prove a direct reply", async () => {
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: documentWith(
        post(target, "Grandparent", "2020-01-01T00:00:00Z") +
          post(
            "https://www.threads.com/@other/post/PARENT",
            "Actual parent",
            "2020-01-02T00:00:00Z",
          ) +
          post(replyUrl, text, candidate.publishedAt),
      ),
    }),
  );
  await page.goto(replyUrl);
  expect(await hasDirectParent(page, replyUrl, target)).toBe(false);
});
test("a quote immediately before the reply is not accepted as its parent", async () => {
  const quoted = `<article>${post("https://www.threads.com/@other/post/PARENT", "Actual parent", "2020-01-01T00:00:00Z")}${post(target, "Quoted target", "2020-01-02T00:00:00Z")}</article>`;
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: documentWith(quoted + post(replyUrl, text, candidate.publishedAt)),
    }),
  );
  await page.goto(replyUrl);
  expect(await hasDirectParent(page, replyUrl, target)).toBe(false);
});
test("an account switch after submission leaves verification ambiguous", async () => {
  await page.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: documentWith(
        post(target, "Parent", "2020-01-01T00:00:00Z") +
          post(replyUrl, text, candidate.publishedAt),
        "switched",
      ),
    }),
  );
  await page.goto(target);
  expect(await verifyThreadsReplyPublication(page, context)).toMatchObject({
    replyUrl: null,
    reason: expect.stringMatching(/Akun berubah/),
  });
});

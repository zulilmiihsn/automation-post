const { chromium } = require("playwright");
const PostUrlResolver = require("../src/services/postUrlResolver");

jest.setTimeout(30000);

test("kandidat harus unik dengan penulis, teks, foto dan tautan waktu", async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    const card = `<div><a href="https://www.facebook.com/profile.php?id=1">Akun Test</a><a href="https://www.facebook.com/profile.php?__tn__=%2CO%2CP-R">waktu</a><div>Motor biru kondisi baik</div><a href="https://www.facebook.com/photo/?fbid=123">foto</a></div>`;
    await page.setContent(card);
    const r = new PostUrlResolver(page, "TEST");
    const options = { text: "Motor biru kondisi baik", expectedActor: "Akun Test", photosCount: 1 };
    expect(await r._findMasterTimeCandidate(options)).toEqual({ photoIds: ["123"] });
    expect(await r._findMasterTimeCandidate({ ...options, expectedActor: "Akun Lain" })).toBeNull();
    expect(await r._findMasterTimeCandidate({ ...options, photosCount: 2 })).toBeNull();
    await page.setContent(card + card);
    expect(await r._findMasterTimeCandidate(options)).toBeNull();
  } finally {
    await browser.close();
  }
});

test("resolver master menolak waktu ambigu, post lama, dan tautan yang sudah tercatat", async () => {
  const minute = Math.floor(Date.now() / 60000) * 60000;
  const page = { isClosed: () => false, reload: jest.fn().mockResolvedValue(undefined) };
  const r = new PostUrlResolver(page, "TEST");
  r._findMasterTimeCandidate = jest.fn().mockResolvedValue({ photoIds: ["1"] });
  r._readMasterTimelineCandidates = jest.fn().mockResolvedValue([
    {
      postId: "123",
      actor: "Akun Test",
      text: "Motor",
      creationTime: (minute - 60000) / 1000,
      permalink: "https://www.facebook.com/test/posts/123",
    },
  ]);
  r._openMasterTimeCandidate = jest.fn();
  const opts = {
    text: "Motor",
    expectedActor: "Akun Test",
    photosCount: 1,
    publishStartedAt: minute - 120000,
    timeoutMs: 100,
  };
  const url = "https://www.facebook.com/test/posts/123";
  r._openMasterTimeCandidate.mockResolvedValue({ postUrl: url, timestamp: minute - 60000 });
  await expect(r.resolve(opts)).resolves.toBe(url);
  await expect(r.resolve({ ...opts, publishStartedAt: minute - 60000 })).resolves.toBeNull();
  await expect(
    r.resolve({ ...opts, beforeLinks: ["https://web.facebook.com/test/posts/123?tracking=old"] }),
  ).resolves.toBeNull();
  r._readMasterTimelineCandidates.mockResolvedValue([]);
  r._openMasterTimeCandidate.mockResolvedValue({ postUrl: url, timestamp: minute - 60000 });
  await expect(r.resolve(opts)).resolves.toBeNull();
});

test("bukti detik dan permalink dialog harus cocok untuk post pada menit klik", async () => {
  const now = Date.now();
  const clicked = now - 5000;
  const url = "https://www.facebook.com/test/posts/123";
  const page = { isClosed: () => false, reload: jest.fn().mockResolvedValue(undefined) };
  const resolver = new PostUrlResolver(page, "TEST");
  resolver._findMasterTimeCandidate = jest.fn().mockResolvedValue({ photoIds: ["1"] });
  resolver._readMasterTimelineCandidates = jest.fn().mockResolvedValue([
    {
      postId: "123",
      actor: "Akun Test",
      text: "Motor biru",
      creationTime: Math.floor((clicked + 2000) / 1000),
      permalink: url,
    },
  ]);
  resolver._openMasterTimeCandidate = jest
    .fn()
    .mockResolvedValue({ postUrl: url, timestamp: null });
  const options = {
    text: "Motor biru",
    expectedActor: "Akun Test",
    photosCount: 1,
    publishStartedAt: clicked,
    timeoutMs: 100,
  };
  await expect(resolver.resolve(options)).resolves.toBe(url);
  await expect(resolver.resolve({ ...options, text: "Motor biru " })).resolves.toBe(url);
  await expect(resolver.resolve({ ...options, text: "Motor merah " })).resolves.toBeNull();
  resolver._openMasterTimeCandidate.mockResolvedValue({
    postUrl: "https://www.facebook.com/test/posts/456",
    timestamp: null,
  });
  await expect(resolver.resolve(options)).resolves.toBeNull();
  resolver._openMasterTimeCandidate.mockResolvedValue({ postUrl: url, timestamp: null });
  await expect(resolver.resolve({ ...options, beforeLinks: [url] })).resolves.toBeNull();
  resolver._readMasterTimelineCandidates.mockResolvedValue([
    {
      postId: "123",
      actor: "Akun Test",
      text: "Motor biru",
      creationTime: Math.floor(clicked / 1000),
      permalink: url,
    },
  ]);
  await expect(resolver.resolve(options)).resolves.toBeNull();
});

test("tanpa identitas atau waktu publish resolver tidak menebak", async () => {
  const r = new PostUrlResolver({}, "TEST");
  await expect(r.resolve({ text: "Motor", publishStartedAt: Date.now() })).resolves.toBeNull();
});

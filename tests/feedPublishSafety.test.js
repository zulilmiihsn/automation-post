const { chromium } = require("playwright");
const FeedService = require("../src/services/feedService");

jest.setTimeout(30000);

test("publish Feed hanya satu klik walaupun penutupan composer tertunda", async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  try {
    await page.setContent(`
      <div role="dialog" id="composer"><div role="button" aria-label="Post">Post</div></div>
      <script>window.clicks=0;document.querySelector('[aria-label="Post"]').addEventListener('click',()=>{window.clicks++;setTimeout(()=>document.getElementById('composer').remove(),800)});</script>
    `);
    const service = new FeedService(page, "TEST");
    const reserve = jest.fn().mockResolvedValue(true);
    await service._publishOnce(
      page.locator("#composer"),
      page.getByRole("button", { name: "Post" }),
      reserve,
    );
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(await page.evaluate(() => window.clicks)).toBe(1);
  } finally {
    await browser.close();
  }
});

test("reservasi yang sudah ada membatalkan publish sebelum klik", async () => {
  const click = jest.fn();
  const service = new FeedService({}, "TEST");
  await expect(service._publishOnce({}, { click }, async () => false)).rejects.toMatchObject({
    code: "MASTER_FEED_PENDING",
  });
  expect(click).not.toHaveBeenCalled();
});

test("error klik Feed menghasilkan hasil ambigu tanpa klik ulang", async () => {
  const click = jest.fn().mockRejectedValue(new Error("timeout"));
  const service = new FeedService({}, "TEST");
  await expect(service._publishOnce({}, { click }, async () => true)).rejects.toMatchObject({
    code: "FEED_PUBLISH_UNCERTAIN",
  });
  expect(click).toHaveBeenCalledTimes(1);
});

test("postToFeed menolak jika beforePublish tidak disediakan (fail closed)", async () => {
  const service = new FeedService({}, "TEST");
  await expect(service.postToFeed({ text: "Halo" }, {})).rejects.toMatchObject({
    code: "FEED_RESERVATION_REQUIRED",
  });
});

test("uploadMedia gagal (tidak degrade ke teks) jika foto yang dideklarasikan hilang", async () => {
  const service = new FeedService({}, "TEST");
  await expect(service.uploadMedia(["assets/tidak-ada-12345.jpg"])).rejects.toThrow(
    /Foto listing tidak ditemukan/,
  );
});

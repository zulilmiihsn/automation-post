const ScraperService = require("../src/services/scraperService");
const AIService = require("../src/services/aiService");
const { chromium } = require("playwright");

jest.setTimeout(30000);

describe("ScraperService strict extraction (no fallback)", () => {
  test("extracts a single visible caption from the modal and ignores other areas", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(`
        <meta property="og:description" content="A different caption">
        <div role="main"><div data-ad-comet-preview="message">Background post</div></div>
        <div role="dialog" aria-modal="true">
          <div data-ad-comet-preview="message">Caption listing yang dipilih</div>
          <div data-ad-comet-preview="message" hidden>Hidden duplicate</div>
        </div>
      `);
      const scraper = new ScraperService(page, "TEST");
      await expect(scraper.extractCaption()).resolves.toEqual({
        text: "Caption listing yang dipilih",
        method: "adPreviewMessage",
      });
      await page.locator('[aria-modal="true"]').evaluate((dialog) => {
        dialog.insertAdjacentHTML(
          "beforeend",
          '<div data-ad-comet-preview="message">Second visible caption</div>',
        );
      });
      await expect(scraper.extractCaption()).resolves.toEqual({ text: "", method: "none" });
      await page.locator('[aria-modal="true"]').evaluate((dialog) => dialog.remove());
      await expect(scraper.extractCaption()).resolves.toEqual({ text: "", method: "none" });
    } finally {
      await browser.close();
    }
  });

  test("does not open an image when the scoped source has no usable photo", async () => {
    const dialog = {
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue(null),
    };
    const page = {
      locator: jest.fn(),
      keyboard: { press: jest.fn() },
    };
    const scraper = new ScraperService(page, "TEST");
    jest.spyOn(scraper, "_postDialog").mockReturnValue(dialog);

    const urls = await scraper.collectImageUrls();
    expect(urls).toEqual([]);
    expect(page.locator).not.toHaveBeenCalled();
  });

  test("does not extract photos when a separate theater dialog fails to open", async () => {
    const click = jest.fn().mockResolvedValue(undefined);
    const page = {
      locator: jest
        .fn()
        .mockReturnValueOnce({ click })
        .mockReturnValueOnce({ count: jest.fn().mockResolvedValue(0) }),
      keyboard: { press: jest.fn() },
    };
    const scraper = new ScraperService(page, "TEST");
    jest.spyOn(scraper, "_postDialog").mockReturnValue({
      count: jest.fn().mockResolvedValue(1),
      evaluate: jest.fn().mockResolvedValue({ id: "temp-theater-abc", photoPath: "/img" }),
    });
    scraper.engine.delay = jest.fn().mockResolvedValue(undefined);

    const urls = await scraper.collectImageUrls();
    expect(click).toHaveBeenCalledTimes(1);
    expect(urls).toEqual([]);
    expect(page.keyboard.press).not.toHaveBeenCalled();
  });

  test("reads the loaded source for the gallery photo opened from the post", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const photoUrl = "https://scontent.fbcdn.net/photo.svg?token=fixture";
      await page.route("https://scontent.fbcdn.net/**", (route) =>
        route.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"/>',
        }),
      );
      await page.setContent(`
        <div role="dialog" aria-modal="true" id="post">
          <div data-ad-comet-preview="message">Caption listing yang dipilih</div>
          <img width="400" height="400" src="${photoUrl}">
        </div>
        <div role="dialog" id="theater" hidden>
          <img width="400" height="400" src="${photoUrl}" data-srcset="https://scontent.fbcdn.net/not-the-photo.svg 999w">
        </div>
        <script>
          const post = document.querySelector("#post");
          post.querySelector("img").onclick = () => {
            post.hidden = true;
            document.querySelector("#theater").hidden = false;
          };
        </script>
      `);
      const scraper = new ScraperService(page, "TEST");
      jest.spyOn(scraper.engine, "delay").mockResolvedValue(undefined);

      await expect(scraper.collectImageUrls()).resolves.toEqual([photoUrl]);
    } finally {
      await browser.close();
    }
  });

  test("refuses to return a publishable listing without a verified caption", async () => {
    const scraper = new ScraperService({}, "TEST");
    jest.spyOn(scraper.engine, "navigateAndStabilize").mockResolvedValue(undefined);
    jest.spyOn(scraper, "_stabilizePost").mockResolvedValue(undefined);
    jest.spyOn(scraper, "extractCaption").mockResolvedValue({ text: "", method: "none" });
    const photos = jest.spyOn(scraper, "collectImageUrls");

    await expect(scraper.scrapeListing("https://www.facebook.com/post")).rejects.toThrow(
      "caption pada dialog postingan tidak terverifikasi",
    );
    expect(photos).not.toHaveBeenCalled();
  });

  test("refuses to return a publishable listing when AI enrichment fails", async () => {
    const scraper = new ScraperService({}, "TEST");
    const processListing = jest.spyOn(AIService, "processListing").mockResolvedValue(null);
    jest.spyOn(scraper.engine, "navigateAndStabilize").mockResolvedValue(undefined);
    jest.spyOn(scraper, "_stabilizePost").mockResolvedValue(undefined);
    jest
      .spyOn(scraper, "extractCaption")
      .mockResolvedValue({ text: "Jual motor", method: "adPreviewMessage" });
    jest.spyOn(scraper, "collectImageUrls").mockResolvedValue(["https://scontent.fbcdn.net/img"]);
    const downloads = jest.spyOn(scraper, "downloadImages");

    try {
      await expect(scraper.scrapeListing("https://www.facebook.com/post")).rejects.toThrow(
        "pengayaan AI tidak menghasilkan listing yang valid",
      );
      expect(downloads).not.toHaveBeenCalled();
    } finally {
      processListing.mockRestore();
    }
  });
});

const { chromium } = require("playwright");
const FeedService = require("../src/services/feedService");

jest.setTimeout(30000);
test.each([true, false])(
  "paste Feed satu kali dan verifikasi teks lengkap (lengkap=%s)",
  async (complete) => {
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
      await page.setContent(
        `<div role="dialog"><div role="textbox" contenteditable="true"></div></div><script>window.pastes=0; document.querySelector('[role="textbox"]').addEventListener('paste', e => { window.pastes++; e.target.innerText = ${complete} ? e.clipboardData.getData('text/plain') : 'terpotong'; });</script>`,
      );
      const service = new FeedService(page, "TEST");
      if (!complete) service.engine.waitForCondition = async (fn) => fn();
      const result = service._pasteDescriptionToComposer(
        page.getByRole("dialog"),
        "Baris pertama\nBaris kedua",
      );
      if (complete) await expect(result).resolves.toBeUndefined();
      else await expect(result).rejects.toThrow("Deskripsi Feed tidak cocok lengkap");
      expect(await page.evaluate(() => window.pastes)).toBe(1);
    } finally {
      await browser.close();
    }
  },
);

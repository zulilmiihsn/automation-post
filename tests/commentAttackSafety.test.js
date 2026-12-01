const { chromium } = require("playwright");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
jest.mock("../src/utils/assetFiles", () => ({ resolveAssetPath: jest.fn() }));
const { resolveAssetPath } = require("../src/utils/assetFiles");
const CommentService = require("../src/services/commentService");

jest.setTimeout(30000);

let browser;
let dir;
let photo;
beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "comment-photo-"));
  photo = path.join(dir, "photo.png");
  fs.writeFileSync(photo, "photo");
  browser = await chromium.launch({ headless: true });
});
beforeEach(() => resolveAssetPath.mockReset().mockReturnValue(photo));
afterAll(async () => {
  await browser?.close();
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
});

async function fixture(target = "https://www.facebook.com/test/posts/123") {
  const page = await browser.newPage();
  await page.setContent(`
    <style>[contenteditable="true"] { white-space: pre-wrap; }</style>
    <div role="dialog"><div role="textbox" contenteditable="true" aria-label="Write a comment"></div><li><div aria-label="Attach a photo or video">Foto</div><input type="file" accept="image/*"></li></div>
    <script>
      window.submits = 0;
      document.querySelector('input[type="file"]').addEventListener('change', () => {
        const preview = document.createElement('div');
        preview.setAttribute('aria-label', 'Remove Photo');
        preview.textContent = 'Hapus';
        document.querySelector('[role="dialog"]').appendChild(preview);
      });
      document.querySelector('[role="textbox"]').addEventListener('keydown', (event) => {
        if (event.key === 'Enter') { event.preventDefault(); window.submittedText = event.currentTarget.innerText; window.submits++; event.currentTarget.textContent = ''; }
      });
    </script>
  `);
  page.url = () => target;
  return page;
}

test("satu Enter setelah reservasi dan tanpa jeda tetap", async () => {
  const page = await fixture();
  try {
    const service = new CommentService(page, "TEST");
    const beforeSubmit = jest.fn().mockResolvedValue(true);
    const result = await service.commentOnPost(
      page.url(),
      { description: "Komentar uji", photos: ["photo.png"] },
      { beforeSubmit },
    );
    expect(result).toMatchObject({ success: true, status: "submitted" });
    expect(beforeSubmit).toHaveBeenCalledTimes(1);
    expect(await page.evaluate(() => window.submits)).toBe(1);
    expect(await page.evaluate(() => window.submittedText)).toBe(
      "Komentar uji\nLagi cari motor lain juga? Cek pilihan lainnya di https://belimotorsah.vercel.app/cari ya, siapa tahu ada yang cocok 🙌",
    );
  } finally {
    await page.close();
  }
});

test("menunggu kotak komentar berlabel Indonesia yang muncul belakangan", async () => {
  const page = await fixture();
  try {
    await page.locator('[role="textbox"]').evaluate((box) => {
      box.setAttribute("aria-label", "Tulis komentar...");
      box.style.display = "none";
      setTimeout(() => {
        box.style.display = "block";
      }, 200);
    });
    const service = new CommentService(page, "TEST");
    const result = await service.commentOnPost(
      page.url(),
      { description: "Komentar uji", photos: ["photo.png"] },
      { beforeSubmit: async () => true },
    );
    expect(result).toMatchObject({ success: true, status: "submitted" });
    expect(await page.evaluate(() => window.submits)).toBe(1);
  } finally {
    await page.close();
  }
});

test("dua kotak komentar yang terlihat dihentikan sebelum reservasi", async () => {
  const page = await fixture();
  try {
    await page.locator('[role="textbox"]').evaluate((box) => {
      box.after(box.cloneNode(true));
    });
    const beforeSubmit = jest.fn().mockResolvedValue(true);
    const service = new CommentService(page, "TEST");
    const result = await service.commentOnPost(
      page.url(),
      { description: "Komentar uji", photos: ["photo.png"] },
      { beforeSubmit },
    );
    expect(result.success).toBe(false);
    expect(result.error).toContain("tidak unik");
    expect(beforeSubmit).not.toHaveBeenCalled();
    expect(await page.evaluate(() => window.submits)).toBe(0);
  } finally {
    await page.close();
  }
});

test("reservasi ditolak tidak menekan Enter", async () => {
  const page = await fixture();
  try {
    const service = new CommentService(page, "TEST");
    const result = await service.commentOnPost(
      page.url(),
      { description: "Komentar uji", photos: ["photo.png"] },
      { beforeSubmit: async () => false },
    );
    expect(result).toMatchObject({ success: false, blocked: true });
    expect(await page.evaluate(() => window.submits)).toBe(0);
  } finally {
    await page.close();
  }
});

test("hasil ambigu tidak menekan Enter lagi", async () => {
  const page = await fixture();
  try {
    const service = new CommentService(page, "TEST");
    page.waitForFunction = jest.fn().mockRejectedValue(new Error("timeout"));
    const result = await service.commentOnPost(
      page.url(),
      { description: "Komentar uji", photos: ["photo.png"] },
      { beforeSubmit: async () => true },
    );
    expect(result).toMatchObject({ success: false, uncertain: true });
    expect(await page.evaluate(() => window.submits)).toBe(1);
  } finally {
    await page.close();
  }
});

test("lampiran harus muncul sebelum satu kali submit", async () => {
  const page = await fixture();
  try {
    const service = new CommentService(page, "TEST");
    const result = await service.commentOnPost(
      page.url(),
      { description: "Komentar uji", photos: ["photo.png"] },
      { beforeSubmit: async () => true },
    );
    expect(result).toMatchObject({ success: true, status: "submitted" });
    expect(await page.evaluate(() => window.submits)).toBe(1);
    expect(await page.locator('[aria-label="Remove Photo"]').count()).toBe(1);
  } finally {
    await page.close();
  }
});

test("tanpa foto proses berhenti tanpa mengirim komentar teks saja", async () => {
  const page = await fixture();
  try {
    const beforeSubmit = jest.fn();
    const service = new CommentService(page, "TEST");
    const result = await service.commentOnPost(
      page.url(),
      { description: "Komentar uji", photos: [] },
      { beforeSubmit },
    );
    expect(result).toMatchObject({ success: false, error: "Foto komentar tidak tersedia" });
    expect(beforeSubmit).not.toHaveBeenCalled();
    expect(await page.evaluate(() => window.submits)).toBe(0);
  } finally {
    await page.close();
  }
});

test("foto yang sudah ada di composer tidak ditimpa", async () => {
  const page = await fixture();
  try {
    await page.locator('[role="dialog"]').evaluate((dialog) => {
      const preview = document.createElement("div");
      preview.setAttribute("aria-label", "Remove Photo");
      preview.textContent = "Foto yang sudah ada";
      dialog.appendChild(preview);
    });
    const beforeSubmit = jest.fn();
    const service = new CommentService(page, "TEST");
    const result = await service.commentOnPost(
      page.url(),
      { description: "Komentar uji", photos: ["photo.png"] },
      { beforeSubmit },
    );
    expect(result).toMatchObject({
      success: false,
      error: "Kotak komentar sudah memiliki foto; tidak ditimpa",
    });
    expect(beforeSubmit).not.toHaveBeenCalled();
    expect(await page.evaluate(() => window.submits)).toBe(0);
  } finally {
    await page.close();
  }
});

test("foto pertama tidak ditemukan tidak beralih ke foto kedua", async () => {
  const page = await fixture();
  try {
    resolveAssetPath.mockReset().mockReturnValue(null);
    const service = new CommentService(page, "TEST");
    const beforeSubmit = jest.fn();
    const result = await service.commentOnPost(
      page.url(),
      { description: "Komentar uji", photos: ["missing.png", "valid.png"] },
      { beforeSubmit },
    );
    expect(result).toMatchObject({
      success: false,
      error: "Foto pertama komentar tidak ditemukan",
    });
    expect(resolveAssetPath).toHaveBeenCalledTimes(1);
    expect(resolveAssetPath).toHaveBeenCalledWith("missing.png", { mustExist: true });
    expect(beforeSubmit).not.toHaveBeenCalled();
    expect(await page.evaluate(() => window.submits)).toBe(0);
  } finally {
    await page.close();
  }
});

test("reply dan preview berada di wadah komentar yang dituju meski di luar artikel dan form", async () => {
  const target = "https://www.facebook.com/test/posts/123?comment_id=42";
  const page = await fixture(target);
  try {
    await page.locator('[role="dialog"]').evaluate((dialog) => {
      const container = document.createElement("div");
      const article = document.createElement("div");
      article.setAttribute("role", "article");
      article.innerHTML =
        '<a href="https://www.facebook.com/test/posts/123?comment_id=42">comment</a><button>Reply</button>';
      article.querySelector("button").addEventListener("click", () => {
        const form = document.createElement("form");
        form.setAttribute("role", "presentation");
        form.innerHTML =
          '<div role="textbox" contenteditable="true" aria-label="Write a reply"></div><li><div aria-label="Attach a photo">Foto</div><input type="file" accept="image/*"></li>';
        const reply = form.querySelector('[role="textbox"]');
        form.querySelector("input").addEventListener("change", () => {
          const preview = document.createElement("div");
          preview.setAttribute("aria-label", "Remove Photo");
          preview.textContent = "Hapus";
          container.appendChild(preview);
        });
        reply.addEventListener("keydown", (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            window.submittedText = reply.innerText;
            window.submits++;
            reply.textContent = "";
          }
        });
        container.appendChild(form);
      });
      container.appendChild(article);
      const existingReply = document.createElement("div");
      existingReply.setAttribute("role", "article");
      existingReply.innerHTML =
        '<a href="https://www.facebook.com/test/posts/123?comment_id=42&reply_comment_id=77">Balasan sebelumnya</a>';
      container.appendChild(existingReply);
      dialog.appendChild(container);
    });
    const service = new CommentService(page, "TEST");
    const result = await service.commentOnPost(
      target,
      { description: "Balasan uji", photos: ["photo.png"] },
      { beforeSubmit: async () => true },
    );
    expect(result).toMatchObject({ success: true, status: "submitted" });
    expect(await page.evaluate(() => window.submits)).toBe(1);
    expect(await page.locator('[aria-label="Write a comment"]').innerText()).toBe("");
    expect(await page.evaluate(() => window.submittedText)).toContain(
      "https://belimotorsah.vercel.app/cari",
    );
  } finally {
    await page.close();
  }
});

test("target reply tanpa artikel tidak dialihkan ke komentar utama", async () => {
  const target = "https://www.facebook.com/test/posts/123?comment_id=42";
  const page = await fixture(target);
  try {
    await page.locator('[role="dialog"]').evaluate((dialog) => {
      const anchor = document.createElement("a");
      anchor.href = "https://www.facebook.com/test/posts/123?comment_id=42";
      anchor.textContent = "comment";
      dialog.appendChild(anchor);
    });
    const service = new CommentService(page, "TEST");
    const beforeSubmit = jest.fn();
    const result = await service.commentOnPost(
      target,
      { description: "Balasan uji", photos: ["photo.png"] },
      { beforeSubmit },
    );
    expect(result).toMatchObject({ success: false, error: "Wadah reply tidak ditemukan" });
    expect(beforeSubmit).not.toHaveBeenCalled();
    expect(await page.evaluate(() => window.submits)).toBe(0);
  } finally {
    await page.close();
  }
});

test("URL reply bertingkat ditolak tanpa dialihkan ke komentar induk", async () => {
  const service = new CommentService({}, "TEST");
  const beforeSubmit = jest.fn();
  const result = await service.commentOnPost(
    "https://www.facebook.com/test/posts/123?comment_id=42&reply_comment_id=77",
    { description: "Balasan uji", photos: ["photo.png"] },
    { beforeSubmit },
  );
  expect(result).toMatchObject({
    success: false,
    error: "Target balasan bertingkat belum didukung",
  });
  expect(beforeSubmit).not.toHaveBeenCalled();
});

test("identitas permalink tetap mempertahankan ID post dan komentar", () => {
  const service = new CommentService({}, "TEST");
  expect(
    service.normalizeUrl(
      "https://web.facebook.com/permalink.php?story_fbid=123&id=45&comment_id=99&tracking=1",
    ),
  ).toBe("https://www.facebook.com/permalink.php?story_fbid=123&id=45&comment_id=99");
  expect(service.normalizeUrl("https://evil.example/posts/123")).toBeNull();
});

/**
 * Regression test viral share, termasuk tombol Share yang masih loading.
 *
 * Test memakai browser Playwright asli + halaman fixture lokal, bukan Facebook.
 */
const { chromium } = require("playwright");
const ShareService = require("../src/services/shareService");

jest.setTimeout(60000);

let browser = null;

beforeAll(async () => {
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    console.warn(`Playwright browser tidak tersedia, UI test dilewati: ${error.message}`);
  }
});

afterAll(async () => {
  if (browser) await browser.close();
});

async function newPage(html) {
  const page = await browser.newPage();
  await page.setContent(html, { waitUntil: "domcontentloaded" });
  return page;
}

describe("ShareService (Playwright DOM)", () => {
  test("daftar penuh menemukan grup setelah sepuluh hasil pencarian Facebook", async () => {
    if (!browser) return;
    const page = await newPage(`
      <div role="dialog">
        <input type="search" aria-label="Cari grup" value="berau">
        <div id="list" style="height: 120px; overflow-y: auto"></div>
      </div>
      <script>
        const list = document.getElementById('list');
        const search = document.querySelector('input');
        function draw(count) {
          list.innerHTML = Array.from({length: count}, (_, i) =>
            '<div role="button" style="height: 40px">Grup Berau ' + (i + 1) + '</div>'
          ).join('');
        }
        draw(10);
        search.addEventListener('input', () => { if (!search.value) draw(10); });
        list.addEventListener('scroll', () => {
          if (!search.value && list.scrollTop > 0 && list.children.length === 10) draw(12);
        });
      </script>
    `);
    const service = new ShareService(page, "TEST");
    service.maxGroupScrollAttempts = 5;
    const seen = new Set(Array.from({ length: 10 }, (_, i) => `Grup Berau ${i + 1}`));
    const selected = await service._selectNextGroup(page.getByRole("dialog"), "berau", seen);
    expect(selected?.name).toBe("Grup Berau 11");
    expect(await page.getByRole("searchbox").inputValue()).toBe("");
    await page.close();
  });

  test("identitas grup tidak bergeser ketika daftar disusun ulang sebelum klik", async () => {
    if (!browser) return;
    const page = await newPage(`
      <div role="dialog"><input type="search" aria-label="Cari grup">
        <div id="list">
          <div role="button" data-id="1">Berau Pertama<a href="/groups/1/">link</a></div>
          <div role="button" data-id="2">Berau Kedua<a href="/groups/2/">link</a></div>
        </div>
      </div>
      <script>
        window.clicked = null;
        document.getElementById('list').addEventListener('click', e => {
          window.clicked = e.target.closest('[role="button"]')?.dataset.id;
        });
      </script>
    `);
    const service = new ShareService(page, "TEST");
    const selected = await service._selectNextGroup(page.getByRole("dialog"), "berau", new Set());
    expect(selected.groupId).toBe("1");
    await page.locator('[data-id="2"]').evaluate((node) => node.parentElement.prepend(node));
    await service._clickShareControl(selected.locator);
    expect(await page.evaluate(() => window.clicked)).toBe("1");
    await page.close();
  });

  test("identitas klik yang berbeda diblokir sebelum submit", async () => {
    if (!browser) return;
    const page = await newPage(`
      <div role="dialog">
        <div role="button" id="second" aria-label="Berau Kedua"><a href="/groups/2/">Berau Kedua</a></div>
      </div>
    `);
    const service = new ShareService(page, "TEST");
    const result = await service._clickSelectedGroup({
      locator: page.locator("#second"),
      name: "Berau Pertama",
      groupId: "1",
    });
    expect(result).toBe(false);
    await page.close();
  });

  test("grup yang hilang tidak dialihkan ke baris lain", async () => {
    if (!browser) return;
    const page = await newPage(`
      <div role="dialog"><input type="search" aria-label="Cari grup">
        <div role="button" id="first">Berau Pertama<a href="/groups/1/">link</a></div>
        <div role="button" id="second">Berau Kedua<a href="/groups/2/">link</a></div>
      </div>
    `);
    const service = new ShareService(page, "TEST");
    const selected = await service._selectNextGroup(page.getByRole("dialog"), "berau", new Set());
    await page.locator("#first").evaluate((node) => node.remove());
    expect(await selected.locator.count()).toBe(0);
    await page.close();
  });

  test.each([
    "Share Ri Yourchoice's post",
    "Share Ri Yourchoice's post, 76 shares",
    "Bagikan postingan Andi Kurya",
    "Bagikan postingan Ri Yourchoice, 2 kali dibagikan",
  ])("mengenali tombol post sumber dengan label %s", async (label) => {
    if (!browser) return;
    const page = await newPage(
      `<div role="dialog"><div>Bismillah, Yamaha Nmax 2022.</div><div role="button" aria-label="${label}">Share</div></div><div role="dialog"><div>Post lain</div><div role="button" aria-label="Share Other's post">Share</div></div>`,
    );
    const service = new ShareService(page, "TEST");
    service.sourceFingerprint = "bismillah, yamaha nmax 2022.";
    const button = await service._findShareButton();
    expect(button).not.toBeNull();
    expect(await button.getAttribute("aria-label")).toBe(label);
    await page.close();
  });

  test("tidak mengambil tombol dari article ketika dialog post sumber tidak tersedia", async () => {
    if (!browser) return;
    const page = await newPage(
      `<div role="main"><div role="article">Postingan viral<div role="button" aria-label="Share">Share</div></div></div>`,
    );
    const service = new ShareService(page, "TEST");
    service.sourceFingerprint = "postingan viral";
    expect(await service._findShareButton()).toBeNull();
    await page.close();
  });

  test("menunggu tombol Share yang baru muncul setelah 6 detik", async () => {
    if (!browser) return;
    const page = await newPage(`
			<div role="main">Halaman sumber</div>
			<div role="dialog">
				<div>Postingan viral.</div>
				<div id="actions"></div>
			</div>
			<script>
				setTimeout(() => {
					document.getElementById("actions").innerHTML =
						'<div role="button" aria-label="Bagikan">Bagikan</div>';
				}, 6000);
			</script>
		`);

    const service = new ShareService(page, "TEST");
    const startedAt = Date.now();
    const ready = await service._waitForShareButton(15000);

    expect(ready.status).toBe("found");
    expect(Date.now() - startedAt).toBeGreaterThan(5500);
    await page.close();
  });

  test("alur share ke grup: menu, pilih grup, composer, submit", async () => {
    if (!browser) return;
    const page = await newPage(`
			<div role="main">
				<div role="article">
					<div>Postingan viral untuk dijual.</div>
					<a href="https://www.facebook.com/budi/posts/123">Baru saja</a>
				</div>
			</div>
			<div role="dialog" id="post-modal">
				<div>Krisna Mukti's post</div>
                <div>caption test</div>
                <div id="actions"></div>
				<div role="textbox" contenteditable="true" aria-label="Write a comment…"></div>
			</div>
			<script>
				setTimeout(() => {
					document.getElementById("actions").innerHTML =
						'<div role="button" data-action="share" aria-label="Bagikan">Bagikan</div>';
				}, 800);

				document.addEventListener("click", (event) => {
					const target = event.target.closest("[data-action], #group-item, #submit");
					if (!target) return;

					if (target.dataset.action === "share") {
						const menu = document.createElement("div");
						menu.setAttribute("role", "menu");
						menu.innerHTML = '<div role="menuitem" data-action="to-group">Bagikan ke grup</div>';
						document.body.appendChild(menu);
					}

					if (target.dataset.action === "to-group") {
						document.querySelector('[role="menu"]')?.remove();
						const dialog = document.createElement("div");
						dialog.setAttribute("role", "dialog");
						dialog.id = "group-dialog";
						dialog.innerHTML = \`
							<div>Bagikan ke grup</div>
							<input type="search" aria-label="Cari grup" />
							<div role="button" id="group-item" aria-label="Jual Beli Barang Bekas">
								<a href="https://www.facebook.com/groups/12345/">Jual Beli Barang Bekas</a>
							</div>\`;
						document.body.appendChild(dialog);
					}

					if (target.id === "group-item") {
						document.getElementById("group-dialog")?.remove();
						const composer = document.createElement("div");
						composer.setAttribute("role", "dialog");
						composer.id = "composer-dialog";
						composer.innerHTML = \`
							<div>Create post · Public group</div>
							<div role="textbox" contenteditable="true" aria-label="Create a public post..."></div>
							<div role="button" id="submit" aria-label="Post">Post</div>\`;
						composer.querySelector('[role="textbox"]').addEventListener("paste", (e) => {
							e.currentTarget.textContent = e.clipboardData.getData("text/plain");
						});
						document.body.appendChild(composer);
					}

					if (target.id === "submit") {
						document.getElementById("composer-dialog")?.remove();
					}
				});
			</script>
		`);

    const service = new ShareService(page, "TEST");
    service.maxGroupScrollAttempts = 1;

    service.engine.navigateAndStabilize = async () => {};
    service._ensureOnPost = async () => {};
    page.url = () => "https://www.facebook.com/budi/posts/123";
    const reserve = jest.fn(() => true);
    const results = await service.shareToGroups(
      "https://www.facebook.com/budi/posts/123",
      "jual beli",
      1,
      "caption test",
      { reserve },
    );

    expect(reserve).toHaveBeenCalledWith("123", "12345", "Jual Beli Barang Bekas");
    expect(results).toContainEqual(
      expect.objectContaining({
        group: "Jual Beli Barang Bekas",
        groupId: "12345",
        status: "submitted",
      }),
    );
    await page.close();
  });

  test("menutup picker dengan tombol Close meskipun input pencarian fokus", async () => {
    if (!browser) return;
    const page = await newPage(`
      <div role="dialog" id="picker"><input aria-label="Search for groups"><div role="button" aria-label="Close">x</div></div>
      <script>document.querySelector('[aria-label="Close"]').addEventListener('click', () => document.getElementById('picker').remove());</script>
    `);
    await page.getByRole("textbox").focus();
    const service = new ShareService(page, "TEST");
    expect(await service._closeGroupDialog(page.locator("#picker"))).toBe(true);
    expect(await page.locator("#picker").count()).toBe(0);
    await page.close();
  });

  test("composer grup privat mengenali editor Write something yang terlihat", async () => {
    if (!browser) return;
    const page = await newPage(
      `<div role="dialog"><h2>Create post</h2><div>Private group</div><div role="textbox" contenteditable="true" aria-label="Say something about this..." style="display:none"></div><div role="textbox" contenteditable="true" aria-label="Write something..."></div></div><script>document.querySelector('[aria-label="Write something..."]').addEventListener('paste', e => { e.currentTarget.textContent = e.clipboardData.getData('text/plain'); });</script>`,
    );
    const service = new ShareService(page, "TEST");
    const composer = await service._findGroupComposer();
    expect(composer).not.toBeNull();
    expect(await service._fillCaption(composer, "Caption lengkap")).toBe(true);
    expect(await page.getByRole("textbox", { name: "Write something..." }).innerText()).toBe(
      "Caption lengkap",
    );
    await page.close();
  });

  test("caption multiline dikirim lewat satu paste tanpa mengetik per karakter", async () => {
    if (!browser) return;
    const page = await newPage(
      `<div role="dialog"><div role="textbox" contenteditable="true" aria-label="Create a public post..."></div></div><script>window.pastes = 0; document.querySelector('[role="textbox"]').addEventListener('paste', e => { window.pastes++; e.currentTarget.textContent = e.clipboardData.getData('text/plain'); });</script>`,
    );
    const service = new ShareService(page, "TEST");
    const insert = jest.spyOn(page.keyboard, "insertText");
    const caption = "Jupiter 2024\n- Surat lengkap\n- Harga 24 juta";
    expect(await service._fillCaption(page.locator('[role="dialog"]'), caption)).toBe(true);
    expect(insert).not.toHaveBeenCalled();
    expect(await page.evaluate(() => window.pastes)).toBe(1);
    expect(await page.getByRole("textbox").textContent()).toBe(caption);
    await page.close();
  });

  test("mendeteksi akun terkunci sebelum mencoba share", async () => {
    if (!browser) return;
    const page = await newPage(
      "<div>Your account was locked on 10 November 2026 because it may have been hacked.</div>",
    );
    const service = new ShareService(page, "TEST");
    expect(await service.checkRestriction()).toBe("your account was locked");
    await page.close();
  });

  test("tombol Share di dialog sumber dipilih, bukan tombol feed di belakang", async () => {
    if (!browser) return;
    const page = await newPage(`
      <div role="main"><div role="article"><div role="button" aria-label="Share">Share lain</div></div></div>
      <div role="dialog"><div>Jupiter Mx King 2024</div><div role="button" aria-label="Share Krisna Mukti's post, 71 shares">71</div></div>
    `);
    const service = new ShareService(page, "TEST");
    service.sourceFingerprint = "jupiter mx king 2024";
    const button = await service._findShareButton();
    expect(await button.getAttribute("aria-label")).toBe("Share Krisna Mukti's post, 71 shares");
    service.sourceFingerprint = "sumber berbeda";
    expect(await service._findShareButton()).toBeNull();
    await page.close();
  });

  test("satu klik yang menonaktifkan tombol dan menutup composer dicatat terkirim", async () => {
    if (!browser) return;
    const page = await newPage(`
      <div role="dialog" id="composer"><div role="button" aria-label="Post">Post</div></div>
      <script>window.clicks=0;document.querySelector('[aria-label="Post"]').addEventListener('click', e => {
        window.clicks++; e.currentTarget.setAttribute('aria-disabled','true');
        setTimeout(() => { document.getElementById('composer').remove();
          const status = document.createElement('div'); status.setAttribute('role','status');
          status.textContent = 'Shared to your group.'; document.body.appendChild(status);
        }, 200);
      });</script>
    `);
    const service = new ShareService(page, "TEST");
    const startedAt = Date.now();
    expect(await service._submitGroupPost(page.locator("#composer"))).toBe("submitted");
    expect(Date.now() - startedAt).toBeLessThan(3000);
    expect(await page.evaluate(() => window.clicks)).toBe(1);
    await page.close();
  });

  test("submitted mencatat klik, bukan hasil pesan Facebook", async () => {
    if (!browser) return;
    const page = await newPage(`
      <div role="dialog" id="composer"><div role="button" aria-label="Post">Post</div></div>
      <script>document.querySelector('[aria-label="Post"]').addEventListener('click', e => {
        e.currentTarget.setAttribute('aria-disabled','true');
        setTimeout(() => { document.getElementById('composer').remove();
          const alert = document.createElement('div'); alert.setAttribute('role','alert');
          alert.textContent = 'Something went wrong'; document.body.appendChild(alert);
        }, 200);
      });</script>
    `);
    const service = new ShareService(page, "TEST");
    expect(await service._submitGroupPost(page.locator("#composer"))).toBe("submitted");
    await page.close();
  });

  test("submit lambat hanya diklik sekali tanpa menunggu pesan status", async () => {
    if (!browser) return;
    const page = await newPage(`
      <div role="dialog" id="composer"><div role="button" aria-label="Post">Post</div></div>
      <script>window.clicks = 0; document.querySelector('[aria-label="Post"]').addEventListener('click', () => { window.clicks++; setTimeout(() => document.getElementById('composer')?.remove(), 1200); });</script>
    `);
    const service = new ShareService(page, "TEST");
    const result = await service._submitGroupPost(page.locator("#composer"));
    expect(result).toBe("submitted");
    expect(await page.evaluate(() => window.clicks)).toBe(1);
    await page.close();
  });

  test("submit tidak mengklaim status persetujuan admin", async () => {
    if (!browser) return;
    const page = await newPage(`
			<div role="dialog" id="composer-dialog">
				<div>Create post · Public group</div>
				<div role="textbox" contenteditable="true" aria-label="Create a public post..."></div>
				<div role="button" id="submit" aria-label="Post">Post</div>
			</div>
			<script>
				document.getElementById("submit").addEventListener("click", () => {
					document.getElementById("composer-dialog").remove();
					const status = document.createElement("div");
					status.setAttribute("role", "status");
					status.textContent = "Your post is pending approval by an admin.";
					document.body.appendChild(status);
				});
			</script>
		`);

    const service = new ShareService(page, "TEST");
    const composer = page.locator('div[role="dialog"]').filter({ hasText: "Create post" }).first();
    const result = await service._submitGroupPost(composer);

    expect(result).toBe("submitted");
    await page.close();
  });

  test("_fillCaption fails closed when pasted caption does not land in composer", async () => {
    if (!browser) return;
    const page = await newPage(
      `<div role="dialog"><div role="textbox" contenteditable="true" aria-label="Create a public post..."></div></div>`,
    );
    const service = new ShareService(page, "TEST");
    expect(await service._fillCaption(page.locator('[role="dialog"]'), "Harus masuk")).toBe(false);
    await page.close();
  });

  test("_submitGroupPost returns unverified instead of submitted when composer stays visible", async () => {
    if (!browser) return;
    const page = await newPage(`
      <div role="dialog" id="composer"><div role="button" aria-label="Post">Post</div></div>
      <script>window.clicks = 0; document.querySelector('[aria-label="Post"]').addEventListener('click', () => { window.clicks++; });</script>
    `);
    const service = new ShareService(page, "TEST");
    const composer = page.locator("#composer");
    const origWaitFor = composer.waitFor.bind(composer);
    composer.waitFor = jest.fn(async (opts) => {
      if (opts?.state === "hidden") throw new Error("timeout");
      return origWaitFor(opts);
    });
    const result = await service._submitGroupPost(composer);
    expect(result).toBe("unverified");
    expect(await page.evaluate(() => window.clicks)).toBe(1);
    await page.close();
  });
});

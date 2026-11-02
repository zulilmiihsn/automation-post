/**
 * Regression test untuk dua bug viral share:
 * 1. Postingan baru sulit ditemukan setelah publish.
 * 2. Tombol Share dinyatakan tidak ada padahal masih loading.
 *
 * Test memakai browser Playwright asli + halaman fixture lokal, bukan Facebook.
 */
const { chromium } = require("playwright");
const PostUrlResolver = require("../src/services/postUrlResolver");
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

describe("PostUrlResolver (Playwright DOM)", () => {
	test("menemukan postingan baru lewat fingerprint walau muncul terlambat", async () => {
		if (!browser) return;
		const page = await newPage(`
			<div role="main">
				<div role="article">
					<a href="https://www.facebook.com/budi/posts/999?__tn__=old">Kemarin</a>
					<div>Postingan lama yang tidak boleh dipilih.</div>
				</div>
				<div id="feed"></div>
			</div>
			<script>
				setTimeout(() => {
					document.getElementById("feed").innerHTML = \`
						<div role="article">
							<a href="https://www.facebook.com/budi/posts/123456?__cft__[0]=tracking">Baru saja</a>
							<div>Dijual sepeda lipat kondisi mulus siap pakai.</div>
						</div>\`;
				}, 1500);
			</script>
		`);

		const resolver = new PostUrlResolver(page, "TEST");
		const url = await resolver.resolve({
			text: "Dijual sepeda lipat kondisi mulus siap pakai.",
			timeoutMs: 12000,
		});

		expect(url).toBe("https://www.facebook.com/budi/posts/123456");
		await page.close();
	});

	test("melewati postingan lama yang teksnya sama", async () => {
		if (!browser) return;
		const page = await newPage(`
			<div role="main">
				<div role="article">
					<a href="https://www.facebook.com/budi/posts/999">3 jam</a>
					<div>Dijual sepeda lipat kondisi mulus siap pakai.</div>
				</div>
				<div id="feed"></div>
			</div>
			<script>
				setTimeout(() => {
					document.getElementById("feed").innerHTML = \`
						<div role="article">
							<a href="https://www.facebook.com/budi/posts/123456">Baru saja</a>
							<div>Dijual sepeda lipat kondisi mulus siap pakai.</div>
						</div>\`;
				}, 1200);
			</script>
		`);

		const resolver = new PostUrlResolver(page, "TEST");
		const url = await resolver.resolve({
			text: "Dijual sepeda lipat kondisi mulus siap pakai.",
			beforeLinks: ["https://www.facebook.com/budi/posts/999"],
			timeoutMs: 12000,
		});

		expect(url).toBe("https://www.facebook.com/budi/posts/123456");
		await page.close();
	});

	test("postingan foto tanpa teks dikenali dari snapshot + penanda waktu", async () => {
		if (!browser) return;
		const page = await newPage(`
			<div role="main">
				<div role="article">
					<a href="https://www.facebook.com/budi/posts/111">3 jam</a>
					<div>Postingan lama.</div>
				</div>
				<div id="feed"></div>
			</div>
			<script>
				setTimeout(() => {
					document.getElementById("feed").innerHTML = \`
						<div role="article">
							<a href="https://www.facebook.com/photo/?fbid=777&set=a.1">Baru saja</a>
							<div><a href="https://www.facebook.com/photo/?fbid=777">foto</a></div>
						</div>\`;
				}, 1500);
			</script>
		`);

		const resolver = new PostUrlResolver(page, "TEST");
		const beforeLinks = await resolver.snapshotPostLinks();
		const url = await resolver.resolve({ text: "", beforeLinks, timeoutMs: 12000 });

		expect(url).toBe("https://www.facebook.com/photo/?fbid=777&set=a.1");
		await page.close();
	});
});

describe("ShareService (Playwright DOM)", () => {
	test("menunggu tombol Share yang baru muncul setelah 6 detik", async () => {
		if (!browser) return;
		const page = await newPage(`
			<div role="main">
				<div role="article">
					<div>Postingan viral.</div>
					<div id="actions"></div>
				</div>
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
					<div id="actions"></div>
				</div>
			</div>
			<div role="dialog" id="post-modal">
				<div>Krisna Mukti's post</div>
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
								Jual Beli Barang Bekas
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

		const results = await service.shareToGroups(null, "jual beli", 1, "caption test");

		expect(results).toContainEqual({
			group: "Jual Beli Barang Bekas",
			status: "shared",
		});
		await page.close();
	});

	test("submit grup mendeteksi postingan yang menunggu persetujuan admin", async () => {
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
		const composer = page
			.locator('div[role="dialog"]')
			.filter({ hasText: "Create post" })
			.first();
		const result = await service._submitGroupPost(composer);

		expect(result).toBe("pending");
		await page.close();
	});
});

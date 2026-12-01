process.env.NODE_ENV = "test";
jest.setTimeout(90000);
jest.mock("../src/web/services/queueService", () => {
  const { EventEmitter } = require("node:events");
  const queues = Object.fromEntries(
    ["all", "threads", "agent", "chat"].map((mode) => {
      const queue = new EventEmitter();
      queue.queue = [];
      queue.isRunning = false;
      queue.getLogs = () => [];
      queue.getStatus = () => ({ isRunning: queue.isRunning, queueLength: 0 });
      queue.addLog = jest.fn();
      queue.startThreadsInteractionCheck = jest.fn();
      queue.startThreadsSearch = jest.fn();
      return [mode, queue];
    }),
  );
  return {
    getQueue: (mode) => queues[mode] || queues.all,
    getAllQueues: () => queues,
    getRunningModes: () => Object.keys(queues).filter((mode) => queues[mode].isRunning),
    isAnyRunning: () => Object.values(queues).some((queue) => queue.isRunning),
  };
});
const { chromium } = require("playwright");
const { execFileSync } = require("node:child_process");
const { once } = require("node:events");
const path = require("node:path");
const fs = require("node:fs");
const data = require("../src/web/services/dataService");
const { db } = require("../src/web/services/database");
const store = require("../src/web/services/threadsInteractionStore");
const queues = require("../src/web/services/queueService");
const { checkThreadsInteraction } = require("../src/services/threadsInteractionCheck");
const app = require("../src/web/app");
let server, browser, page, sitePage, account, activeId, inactiveId, base, checkPromise;
const evidence = path.resolve("scratch/threads-history-ui-evidence");
function fixture(active) {
  return `<nav role="navigation"><a href="/@operator" aria-label="Profile">Profile</a></nav><main role="region" aria-label="Column body"><article><a href="/@buyer">buyer</a><a href="/@buyer/post/${active ? "ACTIVE" : "INACTIVE"}"><time datetime="2026-11-16T00:00:00Z">today</time></a><span dir="auto">Hello</span><button aria-label="${active ? "Unlike 3" : "Like 3"}" onclick="window.mutations++">Like</button><button aria-label="Reply" onclick="window.mutations++">Reply</button><button aria-label="Repost" onclick="window.mutations++">Repost</button></article><div role="textbox" contenteditable="true"></div></main><script>window.mutations=0</script>`;
}
async function selectAgentAccount(agent) {
  const select = agent.getByRole("combobox", { name: "Akun Threads", exact: true });
  await select.locator(`option[value="${account.id}"]`).waitFor({ state: "attached" });
  if ((await select.inputValue()) !== account.id) await select.selectOption(account.id);
}
function interaction(code, verified = false) {
  const id = store.createInteraction({
    accountId: account.id,
    postUrl: `https://www.threads.com/@buyer/post/${code}`,
    action: "like",
    username: "operator",
  });
  store.claimInteraction(id);
  store.markInteractionSubmitted(id);
  if (verified) store.finishInteraction(id, "verified");
  return id;
}
beforeAll(async () => {
  const client = path.resolve(__dirname, "../src/web/client");
  execFileSync(process.execPath, [path.join(client, "node_modules/vite/bin/vite.js"), "build"], {
    cwd: client,
    env: { ...process.env, NODE_ENV: "production" },
    timeout: 60000,
    stdio: "pipe",
  });
  db.exec("SAVEPOINT history_ui");
  account = data.addThreadsAccount("Uji riwayat Threads");
  data.markThreadsAccountLogin(account.id, { username: "operator" });
  for (let index = 0; index < 20; index++) interaction(`OLD${index}`, true);
  activeId = interaction("ACTIVE");
  inactiveId = interaction("INACTIVE");
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  sitePage = await browser.newPage();
  await sitePage.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: fixture(new URL(route.request().url()).pathname.endsWith("/ACTIVE")),
    }),
  );
  const queue = queues.getQueue("threads");
  queue.startThreadsInteractionCheck.mockImplementation((id, attempt) => {
    queue.isRunning = true;
    checkPromise = new Promise((resolve) =>
      setImmediate(async () => {
        try {
          if (!store.claimInteractionCheck(id, attempt)) throw new Error("Cannot claim check");
          const result = await checkThreadsInteraction(sitePage, store.getInteraction(id));
          store.finishInteractionCheck(id, attempt, result);
        } catch (error) {
          store.failInteractionCheck(id, attempt, error.message);
        } finally {
          queue.isRunning = false;
          queue.emit("done");
          resolve();
        }
      }),
    );
    return true;
  });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = `http://127.0.0.1:${server.address().port}`;
  fs.mkdirSync(evidence, { recursive: true });
  fs.mkdirSync(path.resolve("scratch/threads-dashboard-ui-evidence"), { recursive: true });
});
afterAll(async () => {
  await checkPromise;
  await browser?.close();
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  for (const queue of Object.values(queues.getAllQueues())) queue.removeAllListeners();
  db.exec("ROLLBACK TO history_ui; RELEASE history_ui");
});
test("history UI filters, checks read-only, keeps inconclusive reservations, and paginates on mobile", async () => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page
    .getByRole("navigation", { name: "Menu utama" })
    .getByText("AI Agent", { exact: true })
    .click();
  await page.getByRole("button", { name: "Riwayat Threads", exact: true }).click();
  const panel = page.getByRole("region", { name: "Riwayat interaksi", exact: true });
  await panel.getByRole("combobox", { name: "Akun", exact: true }).selectOption(account.id);
  const active = panel
    .locator("article")
    .filter({ has: page.locator(`#threads-interaction-${activeId}`) });
  await active.getByRole("button", { name: "Periksa tanpa kirim ulang", exact: true }).waitFor();
  const count = db.prepare("SELECT count(*) AS total FROM threads_interactions").get().total;
  await active.getByRole("button", { name: "Periksa tanpa kirim ulang", exact: true }).click();
  await active.getByText("Terverifikasi", { exact: true }).waitFor({ timeout: 30000 });
  expect(store.getInteraction(activeId)).toMatchObject({
    status: "verified",
    check_status: "completed",
  });
  expect(await sitePage.evaluate(() => window.mutations)).toBe(0);
  expect(db.prepare("SELECT count(*) AS total FROM threads_interactions").get().total).toBe(count);
  const inactive = panel
    .locator("article")
    .filter({ has: page.locator(`#threads-interaction-${inactiveId}`) });
  await inactive.getByRole("button", { name: "Periksa tanpa kirim ulang", exact: true }).click();
  await inactive.getByText(/Pemeriksaan selesai/).waitFor({ timeout: 30000 });
  expect(store.getInteraction(inactiveId)).toMatchObject({
    status: "unverified",
    check_status: "completed",
  });
  expect(await sitePage.evaluate(() => window.mutations)).toBe(0);
  expect(
    store.createInteraction({
      accountId: account.id,
      postUrl: store.getInteraction(inactiveId).post_url,
      action: "like",
    }),
  ).toBeNull();
  expect(queues.getQueue("threads").startThreadsInteractionCheck).toHaveBeenCalledTimes(2);
  await panel.getByRole("combobox", { name: "Status", exact: true }).selectOption("unverified");
  await panel.getByRole("heading", { name: `Like #${inactiveId}`, exact: true }).waitFor();
  expect(await panel.locator("article").count()).toBe(1);
  await page.screenshot({ path: path.join(evidence, "filtered.png"), fullPage: true });
  await panel.getByRole("combobox", { name: "Status", exact: true }).selectOption("");
  await panel.getByRole("heading", { name: `Like #${activeId}`, exact: true }).waitFor();
  await panel.getByRole("button", { name: "Lebih lama", exact: true }).click();
  await panel.getByText("Halaman 2", { exact: true }).waitFor();
  await page.waitForFunction(
    () => document.querySelectorAll('[id^="threads-interaction-"]').length === 2,
  );
  await panel.getByRole("button", { name: "Lebih baru", exact: true }).click();
  await panel.getByRole("heading", { name: `Like #${activeId}`, exact: true }).waitFor();
  await page.screenshot({ path: path.join(evidence, "desktop.png"), fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  const dimensions = await panel.evaluate((element) => ({
    width: element.clientWidth,
    scroll: element.scrollWidth,
  }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.width + 1);
  const tabs = page.getByRole("group", { name: "Bagian agent" }).getByRole("button");
  for (const button of await tabs.all()) {
    const bounds = await button.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(391);
  }
  expect(
    await page
      .getByRole("button", { name: "Riwayat Threads", exact: true })
      .getAttribute("aria-pressed"),
  ).toBe("true");
  await page.screenshot({ path: path.join(evidence, "mobile.png"), fullPage: false });
  expect(errors).toEqual([]);
});
test("Threads workspace is spacious, preserves drafts, separates Facebook, and blocks unknown/busy queues", async () => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const requests = [];
  const listener = (request) => requests.push(new URL(request.url()).pathname);
  page.on("request", listener);
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page
    .getByRole("navigation", { name: "Menu utama" })
    .getByRole("button", { name: "AI Agent", exact: true })
    .click();
  const agent = page.getByRole("region", { name: "Agent Threads", exact: true });
  await selectAgentAccount(agent);
  const goal =
    "Baca percakapan tentang motor bekas di Berau. Rangkum konteks; jangan berinteraksi.";
  const textarea = agent.getByRole("textbox", { name: "Tujuan", exact: true });
  await textarea.fill(goal);
  await agent.getByRole("combobox", { name: "Mesin AI", exact: true }).selectOption("api");
  await agent.getByRole("checkbox", { name: /Saya setuju konteks/ }).check();
  await agent.getByRole("checkbox", { name: /Izinkan maksimal/ }).check();
  await page.getByText("Antrean tersedia", { exact: true }).waitFor();
  expect(requests.filter((value) => value === "/api/agent/stats")).toHaveLength(0);
  const checkbox = await agent.getByRole("checkbox", { name: /Saya setuju konteks/ }).boundingBox();
  expect(checkbox.width).toBeGreaterThanOrEqual(16);
  expect(checkbox.width).toBeLessThanOrEqual(24);
  const start = agent.getByRole("button", { name: "Mulai agent dengan interaksi", exact: true });
  await start.click({ trial: true });
  expect((await textarea.boundingBox()).width).toBeGreaterThanOrEqual(500);
  await page.getByRole("button", { name: "Riwayat Threads", exact: true }).click();
  await page.getByRole("button", { name: "Agent Threads", exact: true }).click();
  expect(await textarea.inputValue()).toBe(goal);
  const facebook = page
    .getByRole("group", { name: "Pilih platform" })
    .getByRole("button", { name: "Facebook", exact: true });
  await facebook.focus();
  const facebookResponse = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/agent/stats",
  );
  await page.keyboard.press("Enter");
  expect((await facebookResponse).ok()).toBe(true);
  await page.getByRole("heading", { name: "Agent Facebook", exact: true }).waitFor();
  await page.waitForFunction(() =>
    document.body.innerText.includes(
      "Ringkasan, interaksi, dan memori di bagian ini khusus Facebook.",
    ),
  );
  await page
    .getByRole("group", { name: "Pilih platform" })
    .getByRole("button", { name: "Threads", exact: true })
    .click();
  expect(await textarea.inputValue()).toBe(goal);
  expect(await agent.getByRole("checkbox", { name: /Izinkan maksimal/ }).isChecked()).toBe(true);
  queues.getQueue("chat").isRunning = true;
  await page.getByRole("button", { name: "Perbarui status antrean", exact: true }).click();
  await page.getByText("Antrean sedang dipakai", { exact: true }).waitFor();
  expect(await start.isDisabled()).toBe(true);
  queues.getQueue("chat").isRunning = false;
  await page.route("**/api/automation-status", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: '{"error":"Unavailable"}',
    }),
  );
  await page.getByRole("button", { name: "Perbarui status antrean", exact: true }).click();
  await page.getByText("Status antrean belum tersedia", { exact: true }).waitFor();
  expect(await start.isDisabled()).toBe(true);
  await page.unroute("**/api/automation-status");
  await page.route("**/api/automation-status", () => {});
  await page.getByRole("button", { name: "Perbarui status antrean", exact: true }).click();
  await page
    .getByText("Pemeriksaan status antrean melewati batas waktu.", { exact: true })
    .waitFor({ timeout: 15000 });
  expect(await start.isDisabled()).toBe(true);
  await page.unroute("**/api/automation-status");
  await page.getByRole("button", { name: "Perbarui status antrean", exact: true }).click();
  await page.getByText("Antrean tersedia", { exact: true }).waitFor();
  await start.click({ trial: true });
  for (const width of [1440, 1280, 1000, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await page.getByRole("main").evaluate((element) => {
      element.scrollTop = 0;
    });
    const size = await page
      .getByRole("main")
      .evaluate((element) => ({ width: element.clientWidth, scroll: element.scrollWidth }));
    expect(size.scroll).toBeLessThanOrEqual(size.width + 1);
    expect((await textarea.boundingBox()).width).toBeGreaterThanOrEqual(width === 390 ? 260 : 440);
    await page.screenshot({
      path: path.resolve(`scratch/threads-dashboard-ui-evidence/threads-${width}.png`),
      fullPage: false,
    });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "light";
    document.documentElement.style.colorScheme = "light";
  });
  await page.getByRole("main").evaluate((element) => {
    element.scrollTop = 0;
  });
  await page.waitForFunction(() => {
    const field = document.querySelector('[aria-label="Agent Threads"] textarea');
    const selected = document.querySelector('[aria-label="Pilih platform"] [aria-pressed="true"]');
    return (
      field &&
      selected &&
      getComputedStyle(field).color === "rgb(24, 24, 27)" &&
      getComputedStyle(selected).backgroundColor === "rgb(24, 24, 27)"
    );
  });
  await page.screenshot({
    path: path.resolve("scratch/threads-dashboard-ui-evidence/threads-light.png"),
    fullPage: false,
  });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
    document.documentElement.style.colorScheme = "dark";
  });
  await agent.getByRole("button", { name: "Gunakan contoh baca-saja", exact: true }).click();
  expect(await agent.getByRole("checkbox", { name: /Saya setuju konteks/ }).isChecked()).toBe(
    false,
  );
  expect(await agent.getByRole("checkbox", { name: /Izinkan maksimal/ }).isChecked()).toBe(false);
  expect(queues.getQueue("threads").startThreadsSearch).not.toHaveBeenCalled();
  page.removeListener("request", listener);
});
test("a restored run shows identity and a safe stop control without launching a second worker", async () => {
  const queue = queues.getQueue("threads");
  const id = data.createThreadsSearch(
    account.id,
    "",
    "agent",
    "goal",
    "Baca konteks yang sudah diizinkan.",
    "api",
    true,
  );
  data.claimThreadsSearch(id);
  data.bindThreadsAgentIdentity(id, "operator");
  data.startThreadsAgentStep(
    id,
    1,
    "conversation",
    "https://www.threads.com/@buyer/post/ROOT",
    "Baca dulu",
  );
  queue.isRunning = true;
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page
    .getByRole("navigation", { name: "Menu utama" })
    .getByRole("button", { name: "AI Agent", exact: true })
    .click();
  const agent = page.getByRole("region", { name: "Agent Threads", exact: true });
  await selectAgentAccount(agent);
  const stop = agent.getByRole("button", { name: "Hentikan setelah langkah ini", exact: true });
  await stop.waitFor();
  expect(await agent.getByRole("textbox", { name: "Tujuan", exact: true }).isDisabled()).toBe(true);
  expect(await agent.getByRole("checkbox", { name: /Saya setuju konteks/ }).isChecked()).toBe(true);
  expect(await agent.getByRole("checkbox", { name: /Izinkan maksimal/ }).isChecked()).toBe(true);
  await stop.click();
  expect(data.getThreadsSearch(id).stop_requested).toBe(1);
  await agent.getByRole("button", { name: "Berhenti setelah langkah ini…", exact: true }).waitFor();
  data.finishThreadsAgentStep(id, 1, [], "Pembacaan fixture selesai.", null);
  data.completeThreadsAgent(id, "Dihentikan pengguna setelah langkah saat ini.");
  queue.isRunning = false;
  queue.emit("done");
  await agent.getByText("Dihentikan pengguna", { exact: true }).waitFor({ timeout: 15000 });
  expect(await agent.getByRole("checkbox", { name: /Saya setuju konteks/ }).isChecked()).toBe(
    false,
  );
  expect(await agent.getByRole("checkbox", { name: /Izinkan maksimal/ }).isChecked()).toBe(false);
  expect(queues.getQueue("threads").startThreadsSearch).not.toHaveBeenCalled();
  await page.screenshot({
    path: path.resolve("scratch/threads-dashboard-ui-evidence/stopped-run.png"),
    fullPage: false,
  });
});
test("Threads remains usable when the Facebook bootstrap API is unavailable", async () => {
  await page.route("**/api/accounts", (route) =>
    route.fulfill({
      status: 503,
      contentType: "application/json",
      body: '{"error":"Facebook unavailable"}',
    }),
  );
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page
    .getByRole("navigation", { name: "Menu utama" })
    .getByRole("button", { name: "AI Agent", exact: true })
    .click();
  const agent = page.getByRole("region", { name: "Agent Threads", exact: true });
  await selectAgentAccount(agent);
  await agent
    .getByRole("textbox", { name: "Tujuan", exact: true })
    .fill("Rangkum saja, tanpa interaksi.");
  expect(await agent.isVisible()).toBe(true);
  expect(
    await page
      .getByText("Gagal memuat data. Periksa server backend lalu coba lagi.", { exact: true })
      .count(),
  ).toBe(0);
  await page.unroute("**/api/accounts");
});
test("the inline form submits the unchanged consent-bound payload once and clears permissions after completion", async () => {
  const queue = queues.getQueue("threads");
  queue.startThreadsSearch.mockImplementation((id) => {
    data.claimThreadsSearch(id);
    data.bindThreadsAgentIdentity(id, "operator");
    queue.isRunning = true;
    return true;
  });
  const count = db.prepare("SELECT count(*) AS total FROM threads_interactions").get().total;
  await page.goto(base, { waitUntil: "domcontentloaded" });
  await page
    .getByRole("navigation", { name: "Menu utama" })
    .getByRole("button", { name: "AI Agent", exact: true })
    .click();
  const agent = page.getByRole("region", { name: "Agent Threads", exact: true });
  await selectAgentAccount(agent);
  const goal = "Baca dan rangkum percakapan yang relevan; jangan jalankan aksi lain.";
  await agent.getByRole("textbox", { name: "Tujuan", exact: true }).fill(goal);
  await agent.getByRole("combobox", { name: "Mesin AI", exact: true }).selectOption("api");
  await page.getByText("Antrean tersedia", { exact: true }).waitFor();
  expect(
    await agent.getByRole("button", { name: "Mulai riset baca-saja", exact: true }).isDisabled(),
  ).toBe(true);
  await agent.getByRole("checkbox", { name: /Saya setuju konteks/ }).check();
  await agent.getByRole("checkbox", { name: /Izinkan maksimal/ }).check();
  const responsePromise = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === "/api/threads/searches" &&
      response.request().method() === "POST",
  );
  await agent.getByRole("button", { name: "Mulai agent dengan interaksi", exact: true }).click();
  const response = await responsePromise;
  expect(response.status()).toBe(200);
  expect(JSON.parse(response.request().postData())).toEqual({
    accountId: account.id,
    source: "agent",
    targetType: "goal",
    target: goal,
    engine: "api",
    aiConsent: true,
    allowInteractions: true,
  });
  const { id } = await response.json();
  await agent.getByRole("button", { name: "Hentikan setelah langkah ini", exact: true }).waitFor();
  expect(queue.startThreadsSearch).toHaveBeenCalledTimes(1);
  data.completeThreadsAgent(id, "Fixture selesai; tidak ada aksi publik yang dijalankan.");
  queue.isRunning = false;
  queue.emit("done");
  await agent.getByText("Tugas selesai", { exact: true }).waitFor({ timeout: 15000 });
  expect(await agent.getByRole("checkbox", { name: /Saya setuju konteks/ }).isChecked()).toBe(
    false,
  );
  expect(await agent.getByRole("checkbox", { name: /Izinkan maksimal/ }).isChecked()).toBe(false);
  expect(db.prepare("SELECT count(*) AS total FROM threads_interactions").get().total).toBe(count);
});

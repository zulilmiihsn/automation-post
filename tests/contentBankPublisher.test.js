process.env.NODE_ENV = "test";

const fs = require("fs-extra");
const path = require("node:path");
const DataService = require("../src/web/services/dataService");
const QueueService = require("../src/web/services/queueService");
const { db } = require("../src/web/services/database");
const {
  publishContentBankTarget,
  validateTargetForChannel,
} = require("../src/services/contentBankPublisher");
const contentBankScheduler = require("../src/services/contentBankScheduler");
const ContentBankController = require("../src/web/controllers/ContentBankController");
const threadsBrowser = require("../src/services/threadsBrowser");
const threadsReplies = require("../src/services/threadsReplies");
const instagramBrowser = require("../src/services/instagramBrowser");
const xBrowser = require("../src/services/xBrowser");
const chatReplyService = require("../src/services/chatReplyService");

const ASSETS_TEST_DIR = path.resolve(__dirname, "../assets/__test_content_bank__");
const TEST_IMAGE_REL = "assets/__test_content_bank__/sample.png";
const TEST_IMAGE_ABS = path.resolve(__dirname, "..", TEST_IMAGE_REL);

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe("ContentBankPublisher, Scheduler & Controller", () => {
  beforeAll(async () => {
    await fs.ensureDir(ASSETS_TEST_DIR);
    await fs.writeFile(TEST_IMAGE_ABS, Buffer.from("89504e470d0a1a0a", "hex"));
  });

  afterAll(async () => {
    await fs.remove(ASSETS_TEST_DIR);
  });

  beforeEach(() => {
    jest.restoreAllMocks();
    QueueService.setExternalBusy(false);
    db.exec("DELETE FROM content_bank_targets");
    db.exec("DELETE FROM content_bank_items");
    db.exec("DELETE FROM affiliate_items");
    db.exec("DELETE FROM account_presets");
    db.exec("DELETE FROM x_accounts");
    db.exec("DELETE FROM threads_accounts");
    db.exec("DELETE FROM instagram_accounts");
  });

  afterEach(() => {
    QueueService.setExternalBusy(false);
  });

  function seedLinkedAccounts() {
    const xAcc = DataService.addXAccount("X Growth");
    DataService.markXAccountLogin(xAcc.id, { username: "xgrowth" });

    const thAcc = DataService.addThreadsAccount("Threads Growth");
    DataService.markThreadsAccountLogin(thAcc.id, { username: "threadsgrowth" });

    const igAcc = DataService.addInstagramAccount("IG Growth");
    DataService.markInstagramAccountLogin(igAcc.id, { username: "iggrowth" });

    return { xAcc, thAcc, igAcc };
  }

  describe("validateTargetForChannel fail-closed checks", () => {
    test("rejects X > 280 chars, Threads > 500 chars, IG missing photo, path traversal, and Facebook", () => {
      const longX = validateTargetForChannel({ channel: "x", text: "a".repeat(281) });
      expect(longX.ok).toBe(false);
      expect(longX.code).toBe("X_TEXT_TOO_LONG");

      const longThreads = validateTargetForChannel({ channel: "threads", text: "a".repeat(501) });
      expect(longThreads.ok).toBe(false);
      expect(longThreads.code).toBe("THREADS_TEXT_TOO_LONG");

      const igNoImg = validateTargetForChannel({
        channel: "instagram",
        text: "Caption valid",
        imagePath: null,
      });
      expect(igNoImg.ok).toBe(false);
      expect(igNoImg.code).toBe("INSTAGRAM_IMAGE_REQUIRED");

      const igTraversal = validateTargetForChannel({
        channel: "instagram",
        text: "Caption valid",
        imagePath: "../package.json",
      });
      expect(igTraversal.ok).toBe(false);
      expect(igTraversal.code).toBe("INSTAGRAM_IMAGE_INVALID");

      const fb = validateTargetForChannel({ channel: "facebook", text: "Halo FB" });
      expect(fb.ok).toBe(false);
      expect(fb.code).toBe("CHANNEL_UNSUPPORTED");

      const validIg = validateTargetForChannel({
        channel: "instagram",
        text: "Caption IG valid",
        imagePath: TEST_IMAGE_REL,
      });
      expect(validIg.ok).toBe(true);
      expect(validIg.resolvedImagePath).toBeTruthy();
    });
  });

  describe("publishContentBankTarget safety & mocked channel publishes", () => {
    test("fails closed on expected_hash mismatch without opening browser or claiming target", async () => {
      const { xAcc } = seedLinkedAccounts();
      const item = DataService.createContentBankItem({
        space: "growth",
        text: "Teks awal",
        targets: [{ channel: "x", accountId: xAcc.id }],
      });
      const targetId = item.targets[0].id;

      // Tamper with stored text directly in DB to simulate hash drift
      db.prepare("UPDATE content_bank_items SET text = ? WHERE id = ?").run(
        "Teks diubah tanpa recompute hash",
        item.id,
      );

      const openSpy = jest.spyOn(xBrowser, "openXSession");
      await expect(publishContentBankTarget(targetId)).rejects.toMatchObject({
        code: "CONTENT_BANK_HASH_MISMATCH",
      });
      expect(openSpy).not.toHaveBeenCalled();
      expect(DataService.getContentBankTarget(targetId).status).toBe("draft");
    });

    test("fails closed on IG missing photo and X > 280 chars without claiming target", async () => {
      const { xAcc, igAcc } = seedLinkedAccounts();
      const igItem = DataService.createContentBankItem({
        space: "growth",
        text: "Caption IG tanpa foto",
        targets: [{ channel: "instagram", accountId: igAcc.id }],
      });
      const xItem = DataService.createContentBankItem({
        space: "growth",
        text: "x".repeat(285),
        targets: [{ channel: "x", accountId: xAcc.id }],
      });

      const igOpenSpy = jest.spyOn(instagramBrowser, "openInstagramSession");
      const xOpenSpy = jest.spyOn(xBrowser, "openXSession");

      await expect(publishContentBankTarget(igItem.targets[0].id)).rejects.toMatchObject({
        code: "INSTAGRAM_IMAGE_REQUIRED",
      });
      await expect(publishContentBankTarget(xItem.targets[0].id)).rejects.toMatchObject({
        code: "X_TEXT_TOO_LONG",
      });

      expect(igOpenSpy).not.toHaveBeenCalled();
      expect(xOpenSpy).not.toHaveBeenCalled();
      expect(DataService.getContentBankTarget(igItem.targets[0].id).status).toBe("draft");
      expect(DataService.getContentBankTarget(xItem.targets[0].id).status).toBe("draft");
    });

    test("publishes X target, closes browser in finally, and blocks double-publish", async () => {
      const { xAcc } = seedLinkedAccounts();
      const item = DataService.createContentBankItem({
        space: "growth",
        text: "Checklist servis rutin mingguan.",
        targets: [{ channel: "x", accountId: xAcc.id }],
      });
      const targetId = item.targets[0].id;

      const close = jest.fn().mockResolvedValue(undefined);
      const mockPage = { id: "x-page" };
      jest
        .spyOn(xBrowser, "openXSession")
        .mockResolvedValue({ browser: { close }, page: mockPage });
      jest.spyOn(xBrowser, "getXUsername").mockResolvedValue("xgrowth");
      jest.spyOn(xBrowser, "publishXPost").mockResolvedValue({
        delivered: true,
        deliveryVerified: true,
        postUrl: "https://x.com/xgrowth/status/10001",
      });

      const result = await publishContentBankTarget(targetId);
      expect(result.ok).toBe(true);
      expect(result.status).toBe("published");
      expect(result.postUrl).toBe("https://x.com/xgrowth/status/10001");
      expect(close).toHaveBeenCalledTimes(1);

      const stored = DataService.getContentBankTarget(targetId);
      expect(stored.status).toBe("published");
      expect(stored.post_url).toBe("https://x.com/xgrowth/status/10001");

      // Double-publish must fail closed
      await expect(publishContentBankTarget(targetId)).rejects.toMatchObject({
        code: "CONTENT_BANK_TARGET_NOT_CLAIMABLE",
      });
    });

    test("records unverified on X_POST_SUBMIT_UNCERTAIN and closes browser without retry", async () => {
      const { xAcc } = seedLinkedAccounts();
      const item = DataService.createContentBankItem({
        space: "growth",
        text: "Post rawan timeout setelah klik submit.",
        targets: [{ channel: "x", accountId: xAcc.id }],
      });
      const targetId = item.targets[0].id;

      const close = jest.fn().mockResolvedValue(undefined);
      jest.spyOn(xBrowser, "openXSession").mockResolvedValue({ browser: { close }, page: {} });
      jest.spyOn(xBrowser, "getXUsername").mockResolvedValue("xgrowth");
      const uncertainError = /** @type {Error & { code?: string }} */ (
        new Error("Uncertain submit")
      );
      uncertainError.code = "X_POST_SUBMIT_UNCERTAIN";
      const pubSpy = jest.spyOn(xBrowser, "publishXPost").mockRejectedValue(uncertainError);

      const result = await publishContentBankTarget(targetId);
      expect(result.ok).toBe(false);
      expect(result.status).toBe("unverified");
      expect(pubSpy).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
      expect(DataService.getContentBankTarget(targetId).status).toBe("unverified");
    });

    test("classifies ANY throw after reservation (Threads/IG/X) as unverified instead of failed", async () => {
      const { thAcc } = seedLinkedAccounts();
      const item = DataService.createContentBankItem({
        space: "growth",
        text: "Post Threads error setelah reservasi.",
        targets: [{ channel: "threads", accountId: thAcc.id }],
      });
      const targetId = item.targets[0].id;

      const close = jest.fn().mockResolvedValue(undefined);
      jest
        .spyOn(threadsBrowser, "openThreadsSession")
        .mockResolvedValue({ browser: { close }, page: {} });
      jest
        .spyOn(threadsReplies, "getThreadsReplyAccountUsername")
        .mockResolvedValue("threadsgrowth");
      jest
        .spyOn(threadsBrowser, "publishThread")
        .mockRejectedValue(new Error("Network disconnect"));

      const result = await publishContentBankTarget(targetId);
      expect(result.ok).toBe(false);
      expect(result.status).toBe("unverified");
      expect(close).toHaveBeenCalledTimes(1);
      expect(DataService.getContentBankTarget(targetId).status).toBe("unverified");
    });

    test("publishes Threads target with mocked session and closes browser", async () => {
      const { thAcc } = seedLinkedAccounts();
      const item = DataService.createContentBankItem({
        space: "growth",
        text: "Thread harian untuk audiens motor.",
        targets: [{ channel: "threads", accountId: thAcc.id }],
      });
      const targetId = item.targets[0].id;

      const close = jest.fn().mockResolvedValue(undefined);
      jest
        .spyOn(threadsBrowser, "openThreadsSession")
        .mockResolvedValue({ browser: { close }, page: { id: "th-page" } });
      jest
        .spyOn(threadsReplies, "getThreadsReplyAccountUsername")
        .mockResolvedValue("threadsgrowth");
      jest.spyOn(threadsBrowser, "publishThread").mockResolvedValue({
        status: "published",
        postUrl: "https://www.threads.com/@threadsgrowth/post/ABC123",
        imageAttached: false,
      });

      const result = await publishContentBankTarget(targetId);
      expect(result.ok).toBe(true);
      expect(result.status).toBe("published");
      expect(result.postUrl).toBe("https://www.threads.com/@threadsgrowth/post/ABC123");
      expect(close).toHaveBeenCalledTimes(1);
      expect(DataService.getContentBankTarget(targetId).status).toBe("published");
    });

    test("publishes Instagram target with valid asset image and closes browser", async () => {
      const { igAcc } = seedLinkedAccounts();
      const item = DataService.createContentBankItem({
        space: "growth",
        text: "Foto harian motor terawat.",
        imagePath: TEST_IMAGE_REL,
        targets: [{ channel: "instagram", accountId: igAcc.id }],
      });
      const targetId = item.targets[0].id;

      const close = jest.fn().mockResolvedValue(undefined);
      jest
        .spyOn(instagramBrowser, "openInstagramSession")
        .mockResolvedValue({ browser: { close }, page: { id: "ig-page" } });
      jest.spyOn(instagramBrowser, "getInstagramUsername").mockResolvedValue("iggrowth");
      const pubSpy = jest.spyOn(instagramBrowser, "publishInstagramPost").mockResolvedValue({
        status: "published",
        postUrl: "https://www.instagram.com/iggrowth/p/XYZ789/",
      });

      const result = await publishContentBankTarget(targetId);
      expect(result.ok).toBe(true);
      expect(result.status).toBe("published");
      expect(result.postUrl).toBe("https://www.instagram.com/iggrowth/p/XYZ789/");
      expect(pubSpy).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          caption: "Foto harian motor terawat.",
          username: "iggrowth",
          imagePath: expect.stringContaining("sample.png"),
        }),
      );
      expect(close).toHaveBeenCalledTimes(1);
    });

    test("fails closed on live session username mismatch without claiming or publishing", async () => {
      const { xAcc } = seedLinkedAccounts();
      const item = DataService.createContentBankItem({
        space: "growth",
        text: "Harus ditolak saat akun browser beda.",
        targets: [{ channel: "x", accountId: xAcc.id }],
      });
      const targetId = item.targets[0].id;
      const close = jest.fn().mockResolvedValue(undefined);
      jest.spyOn(xBrowser, "openXSession").mockResolvedValue({ browser: { close }, page: {} });
      jest.spyOn(xBrowser, "getXUsername").mockResolvedValue("akun_orang_lain");
      const pubSpy = jest.spyOn(xBrowser, "publishXPost");

      await expect(publishContentBankTarget(targetId)).rejects.toMatchObject({
        code: "ACCOUNT_IDENTITY_MISMATCH",
      });
      expect(pubSpy).not.toHaveBeenCalled();
      expect(close).toHaveBeenCalledTimes(1);
      expect(DataService.getContentBankTarget(targetId).status).toBe("draft");
    });
  });

  describe("ContentBankController space enforcement, single-browser lock, and affiliate playbook", () => {
    test("listItems rejects space='all' or missing with 400 and enforces strict separation", async () => {
      DataService.createContentBankItem({ space: "growth", text: "Growth item" });
      DataService.createContentBankItem({ space: "affiliate", text: "Affiliate item" });

      const resAll = createMockRes();
      await ContentBankController.listItems({ query: { space: "all" } }, resAll);
      expect(resAll.statusCode).toBe(400);

      const resMissing = createMockRes();
      await ContentBankController.listItems({ query: {} }, resMissing);
      expect(resMissing.statusCode).toBe(400);

      const resGrowth = createMockRes();
      await ContentBankController.listItems({ query: { space: "growth" } }, resGrowth);
      expect(resGrowth.statusCode).toBe(200);
      expect(resGrowth.body).toHaveLength(1);
      expect(resGrowth.body[0].space).toBe("growth");
    });

    test("publishTarget enforces QueueService single-browser lock and always releases it", async () => {
      const { xAcc } = seedLinkedAccounts();
      const item = DataService.createContentBankItem({
        space: "growth",
        text: "Controller lock test",
        targets: [{ channel: "x", accountId: xAcc.id }],
      });
      const targetId = item.targets[0].id;

      // Busy lock -> 409
      QueueService.setExternalBusy(true);
      const resBusy = createMockRes();
      await ContentBankController.publishTarget(
        { params: { targetId: String(targetId) } },
        resBusy,
      );
      expect(resBusy.statusCode).toBe(409);

      // Free lock -> publishes and releases lock
      QueueService.setExternalBusy(false);
      const busyStates = [];
      const setBusySpy = jest.spyOn(QueueService, "setExternalBusy").mockImplementation((val) => {
        busyStates.push(val);
      });
      const close = jest.fn().mockResolvedValue(undefined);
      jest.spyOn(xBrowser, "openXSession").mockResolvedValue({ browser: { close }, page: {} });
      jest.spyOn(xBrowser, "getXUsername").mockResolvedValue("xgrowth");
      jest.spyOn(xBrowser, "publishXPost").mockResolvedValue({
        delivered: true,
        deliveryVerified: true,
        postUrl: "https://x.com/xgrowth/status/20002",
      });

      const resOk = createMockRes();
      await ContentBankController.publishTarget({ params: { targetId: String(targetId) } }, resOk);
      expect(resOk.statusCode).toBe(200);
      expect(resOk.body.status).toBe("published");
      expect(busyStates).toEqual([true, false]);
      setBusySpy.mockRestore();
      expect(QueueService.isAnyRunning()).toBe(false);
    });

    test("draftAffiliatePlaybook enforces disclosure and channel character limit", async () => {
      const aff = DataService.createAffiliateItem({
        name: "Sarung Tangan Touring",
        url: "https://shope.ee/sarungtangan",
        program: "shopee",
        talkingPoints: "Anti slip, breathable",
        disclosure: "#ad",
      });

      jest.spyOn(chatReplyService, "generateReply").mockResolvedValue({
        reply: "Nyaman buat perjalanan jauh, anti slip dan adem dipakai harian.",
        engine: "api",
      });

      const res = createMockRes();
      await ContentBankController.draftAffiliatePlaybook(
        {
          body: {
            affiliateItemId: aff.id,
            playbook: "post",
            channel: "x",
            contextText: "Musim hujan",
          },
        },
        res,
      );

      expect(res.statusCode).toBe(200);
      expect(res.body.draft).toContain("#ad");
      expect(res.body.draft.length).toBeLessThanOrEqual(280);
      expect(res.body.playbook).toBe("post");
      expect(res.body.channel).toBe("x");

      const badRes = createMockRes();
      await ContentBankController.draftAffiliatePlaybook(
        {
          body: {
            affiliateItemId: aff.id,
            playbook: "spam",
            channel: "x",
          },
        },
        badRes,
      );
      expect(badRes.statusCode).toBe(400);
    });
  });

  describe("ContentBankScheduler tick behavior", () => {
    test("acquires and releases external lock when publishing due targets", async () => {
      const { xAcc } = seedLinkedAccounts();
      const nowSqlite = new Date(Date.now() - 5000).toISOString().replace("T", " ").slice(0, 19);
      const item = DataService.createContentBankItem({
        space: "growth",
        text: "Scheduled due post",
        targets: [{ channel: "x", accountId: xAcc.id, scheduledAt: nowSqlite }],
      });
      const targetId = item.targets[0].id;

      const close = jest.fn().mockResolvedValue(undefined);
      jest.spyOn(xBrowser, "openXSession").mockResolvedValue({ browser: { close }, page: {} });
      jest.spyOn(xBrowser, "getXUsername").mockResolvedValue("xgrowth");
      jest.spyOn(xBrowser, "publishXPost").mockResolvedValue({
        delivered: true,
        deliveryVerified: true,
        postUrl: "https://x.com/xgrowth/status/30003",
      });

      await contentBankScheduler.tick();

      expect(DataService.getContentBankTarget(targetId).status).toBe("published");
      expect(QueueService.isAnyRunning()).toBe(false);
    });
  });
});

const { classifyError } = require("../src/core/orchestrator/errorClassifier");
const {
  selectLeastUsedPhotos,
  computeViralListingStatus,
  runViralMode,
  shareToGroups,
} = require("../src/core/orchestrator/viralRunner");
const {
  phase2Marketplace,
  resolveMarketplaceCreateUrl,
} = require("../src/core/orchestrator/listingRunner");
const { closePool, evictPooledBot, getPooledBot } = require("../src/core/orchestrator/botPool");
const FacebookBot = require("../src/core/bot");
const BotOrchestrator = require("../src/core/orchestrator");
const DataService = require("../src/web/services/dataService");
const RateLimiter = require("../src/services/rateLimiter");

describe("Orchestrator modular helpers", () => {
  test("classifyError separates FATAL, TRANSIENT, and PERMANENT errors", () => {
    expect(classifyError(new Error("ACCOUNT_LIMIT_REACHED"))).toBe("FATAL");
    expect(classifyError(new Error("Akun terbatas oleh Facebook"))).toBe("FATAL");
    expect(classifyError(new Error("Target page, context or browser has been closed"))).toBe(
      "TRANSIENT",
    );
    expect(classifyError(new Error("net::ERR_TIMED_OUT"))).toBe("TRANSIENT");
    expect(classifyError(new Error("Selector tidak ditemukan"))).toBe("PERMANENT");
  });

  test("selectLeastUsedPhotos picks photos with lowest usage without mutating input", () => {
    const photos = ["a.jpg", "b.jpg", "c.jpg", "d.jpg"];
    const usage = { "a.jpg": 5, "b.jpg": 1, "c.jpg": 0, "d.jpg": 3 };
    expect(selectLeastUsedPhotos(photos, usage, 2)).toEqual(["c.jpg", "b.jpg"]);
    expect(photos).toEqual(["a.jpg", "b.jpg", "c.jpg", "d.jpg"]);
    expect(selectLeastUsedPhotos([], usage, 2)).toEqual([]);
  });

  test("computeViralListingStatus aggregates attempt outcomes deterministically", () => {
    expect(computeViralListingStatus([{ status: "shared" }, { status: "unverified" }])).toBe(
      "unverified",
    );
    expect(
      computeViralListingStatus([{ status: "submitted" }, { status: "already_attempted" }]),
    ).toBe("skipped");
    expect(computeViralListingStatus([{ status: "shared" }, { status: "submitted" }])).toBe(
      "success",
    );
    expect(computeViralListingStatus([{ status: "submitted" }, { status: "pending" }])).toBe(
      "pending",
    );
    expect(computeViralListingStatus([])).toBe("failed");
    expect(computeViralListingStatus([{ status: "failed" }])).toBe("failed");
  });

  test("resolveMarketplaceCreateUrl maps vehicle, rental, and item listings", () => {
    expect(resolveMarketplaceCreateUrl({ id: 1, title: "X", category: "Kendaraan" })).toBe(
      "https://www.facebook.com/marketplace/create/vehicle",
    );
    expect(resolveMarketplaceCreateUrl({ id: 2, title: "Y", attributes: { Sewa: "Rumah" } })).toBe(
      "https://www.facebook.com/marketplace/create/rental",
    );
    expect(resolveMarketplaceCreateUrl({ id: 3, title: "Z", category: "Elektronik" })).toBe(
      "https://www.facebook.com/marketplace/create/item",
    );
  });

  test("closePool closes every bot, removes from activeBots, and clears map", async () => {
    const botA = { close: jest.fn().mockResolvedValue() };
    const botB = { close: jest.fn().mockRejectedValue(new Error("already closed")) };
    const ctx = { activeBots: new Set([botA, botB]) };
    const pool = new Map([
      ["a", botA],
      ["b", botB],
    ]);

    await closePool(/** @type {any} */ (ctx), pool);

    expect(botA.close).toHaveBeenCalledTimes(1);
    expect(botB.close).toHaveBeenCalledTimes(1);
    expect(ctx.activeBots.size).toBe(0);
    expect(pool.size).toBe(0);
  });

  test("getPooledBot enforces single-browser pool by closing previous account bot before launching next", async () => {
    const botA = {
      page: { isClosed: () => false },
      close: jest.fn().mockResolvedValue(),
    };
    const initSpy = jest.spyOn(FacebookBot.prototype, "init").mockResolvedValue();
    const closeSpy = jest.spyOn(FacebookBot.prototype, "close").mockResolvedValue();
    try {
      const ctx = { activeBots: new Set([botA]) };
      const pool = new Map([["accA", botA]]);
      const botB = await getPooledBot(/** @type {any} */ (ctx), pool, {
        id: "accB",
        name: "Account B",
        profile: "profiles/accB",
      });
      expect(botA.close).toHaveBeenCalledTimes(1);
      expect(pool.has("accA")).toBe(false);
      expect(pool.get("accB")).toBe(botB);
      expect(pool.size).toBe(1);
      expect(ctx.activeBots.has(botA)).toBe(false);
      expect(ctx.activeBots.has(botB)).toBe(true);
    } finally {
      initSpy.mockRestore();
      closeSpy.mockRestore();
    }
  });

  test("evictPooledBot closes bot before deleting from pool/activeBots, and getPooledBot closes on init error", async () => {
    const events = [];
    const bot = {
      close: jest.fn(async () => {
        events.push("close");
      }),
    };
    const ctx = { activeBots: new Set([bot]) };
    const pool = new Map([["acc1", bot]]);
    const origDelete = pool.delete.bind(pool);
    pool.delete = (k) => {
      events.push(`delete:${k}`);
      return origDelete(k);
    };

    await evictPooledBot(/** @type {any} */ (ctx), pool, "acc1");
    expect(bot.close).toHaveBeenCalledTimes(1);
    expect(pool.has("acc1")).toBe(false);
    expect(ctx.activeBots.has(bot)).toBe(false);
    expect(events).toEqual(["close", "delete:acc1"]);

    // Init failure closes leaked browser and leaves pool clean
    const initFail = jest
      .spyOn(FacebookBot.prototype, "init")
      .mockRejectedValue(new Error("init boom"));
    const closeSpy = jest.spyOn(FacebookBot.prototype, "close").mockResolvedValue();
    try {
      const failCtx = { activeBots: new Set() };
      const failPool = new Map();
      await expect(
        getPooledBot(/** @type {any} */ (failCtx), failPool, {
          id: "accFail",
          name: "Fail",
          profile: "profiles/fail",
        }),
      ).rejects.toThrow("init boom");
      expect(closeSpy).toHaveBeenCalledTimes(1);
      expect(failPool.size).toBe(0);
      expect(failCtx.activeBots.size).toBe(0);
    } finally {
      initFail.mockRestore();
      closeSpy.mockRestore();
    }
  });

  test("phase2Marketplace collects baselineUrls before navigation and passes them to postListing", async () => {
    const baseline = new Set(["https://www.facebook.com/marketplace/item/111/"]);
    const events = [];
    const bot = {
      page: {
        bringToFront: jest.fn(async () => events.push("front")),
        goto: jest.fn(async () => events.push("goto")),
      },
      marketplace: {
        collectSellingListingUrls: jest.fn(async () => {
          events.push("baseline");
          return baseline;
        }),
      },
      postListing: jest.fn(async (_listing, opts) => {
        events.push("post");
        expect(opts.baselineUrls).toBe(baseline);
        return { success: true, listingUrl: "https://www.facebook.com/marketplace/item/222/" };
      }),
    };
    const canActSpy = jest.spyOn(RateLimiter, "canAct").mockReturnValue(true);
    const recordSpy = jest.spyOn(DataService, "recordAutomationEvent").mockImplementation(() => {});
    try {
      const ctx = {
        runMode: "marketplace",
        runId: "run-1",
        logger: { info: jest.fn(), warn: jest.fn(), method: jest.fn(), success: jest.fn() },
      };
      const ok = await phase2Marketplace(
        /** @type {any} */ (ctx),
        bot,
        /** @type {any} */ ({ id: "acc1", name: "Acc 1" }),
        /** @type {any} */ ({ id: 5, title: "Motor", category: "Kendaraan" }),
      );
      expect(ok).toBe(true);
      expect(events).toEqual(["front", "baseline", "goto", "post"]);
    } finally {
      canActSpy.mockRestore();
      recordSpy.mockRestore();
    }
  });

  test("runViralMode enforces RateLimiter post budget on master post and shareMasterToGroups records submitted as submitted (not success)", async () => {
    const canActSpy = jest.spyOn(RateLimiter, "canAct");
    const getBudgetSpy = jest.spyOn(RateLimiter, "getBudget").mockReturnValue(5);
    const hasPendingSpy = jest.spyOn(DataService, "hasViralMasterPending").mockReturnValue(false);
    const updateStatusSpy = jest
      .spyOn(DataService, "updateListingStatus")
      .mockImplementation(() => {});
    const reserveMasterSpy = jest.spyOn(DataService, "reserveViralMaster").mockReturnValue(true);
    const recordEventSpy = jest
      .spyOn(DataService, "recordAutomationEvent")
      .mockImplementation(() => {});
    try {
      // 1. No master with remaining post budget -> skips publish, marks listing failed
      canActSpy.mockReturnValue(false);
      const ctxBlocked = {
        runMode: "viral",
        runId: "run-v1",
        stopped: false,
        activeBots: new Set(),
        logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), success: jest.fn() },
        _getPooledBot: jest.fn(),
        _postToFeed: jest.fn(),
        _closePool: jest.fn().mockResolvedValue(),
      };
      await runViralMode(
        /** @type {any} */ (ctxBlocked),
        /** @type {any} */ ([{ id: 10, title: "Motor A", existingPostUrl: "" }]),
        /** @type {any} */ ([{ id: "m1", name: "Master 1" }]),
      );
      expect(ctxBlocked._getPooledBot).not.toHaveBeenCalled();
      expect(ctxBlocked._postToFeed).not.toHaveBeenCalled();
      expect(updateStatusSpy).toHaveBeenCalledWith(10, "failed");

      // 2. Eligible master passes budget arg to DataService.reserveViralMaster
      canActSpy.mockReturnValue(true);
      const ctxAllowed = {
        runMode: "viral",
        runId: "run-v2",
        stopped: false,
        activeBots: new Set(),
        logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), success: jest.fn() },
        _getPooledBot: jest.fn().mockResolvedValue({ close: jest.fn().mockResolvedValue() }),
        _postToFeed: jest.fn(async (_bot, _acc, _listing, opts) => {
          expect(opts.beforePublish()).toBe(true);
          return { success: false, uncertain: true };
        }),
        _closePool: jest.fn().mockResolvedValue(),
      };
      await runViralMode(
        /** @type {any} */ (ctxAllowed),
        /** @type {any} */ ([{ id: 11, title: "Motor B", existingPostUrl: "" }]),
        /** @type {any} */ ([{ id: "m1", name: "Master 1" }]),
      );
      expect(reserveMasterSpy).toHaveBeenCalledWith(11, "m1", 5);

      // 3. shareToGroups records "submitted" result as "submitted" (never "success")
      recordEventSpy.mockClear();
      const shareCtx = {
        runMode: "viral",
        runId: "run-v3",
        logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), success: jest.fn() },
      };
      const shareBot = {
        page: { bringToFront: jest.fn().mockResolvedValue() },
        sharePostToGroups: jest
          .fn()
          .mockResolvedValue([{ group: "Grup Uji", groupId: "g1", status: "submitted" }]),
      };
      await shareToGroups(
        /** @type {any} */ (shareCtx),
        shareBot,
        /** @type {any} */ ({ id: "a1", name: "Acc 1" }),
        /** @type {any} */ ({ id: 12, title: "Motor C", targetGroup: "uji", maxGroups: 1 }),
        "https://www.facebook.com/a1/posts/123",
      );
      expect(recordEventSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          actionType: "group_share",
          result: "submitted",
        }),
      );
    } finally {
      canActSpy.mockRestore();
      getBudgetSpy.mockRestore();
      hasPendingSpy.mockRestore();
      updateStatusSpy.mockRestore();
      reserveMasterSpy.mockRestore();
      recordEventSpy.mockRestore();
    }
  });

  test("BotOrchestrator.run finishes automation run as 'stopped' when ctx.stopped is set in viral/comment modes", async () => {
    const startRunSpy = jest.spyOn(DataService, "startAutomationRun").mockReturnValue("run-stop-1");
    const finishRunSpy = jest
      .spyOn(DataService, "finishAutomationRun")
      .mockImplementation(() => {});
    const listingsSpy = jest
      .spyOn(DataService, "getListings")
      .mockResolvedValue([{ id: 1, title: "Motor", isActive: true, autoFeed: true }]);
    const accountsSpy = jest
      .spyOn(DataService, "getAccounts")
      .mockResolvedValue([
        { id: "a1", name: "Acc 1", linked: true, isActive: true, profile: "p1" },
      ]);
    const resetSpy = jest.spyOn(DataService, "resetHangingListings").mockResolvedValue();
    try {
      const orch = new BotOrchestrator("viral");
      orch.logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), success: jest.fn() };
      jest.spyOn(orch, "_runViralMode").mockImplementation(async () => {
        orch.stopped = true;
      });
      await orch.run();
      expect(finishRunSpy).toHaveBeenCalledWith(
        expect.objectContaining({ runId: orch.runId, status: "stopped" }),
      );
    } finally {
      startRunSpy.mockRestore();
      finishRunSpy.mockRestore();
      listingsSpy.mockRestore();
      accountsSpy.mockRestore();
      resetSpy.mockRestore();
    }
  });
});

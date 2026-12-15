const { classifyError } = require("../src/core/orchestrator/errorClassifier");
const {
  selectLeastUsedPhotos,
  computeViralListingStatus,
} = require("../src/core/orchestrator/viralRunner");
const { resolveMarketplaceCreateUrl } = require("../src/core/orchestrator/listingRunner");
const { closePool, getPooledBot } = require("../src/core/orchestrator/botPool");
const FacebookBot = require("../src/core/bot");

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
});

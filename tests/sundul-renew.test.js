process.env.NODE_ENV = "test";

jest.setTimeout(10000);

jest.mock("../src/utils/logger", () =>
  jest.fn().mockImplementation(() => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    success: jest.fn(),
  })),
);

jest.mock("../src/web/services/dataService", () => ({
  getAccounts: jest.fn(async () => []),
  getRecentMarketplaceRenewals: jest.fn(() => []),
  getListings: jest.fn(async () => []),
  getPendingMarketplaceRenewals: jest.fn(() => []),
  startMarketplaceRenewal: jest.fn(),
  completeMarketplaceRenewal: jest.fn(),
}));

jest.mock("../src/core/browserManager", () => jest.fn());

const DataService = require("../src/web/services/dataService");
const BrowserManager = require("../src/core/browserManager");
const {
  discoverListings,
  processSundul,
  renewListing,
  selectTargets,
  summarizeSundul,
} = require("../scripts/sundul");

function createMenuElement(enabled) {
  return {
    isVisible: jest.fn(async () => true),
    innerText: jest.fn(async () => (enabled ? "Perbarui" : "Perbarui (7 hari)")),
    getAttribute: jest.fn(async (name) => {
      if (!enabled && name === "aria-disabled") return "true";
      if (!enabled && name === "disabled") return "";
      return null;
    }),
    click: jest.fn(async () => {}),
  };
}

function createMenuPage({
  successSignal,
  renewEnabled = true,
  postReloadRenewEnabled = true,
  confirmation = false,
  networkSignal = false,
} = {}) {
  const menus = [createMenuElement(renewEnabled), createMenuElement(postReloadRenewEnabled)];
  let menuIndex = 0;
  let responseWaits = 0;
  let responseListener;
  if (networkSignal) {
    menus[0].click.mockImplementation(async () => {
      responseListener({
        url: () => "https://www.facebook.com/api/graphql/",
        request: () => ({
          method: () => "POST",
          postData: () => "fb_api_req_friendly_name=useCometMarketplaceBumpItemMutation",
        }),
      });
    });
  }
  const confirmButton = createMenuElement(true);
  confirmButton.innerText = jest.fn(async () => "Konfirmasi");
  const dialog = { isVisible: jest.fn(async () => true), $$: jest.fn(async () => [confirmButton]) };

  const optionElement = {
    scrollIntoViewIfNeeded: jest.fn(async () => {}),
    click: jest.fn(async () => {}),
  };

  const page = {
    url: jest.fn(() => "https://www.facebook.com/marketplace/you/selling"),
    goto: jest.fn(async () => {}),
    evaluate: jest.fn(async () => true),
    $$: jest.fn(async (selector) => {
      if (selector === '[role="dialog"]') return confirmation ? [dialog] : [];
      if (selector.includes('[role="menuitem"]')) {
        const menu = menus[Math.min(menuIndex, menus.length - 1)];
        menuIndex += 1;
        return [menu];
      }
      return [];
    }),
    evaluateHandle: jest.fn(async () => ({ asElement: () => optionElement })),
    waitForFunction: jest.fn(async (fn, arg) => {
      if (Array.isArray(arg)) {
        if (networkSignal) return new Promise(() => {});
        responseWaits += 1;
        if (confirmation && responseWaits === 1) {
          return { jsonValue: async () => "confirmation", dispose: async () => {} };
        }
        if (successSignal) return { jsonValue: async () => "success", dispose: async () => {} };
        throw new Error("success signal timeout");
      }
      return { dispose: async () => {} };
    }),
    keyboard: { press: jest.fn(async () => {}) },
    on: jest.fn((_event, listener) => {
      responseListener = listener;
    }),
    off: jest.fn(),
  };

  return { page, menus, menuElement: menus[0], optionElement, confirmButton };
}

describe("renewListing verification", () => {
  test("does not claim success when Facebook shows no success signal", async () => {
    const { page } = createMenuPage({ successSignal: false });

    const result = await renewListing(page, { title: "Honda Beat 2024" });

    expect(result).toEqual({ success: false, reason: "unverified" });
  });

  test("requires post-reload cooldown even when Facebook shows a success signal", async () => {
    const { page } = createMenuPage({ successSignal: true, postReloadRenewEnabled: false });
    const result = await renewListing(page, { title: "Honda Beat 2024" });
    expect(result).toEqual({ success: true, reason: "post-reload-cooldown" });
  });

  test("uses the bump response to begin cooldown verification without requiring a toast", async () => {
    const { page } = createMenuPage({ networkSignal: true, postReloadRenewEnabled: false });
    expect(await renewListing(page, { title: "Honda Beat 2024" })).toEqual({
      success: true,
      reason: "post-reload-cooldown",
    });
    expect(page.off).toHaveBeenCalledWith("response", expect.any(Function));
  });

  test("does not treat the bump response as success without cooldown", async () => {
    const { page } = createMenuPage({ networkSignal: true, postReloadRenewEnabled: true });
    expect(await renewListing(page, { title: "Honda Beat 2024" })).toEqual({
      success: false,
      reason: "unverified",
    });
  });

  test("does not claim success from a toast when cooldown is absent", async () => {
    const { page } = createMenuPage({ successSignal: true, postReloadRenewEnabled: true });
    const result = await renewListing(page, { title: "Honda Beat 2024" });
    expect(result).toEqual({ success: false, reason: "unverified" });
  });

  test("confirms a visible dialog and waits for Facebook success", async () => {
    const { page, confirmButton } = createMenuPage({
      confirmation: true,
      successSignal: true,
      postReloadRenewEnabled: false,
    });
    const result = await renewListing(page, { title: "Honda Beat 2024" });
    expect(confirmButton.click).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ success: true, reason: "post-reload-cooldown" });
  });

  test("verifies success via post-reload cooldown when no toast appears", async () => {
    const { page, menus } = createMenuPage({ successSignal: false, postReloadRenewEnabled: false });

    const result = await renewListing(page, { title: "Honda Beat 2024" });

    expect(result).toEqual({ success: true, reason: "post-reload-cooldown" });
    expect(menus[0].click).toHaveBeenCalled();
  });

  test("accepts English cooldown text", async () => {
    const { page, menus } = createMenuPage({ successSignal: true, postReloadRenewEnabled: false });
    menus[1].innerText.mockResolvedValue("Renew (7 days)");
    expect(await renewListing(page, { title: "Honda Beat 2024" })).toEqual({
      success: true,
      reason: "post-reload-cooldown",
    });
  });

  test("does not treat an unspecified disabled action as cooldown", async () => {
    const { page, menus } = createMenuPage({ successSignal: true, postReloadRenewEnabled: false });
    menus[1].innerText.mockResolvedValue("Perbarui");
    const result = await renewListing(page, { title: "Honda Beat 2024" });
    expect(result).toEqual({ success: false, reason: "unverified" });
  });

  test("records pending before the click and retains it if click throws", async () => {
    const { page, menuElement } = createMenuPage();
    const beforeClick = jest.fn();
    menuElement.click.mockRejectedValue(new Error("connection lost"));
    await expect(renewListing(page, { title: "Honda Beat 2024" }, { beforeClick })).rejects.toThrow(
      "connection lost",
    );
    expect(beforeClick).toHaveBeenCalledTimes(1);
    expect(beforeClick.mock.invocationCallOrder[0]).toBeLessThan(
      menuElement.click.mock.invocationCallOrder[0],
    );
  });

  test("stays unverified when post-reload renew action is still enabled", async () => {
    const { page } = createMenuPage({ successSignal: false, postReloadRenewEnabled: true });

    const result = await renewListing(page, { title: "Honda Beat 2024" });

    expect(result).toEqual({ success: false, reason: "unverified" });
  });

  test("does not click renew while the menu action is in cooldown", async () => {
    const { page, menuElement } = createMenuPage({ successSignal: true, renewEnabled: false });

    const result = await renewListing(page, { title: "Honda Beat 2024" });

    expect(result).toEqual({ success: false, reason: "cooldown-active" });
    expect(menuElement.click).not.toHaveBeenCalled();
  });
});

describe("summarizeSundul", () => {
  const base = {
    successCount: 0,
    attemptedCount: 0,
    failedCount: 0,
    unverifiedCount: 0,
    skippedCount: 0,
    failedAccounts: 0,
    restrictedAccounts: 0,
    dryRun: false,
  };
  test.each([
    [{ successCount: 1, attemptedCount: 1 }, "success", true],
    [{ attemptedCount: 1, failedCount: 1 }, "failed", false],
    [{ attemptedCount: 1, unverifiedCount: 1 }, "unverified", false],
    [{ successCount: 1, attemptedCount: 2, failedCount: 1 }, "partial", false],
    [{ successCount: 1, attemptedCount: 2, skippedCount: 1 }, "partial", false],
    [{ attemptedCount: 1, skippedCount: 1 }, "skipped", true],
    [{}, "no_targets", true],
    [{ unverifiedCount: 1 }, "unverified", false],
    [{ restrictedAccounts: 1 }, "failed", false],
    [{ dryRun: true, unverifiedCount: 1 }, "dry_run", true],
  ])("reports %s as %s", (counts, status, success) => {
    expect(summarizeSundul({ ...base, ...counts })).toMatchObject({ status, success });
  });
});

describe("discoverListings", () => {
  test("reads a visible listing through its options button and promotion target_id", async () => {
    const previousDocument = global.document;
    const previousWindow = global.window;
    const card = {
      innerText:
        "2024 Honda Beat Street\nRp18.800.000\nAktif\nDitawarkan pada 2/11\nTandai sebagai terjual",
      querySelector: jest.fn((selector) =>
        selector === 'a[href*="target_id="]' ? { getAttribute: () => "/ad?target_id=123" } : null,
      ),
    };
    const button = {
      innerText: "",
      parentElement: card,
      getBoundingClientRect: () => ({ width: 40, height: 30, top: 100, bottom: 130 }),
    };
    const querySelectorAll = jest.fn(() => [button]);
    global.document = { querySelectorAll };
    global.window = { innerHeight: 800, scrollTo: jest.fn() };
    const page = { evaluate: async (fn, arg) => fn(arg) };
    try {
      const listings = await discoverListings(page, 1);
      expect(listings).toMatchObject([
        {
          title: "2024 Honda Beat Street",
          listingId: "123",
          priceText: "Rp18.800.000",
          active: true,
        },
      ]);
      expect(querySelectorAll).toHaveBeenCalledTimes(1);
      expect(querySelectorAll.mock.calls[0][0]).toContain('aria-label^="Opsi lainnya untuk"');
      expect(querySelectorAll.mock.calls[0][0]).toContain('aria-label^="More options for"');
      expect(card.querySelector).toHaveBeenCalledTimes(1);
    } finally {
      global.document = previousDocument;
      global.window = previousWindow;
    }
  });

  test("stops scanning as soon as the required valid targets are found", async () => {
    const card = { listingId: "123", title: "Honda Beat 2024" };
    const page = {
      evaluate: jest.fn(async (_fn, arg) => (typeof arg === "string" ? [card] : undefined)),
    };
    const isComplete = jest.fn((listings) => listings.length >= 1);
    expect(await discoverListings(page, 250, { isComplete })).toEqual([card]);
    expect(isComplete).toHaveBeenCalledWith([card]);
    expect(page.evaluate).toHaveBeenCalledTimes(2);
  });
});

describe("selectTargets dedupe", () => {
  const listing = {
    title: "Honda Beat 2024",
    listingId: "123",
    priceText: "Rp18.500.000",
    active: true,
    warning: null,
    ageText: "Ditawarkan 10 hari lalu",
  };

  test("selects the same Facebook listing only once for duplicate requested titles", () => {
    const result = selectTargets({
      autoMode: false,
      titles: ["Honda Beat 2024", "Honda Beat 2024"],
      listings: [listing],
      recentKeys: new Set(),
      localListings: [{ title: "Honda Beat 2024", price: "18500000" }],
    });

    expect(result).toHaveLength(1);
  });

  test("dedupes duplicate Facebook cards by listing key in auto mode", () => {
    const result = selectTargets({
      autoMode: true,
      titles: [],
      listings: [listing, { ...listing }],
      recentKeys: new Set(),
      localListings: [{ title: "Honda Beat 2024", price: "18500000" }],
    });

    expect(result).toHaveLength(1);
  });

  test("keeps duplicate titles separate when Facebook listing ids differ", () => {
    const result = selectTargets({
      autoMode: true,
      titles: [],
      listings: [
        { ...listing, listingId: "111" },
        { ...listing, listingId: "222" },
      ],
      recentKeys: new Set(),
      localListings: [{ title: "Honda Beat 2024", price: "18500000" }],
    });

    expect(result).toHaveLength(2);
    expect(result.map((entry) => entry.eligibility.key)).toEqual(["111", "222"]);
  });

  test.each([true, false])(
    "requires catalog title and matching price in autoMode=%s",
    (autoMode) => {
      const select = (card, catalog) =>
        selectTargets({
          autoMode,
          titles: ["Honda Beat 2024"],
          listings: [card],
          recentKeys: new Set(),
          localListings: catalog,
        });
      const catalog = [{ title: "Honda Beat 2024", price: "18500000" }];
      expect(select({ ...listing, priceText: "IDR18,500,000" }, catalog)).toHaveLength(1);
      expect(select({ ...listing, priceText: "Rp19.500.000" }, catalog)).toHaveLength(0);
      expect(select({ ...listing, priceText: "" }, catalog)).toHaveLength(0);
      expect(select({ ...listing, listingId: "" }, catalog)).toHaveLength(0);
      expect(select(listing, [{ ...catalog[0], price: "" }])).toHaveLength(0);
      expect(select(listing, [])).toHaveLength(0);
      expect(select(listing, [{ title: "Yamaha Nmax 2024", price: "18500000" }])).toHaveLength(0);
    },
  );
});

describe("processSundul batch halt on unverified pending attempt", () => {
  test("halts remaining targets and remaining accounts when a clicked renewal remains unverified", async () => {
    jest.clearAllMocks();
    DataService.getAccounts.mockResolvedValue([
      { id: "acc_1", name: "Acc 1", linked: true, isActive: true, profile: "profiles/acc_1" },
      { id: "acc_2", name: "Acc 2", linked: true, isActive: true, profile: "profiles/acc_2" },
    ]);
    DataService.getListings.mockResolvedValue([
      { id: 1, title: "Honda Beat 2024", price: "18500000", isActive: true, postMarketplace: true },
      {
        id: 2,
        title: "Yamaha Nmax 2024",
        price: "28000000",
        isActive: true,
        postMarketplace: true,
      },
    ]);
    DataService.getRecentMarketplaceRenewals.mockReturnValue([]);
    DataService.getPendingMarketplaceRenewals.mockReturnValue([]);

    const discoveredCards = [
      {
        title: "Honda Beat 2024",
        listingId: "111",
        priceText: "Rp18.500.000",
        active: true,
        warning: null,
        ageText: "Ditawarkan 10 hari lalu",
      },
      {
        title: "Yamaha Nmax 2024",
        listingId: "222",
        priceText: "Rp28.000.000",
        active: true,
        warning: null,
        ageText: "Ditawarkan 10 hari lalu",
      },
    ];
    const { page } = createMenuPage({ successSignal: false, postReloadRenewEnabled: true });
    const origWaitForFunction = page.waitForFunction;
    let firstReadyWait = true;
    page.waitForFunction = jest.fn(async (fn, arg, opts) => {
      if (firstReadyWait && Array.isArray(arg)) {
        firstReadyWait = false;
        return { dispose: async () => {} };
      }
      return origWaitForFunction(fn, arg, opts);
    });
    page.evaluate.mockImplementation(async (_fn, arg) => {
      if (Array.isArray(arg)) return null; // detectRestriction
      if (typeof arg === "string") return discoveredCards; // discoverListings
      return true;
    });
    const close = jest.fn(async () => {});
    BrowserManager.mockImplementation(() => ({
      init: jest.fn(async () => page),
      close,
    }));

    const result = await processSundul(["--auto", "--max=5"]);

    expect(result).toMatchObject({
      status: "unverified",
      success: false,
      attemptedCount: 1,
      unverifiedCount: 1,
      successCount: 0,
    });
    expect(DataService.startMarketplaceRenewal).toHaveBeenCalledTimes(1);
    expect(DataService.completeMarketplaceRenewal).not.toHaveBeenCalled();
    expect(BrowserManager).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });
});

const MarketplaceService = require("../src/services/marketplace");

function setup({ groupVisible = true } = {}) {
  const next = { click: jest.fn().mockResolvedValue() };
  const publish = {
    waitFor: jest.fn().mockResolvedValue(),
    isDisabled: jest.fn().mockResolvedValue(false),
    click: jest.fn().mockResolvedValue(),
  };
  const checkbox = { waitFor: jest.fn() };
  if (groupVisible) checkbox.waitFor.mockResolvedValue();
  else checkbox.waitFor.mockRejectedValue(new Error("timeout"));
  const page = {
    url: jest.fn().mockReturnValue("https://www.facebook.com/marketplace/create/item"),
    goto: jest.fn().mockResolvedValue(),
    evaluate: jest.fn().mockResolvedValue([]),
    waitForFunction: jest.fn().mockResolvedValue({ jsonValue: async () => "url" }),
    locator: jest.fn((selector) =>
      selector.includes("checkbox")
        ? { first: () => checkbox }
        : { filter: ({ hasText }) => ({ first: () => (hasText.test("Next") ? next : publish) }) },
    ),
  };
  const service = new MarketplaceService(page);
  service.logger = { info: jest.fn(), warn: jest.fn(), method: jest.fn() };
  service.checkLimit = jest.fn().mockResolvedValue();
  service.engine.delay = jest.fn().mockResolvedValue();
  service.selectGroups = jest.fn().mockRejectedValue(new Error("STOP_BEFORE_PUBLISH"));
  return { service, page, next, publish, checkbox };
}

test("waits for publish and group controls before selecting groups", async () => {
  const { service, next, publish, checkbox } = setup();
  await expect(service.finalize("berau", 20)).rejects.toThrow("STOP_BEFORE_PUBLISH");
  expect(next.click).toHaveBeenCalledWith({ timeout: 5000 });
  expect(publish.waitFor).toHaveBeenCalledWith({ state: "visible", timeout: 10000 });
  expect(checkbox.waitFor).toHaveBeenCalledWith({ state: "visible", timeout: 5000 });
  expect(checkbox.waitFor.mock.invocationCallOrder[0]).toBeLessThan(
    service.selectGroups.mock.invocationCallOrder[0],
  );
});

test("stops before publishing when group controls do not appear", async () => {
  const { service, publish } = setup({ groupVisible: false });
  await expect(service.finalize("berau", 20)).rejects.toThrow("timeout");
  expect(service.selectGroups).not.toHaveBeenCalled();
  expect(publish.click).not.toHaveBeenCalled();
});

test("stops before publishing if configured groups did not match", async () => {
  const { service, publish } = setup();
  service.selectGroups.mockResolvedValue({ selected: 0, total: 0 });
  await expect(service.finalize("Berau")).rejects.toThrow("Tidak ada grup tujuan yang terpilih");
  expect(publish.click).not.toHaveBeenCalled();
});

test.each([
  ["item", { category: "" }, "Kategori"],
  ["item", { condition: "" }, "Kondisi"],
  ["item", { location: "" }, "Lokasi"],
  [
    "vehicle",
    { category: "Kendaraan", attributes: { Tahun: 2023, Merek: "Honda", Model: "PCX" } },
    "Jenis kendaraan",
  ],
  [
    "vehicle",
    {
      category: "Kendaraan",
      attributes: { "Jenis kendaraan": "Sepeda Motor", Tahun: 2023, Merek: "Honda", Model: "PCX" },
    },
    "Jarak Tempuh",
  ],
])("blocks incomplete %s listing before modifying the form", async (kind, overrides, field) => {
  const { service, page } = setup();
  page.url.mockReturnValue(`https://facebook.com/marketplace/create/${kind}`);
  service.fillText = jest.fn();
  service.selectDropdown = jest.fn();
  await expect(
    service.fillListingDetails({
      title: "Listing",
      description: "Deskripsi produk",
      price: 150000,
      category: "Lain-lain",
      condition: "Baru",
      location: "Berau",
      ...overrides,
    }),
  ).rejects.toThrow(`Data listing wajib diisi: ${field}`);
  expect(service.fillText).not.toHaveBeenCalled();
  expect(service.selectDropdown).not.toHaveBeenCalled();
});

test("uses real vehicle fields from older listings with a translated category", async () => {
  const { service, page } = setup();
  page.url.mockReturnValue("https://facebook.com/marketplace/create/vehicle");
  service.fillText = jest.fn().mockResolvedValue(true);
  service.selectDropdown = jest.fn().mockResolvedValue(true);
  service.fillLocation = jest.fn().mockResolvedValue(true);
  await service.fillListingDetails({
    title: "Honda PCX",
    description: "Deskripsi produk",
    category: "Vehicles",
    price: 150000,
    location: "Berau",
    attributes: {
      "Vehicle type": "Motorcycle",
      Year: 2023,
      Make: "Honda",
      Model: "PCX",
      Mileage: 0,
    },
  });
  expect(service.selectDropdown).toHaveBeenCalledWith("Jenis kendaraan", "Motorcycle");
  expect(service.fillText).toHaveBeenCalledWith("Jarak Tempuh", 0);
});

test("requires explicit beforePublish claim before clicking Publish", async () => {
  const { service, publish } = setup();
  await expect(service.finalize()).rejects.toMatchObject({ code: "MARKETPLACE_CLAIM_REQUIRED" });
  expect(publish.click).not.toHaveBeenCalled();

  await expect(
    service.finalize("", 20, { beforePublish: async () => false }),
  ).rejects.toMatchObject({ code: "MARKETPLACE_CLAIM_BLOCKED" });
  expect(publish.click).not.toHaveBeenCalled();
});

test("does not retry Publish through Enter or DOM when the click fails", async () => {
  const { service, page, publish } = setup();
  page.keyboard = { press: jest.fn() };
  publish.evaluate = jest.fn();
  publish.click.mockRejectedValue(new Error("timeout"));
  await expect(service.finalize("", 20, { beforePublish: async () => true })).rejects.toMatchObject(
    { code: "MARKETPLACE_PUBLISH_UNCERTAIN" },
  );
  expect(publish.click).toHaveBeenCalledTimes(1);
  expect(page.keyboard.press).not.toHaveBeenCalled();
  expect(publish.evaluate).not.toHaveBeenCalled();
});

test("waits for a Facebook response after clicking, verifies marketplace item URL, and checks limits without a fixed delay", async () => {
  const { service, page, publish } = setup();
  let published = false;
  publish.click.mockImplementation(async () => {
    published = true;
  });
  page.url.mockImplementation(() =>
    published
      ? "https://www.facebook.com/marketplace/item/987654321/"
      : "https://www.facebook.com/marketplace/create/item",
  );
  const outcome = await service.finalize("", 20, {
    beforePublish: async () => true,
    title: "Honda PCX",
  });
  expect(publish.click).toHaveBeenCalledTimes(1);
  expect(page.waitForFunction).toHaveBeenCalledWith(expect.any(Function), null, { timeout: 30000 });
  expect(outcome).toEqual({
    verified: true,
    listingUrl: "https://www.facebook.com/marketplace/item/987654321/",
  });
  expect(service.publishResponseUnverified).toBe(false);
  expect(service.checkLimit).toHaveBeenCalledWith({ wait: false });
  expect(service.engine.delay).not.toHaveBeenCalled();
});

test("marks response unverified on timeout, duplicate warning, or unverified URL change without clicking again", async () => {
  const { service, page, publish } = setup();
  page.waitForFunction.mockRejectedValue(new Error("timeout"));
  const timedOut = await service.finalize("", 20, { beforePublish: async () => true });
  expect(timedOut).toEqual({ verified: false, listingUrl: null });
  expect(service.publishResponseUnverified).toBe(true);
  expect(service.logger.warn).toHaveBeenCalledWith(
    expect.stringContaining("antrean akun akan dihentikan"),
  );
  expect(publish.click).toHaveBeenCalledTimes(1);
  expect(service.checkLimit).toHaveBeenCalledWith({ wait: false });

  const dupSetup = setup();
  dupSetup.page.waitForFunction.mockResolvedValue({ jsonValue: async () => "duplicate" });
  const dupOutcome = await dupSetup.service.finalize("", 20, {
    beforePublish: async () => true,
    title: "Honda PCX",
  });
  expect(dupOutcome).toEqual({ verified: false, listingUrl: null });
  expect(dupSetup.service.publishResponseUnverified).toBe(true);

  const randomUrlSetup = setup();
  randomUrlSetup.page.url.mockReturnValue("https://www.facebook.com/marketplace/you/selling");
  randomUrlSetup.page.evaluate.mockResolvedValue([]);
  const randomUrlOutcome = await randomUrlSetup.service.finalize("", 20, {
    beforePublish: async () => true,
    title: "Honda PCX",
  });
  expect(randomUrlOutcome).toEqual({ verified: false, listingUrl: null });
  expect(randomUrlSetup.service.publishResponseUnverified).toBe(true);
});

test("stops without retry if the limit check fails after Publish", async () => {
  const { service, publish } = setup();
  service.checkLimit.mockRejectedValue(new Error("execution context was destroyed"));
  await expect(service.finalize("", 20, { beforePublish: async () => true })).rejects.toMatchObject(
    { code: "MARKETPLACE_PUBLISH_UNCERTAIN" },
  );
  expect(publish.click).toHaveBeenCalledTimes(1);
  expect(service.checkLimit).toHaveBeenCalledTimes(1);
});

test("does not click a disabled Publish button", async () => {
  const { service, publish } = setup();
  publish.isDisabled.mockResolvedValue(true);
  await expect(service.finalize()).rejects.toThrow("Tombol Terbitkan nonaktif");
  expect(publish.click).not.toHaveBeenCalled();
});

test("excludes baselineUrls stale same-title listings on /marketplace/you/selling and verifies only a new URL", async () => {
  const { service, page } = setup();
  page.url.mockReturnValue("https://www.facebook.com/marketplace/you/selling");
  const baselineUrls = new Set(["https://www.facebook.com/marketplace/item/100001/"]);

  // Only pre-existing stale listing with identical title exists -> unverified
  page.evaluate.mockResolvedValueOnce([
    { href: "https://www.facebook.com/marketplace/item/100001/", text: "Honda PCX 2023" },
  ]);
  const staleOnly = await service.finalize("", 20, {
    beforePublish: async () => true,
    title: "Honda PCX 2023",
    baselineUrls,
  });
  expect(staleOnly).toEqual({ verified: false, listingUrl: null });
  expect(service.publishResponseUnverified).toBe(true);

  // Stale listing + genuinely new listing URL -> verifies the new URL
  const freshSetup = setup();
  freshSetup.page.url.mockReturnValue("https://www.facebook.com/marketplace/you/selling");
  freshSetup.page.evaluate.mockResolvedValueOnce([
    { href: "https://www.facebook.com/marketplace/item/100001/", text: "Honda PCX 2023" },
    { href: "https://www.facebook.com/marketplace/item/200002/", text: "Honda PCX 2023" },
  ]);
  const verified = await freshSetup.service.finalize("", 20, {
    beforePublish: async () => true,
    title: "Honda PCX 2023",
    baselineUrls,
  });
  expect(verified).toEqual({
    verified: true,
    listingUrl: "https://www.facebook.com/marketplace/item/200002/",
  });
  expect(freshSetup.service.publishResponseUnverified).toBe(false);

  // collectSellingListingUrls navigates to selling page and returns normalized URL set
  const navPage = {
    goto: jest.fn().mockResolvedValue(),
    waitForSelector: jest.fn().mockResolvedValue(),
    evaluate: jest
      .fn()
      .mockResolvedValue([
        "/marketplace/item/100001/?ref=selling",
        "https://www.facebook.com/marketplace/item/200002",
        "https://evil.example/marketplace/item/999999",
      ]),
  };
  const collected = await MarketplaceService.collectSellingListingUrls(navPage);
  expect(navPage.goto).toHaveBeenCalledWith(
    "https://www.facebook.com/marketplace/you/selling",
    expect.any(Object),
  );
  expect([...collected].sort()).toEqual([
    "https://www.facebook.com/marketplace/item/100001/",
    "https://www.facebook.com/marketplace/item/200002/",
  ]);
});

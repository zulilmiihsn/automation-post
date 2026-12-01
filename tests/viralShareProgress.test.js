const ShareService = require("../src/services/shareService");

test("klik navigasi gagal tanpa dispatch event atau klik ulang", async () => {
  const service = new ShareService({}, "TEST");
  service._sleep = jest.fn().mockResolvedValue(undefined);
  const locator = {
    scrollIntoViewIfNeeded: jest.fn().mockResolvedValue(undefined),
    click: jest.fn().mockRejectedValue(new Error("gagal klik")),
    evaluate: jest.fn(),
  };
  await expect(service._clickShareControl(locator)).rejects.toThrow("gagal klik");
  expect(locator.click).toHaveBeenCalledTimes(1);
  expect(locator.evaluate).not.toHaveBeenCalled();
});

test("klik submit ambigu tidak diulang dan tetap unverified", async () => {
  const service = new ShareService({}, "TEST");
  const button = {
    filter() {
      return this;
    },
    last() {
      return this;
    },
    waitFor: jest.fn().mockResolvedValue(undefined),
    getAttribute: jest.fn().mockResolvedValue("false"),
    click: jest.fn().mockRejectedValue(new Error("klik ambigu")),
  };
  const composer = { locator: () => button };
  expect(await service._submitGroupPost(composer)).toBe("unverified");
  expect(button.click).toHaveBeenCalledTimes(1);
});

test("picker gagal dibuka tanpa klik ulang atau membuka ulang menu", async () => {
  const service = new ShareService({}, "TEST");
  service._openShareMenu = jest.fn().mockResolvedValue({});
  service._findShareToGroupOption = jest.fn().mockResolvedValue({});
  service._clickShareControl = jest.fn().mockResolvedValue(true);
  service._waitForGroupDialog = jest.fn().mockResolvedValue(null);
  await expect(service._openGroupPicker({})).resolves.toBeNull();
  expect(service._openShareMenu).toHaveBeenCalledTimes(1);
  expect(service._clickShareControl).toHaveBeenCalledTimes(1);
  expect(service._waitForGroupDialog).toHaveBeenCalledTimes(1);
});

test("menu Share yang gagal terbuka tidak diklik ulang", async () => {
  const service = new ShareService({}, "TEST");
  service._waitForLocator = jest.fn().mockResolvedValue(null);
  service._visibleShareMenu = jest.fn().mockReturnValue({ count: async () => 0 });
  service._clickShareControl = jest.fn().mockResolvedValue(true);
  const button = { hover: jest.fn().mockResolvedValue(undefined) };
  await expect(service._openShareMenu(button)).resolves.toBeNull();
  expect(button.hover).toHaveBeenCalledTimes(1);
  expect(service._clickShareControl).toHaveBeenCalledTimes(1);
});

test("identitas klik tidak cocok berhenti sebelum caption dan submit", async () => {
  const url = "https://www.facebook.com/budi/posts/123";
  const service = new ShareService({ url: () => url }, "TEST");
  service.engine.navigateAndStabilize = jest.fn();
  service._ensureOnPost = jest.fn();
  service._isContentUnavailable = jest.fn().mockResolvedValue(false);
  service.checkRestriction = jest.fn().mockResolvedValue(null);
  const photos = { evaluateAll: jest.fn().mockResolvedValue([]) };
  const button = { locator: () => ({ locator: () => photos }) };
  service._waitForShareButton = jest.fn().mockResolvedValue({ status: "found", locator: button });
  service._openGroupPicker = jest.fn().mockResolvedValue({});
  service._selectNextGroup = jest
    .fn()
    .mockResolvedValue({ name: "Grup A", groupId: "1", locator: {} });
  service._clickSelectedGroup = jest.fn().mockResolvedValue(false);
  service._fillCaption = jest.fn();
  service._submitGroupPost = jest.fn();
  const reserve = jest.fn();

  const result = await service.shareToGroups(url, "grup", 1, "caption", { reserve });
  expect(result).toEqual([
    expect.objectContaining({
      group: "Grup A",
      groupId: "1",
      status: "failed",
      error: expect.stringContaining("tidak cocok"),
    }),
  ]);
  expect(service._fillCaption).not.toHaveBeenCalled();
  expect(service._submitGroupPost).not.toHaveBeenCalled();
  expect(reserve).not.toHaveBeenCalled();
});

test("submit operasional memungkinkan grup kedua tanpa memilih ulang grup pertama", async () => {
  const url = "https://www.facebook.com/budi/posts/123";
  const page = { url: () => url };
  const service = new ShareService(page, "TEST");
  service.engine.navigateAndStabilize = jest.fn();
  service._ensureOnPost = jest.fn();
  service._isContentUnavailable = jest.fn().mockResolvedValue(false);
  service.checkRestriction = jest.fn().mockResolvedValue(null);
  const photoLocator = { evaluateAll: jest.fn().mockResolvedValue([]) };
  const readyButton = { locator: () => ({ locator: () => photoLocator }) };
  service._waitForShareButton = jest
    .fn()
    .mockResolvedValue({ status: "found", locator: readyButton });
  service._openGroupPicker = jest.fn().mockResolvedValue({});
  const selected = [];
  service._selectNextGroup = jest.fn(async (_dialog, _keyword, names) => {
    const group = ["Grup A", "Grup B"].find((name) => !names.has(name));
    if (!group) return null;
    names.add(group);
    selected.push(group);
    return { name: group, locator: {}, groupId: group === "Grup A" ? "1" : "2" };
  });
  service._clickSelectedGroup = jest.fn().mockResolvedValue(true);
  service._waitForGroupComposer = jest.fn().mockResolvedValue({});
  service._fillCaption = jest.fn().mockResolvedValue(true);
  service._submitGroupPost = jest.fn(async (_composer, reserve) =>
    (await reserve()) ? "submitted" : "blocked",
  );
  const reserve = jest.fn().mockResolvedValue(true);
  const record = jest.fn();
  const result = await service.shareToGroups(url, "grup", 2, "caption", { reserve, record });
  expect(selected).toEqual(["Grup A", "Grup B"]);
  expect(reserve.mock.calls.map((call) => call[1])).toEqual(["1", "2"]);
  expect(record.mock.calls.map((call) => call[2])).toEqual(["submitted", "submitted"]);
  expect(result.map((item) => item.status)).toEqual(["submitted", "submitted"]);
});

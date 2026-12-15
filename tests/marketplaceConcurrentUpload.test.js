const MarketplaceService = require("../src/services/marketplace");
const { uploadMedia } = require("../src/services/marketplace/mediaUploader");

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup() {
  const service = new MarketplaceService({});
  service.logger = {
    info: jest.fn(),
    warn: jest.fn(),
    success: jest.fn(),
    error: jest.fn(),
    method: jest.fn(),
  };
  service.checkLimit = jest.fn().mockResolvedValue();
  service.finalize = jest.fn().mockResolvedValue({
    verified: true,
    listingUrl: "https://www.facebook.com/marketplace/item/123456/",
  });
  return service;
}

test("fills details while upload is pending and waits for both before finalizing", async () => {
  const service = setup();
  const upload = deferred();
  service.uploadMedia = jest.fn().mockReturnValue(upload.promise);
  service.fillListingDetails = jest.fn().mockResolvedValue();
  const result = service.postListing({ title: "Motor", photos: ["a"] });
  await new Promise((resolve) => setImmediate(resolve));
  expect(service.uploadMedia).toHaveBeenCalledTimes(1);
  expect(service.fillListingDetails).toHaveBeenCalledTimes(1);
  expect(service.finalize).not.toHaveBeenCalled();
  upload.resolve();
  await expect(result).resolves.toEqual({
    success: true,
    verified: true,
    listingUrl: "https://www.facebook.com/marketplace/item/123456/",
  });
  expect(service.finalize).toHaveBeenCalledTimes(1);
});

test("returns unverified failure instead of success when finalize is not verified", async () => {
  const service = setup();
  service.uploadMedia = jest.fn().mockResolvedValue();
  service.fillListingDetails = jest.fn().mockResolvedValue();
  service.finalize = jest.fn().mockResolvedValue({ verified: false, listingUrl: null });
  await expect(service.postListing({ title: "Motor" })).resolves.toEqual({
    success: false,
    verified: false,
    unverified: true,
    listingUrl: null,
  });
  expect(service.publishResponseUnverified).toBe(true);
});

test("does not publish if upload fails", async () => {
  const service = setup();
  service.uploadMedia = jest.fn().mockRejectedValue(new Error("upload gagal"));
  service.fillListingDetails = jest.fn().mockResolvedValue();
  await expect(service.postListing({ title: "Motor" })).rejects.toThrow("upload gagal");
  expect(service.finalize).not.toHaveBeenCalled();
});

test("does not publish if form filling fails and waits for the upload to settle", async () => {
  const service = setup();
  const upload = deferred();
  service.uploadMedia = jest.fn().mockReturnValue(upload.promise);
  service.fillListingDetails = jest.fn().mockRejectedValue(new Error("form gagal"));
  const result = service.postListing({ title: "Motor" });
  await new Promise((resolve) => setImmediate(resolve));
  expect(service.finalize).not.toHaveBeenCalled();
  upload.resolve();
  await expect(result).rejects.toThrow("form gagal");
  expect(service.finalize).not.toHaveBeenCalled();
});

test("upload does not use a fixed delay and fails when previews are not confirmed", async () => {
  const fileInput = { setInputFiles: jest.fn().mockResolvedValue() };
  const page = { locator: jest.fn(() => ({ first: () => fileInput })) };
  const engine = {
    resolvePhotoPaths: jest.fn(() => ["a", "b"]),
    delay: jest.fn(),
    waitForCondition: jest.fn().mockResolvedValue(false),
  };
  const logger = { method: jest.fn(), info: jest.fn() };
  await expect(uploadMedia(page, engine, logger, ["a", "b"])).rejects.toThrow(
    "pratinjau belum terkonfirmasi",
  );
  expect(fileInput.setInputFiles).toHaveBeenCalledTimes(1);
  expect(engine.delay).not.toHaveBeenCalled();
});

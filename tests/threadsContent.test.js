jest.mock("../src/utils/assetFiles", () => ({ resolveAssetPath: jest.fn() }));
const {
  LISTING_PROMO_REPLY,
  getThreadsContentFingerprint,
  buildThreadsText,
  resolveThreadsImage,
  normalizeListingIds,
  selectListingsForThreads,
} = require("../src/services/threadsContent");

describe("Threads listing content", () => {
  test("does not replace an unavailable primary image or invent a title", () => {
    const { resolveAssetPath } = require("../src/utils/assetFiles");
    resolveAssetPath.mockClear().mockReturnValueOnce(null);
    expect(resolveThreadsImage({ photos: ["missing.jpg", "other.jpg"] })).toBeNull();
    expect(resolveAssetPath).toHaveBeenCalledTimes(1);
    expect(resolveAssetPath).toHaveBeenCalledWith("missing.jpg", { mustExist: true });
    expect(() => buildThreadsText({})).toThrow("Judul listing Threads wajib diisi.");
    expect(buildThreadsText({ title: "Honda Beat" })).toBe("Honda Beat");
  });
  test("builds price, location, and description text", () => {
    const text = buildThreadsText({
      title: "Honda Beat 2024",
      price: "15000000",
      location: "Berau",
      description: "Mulus, surat lengkap.",
    });

    expect(text).toContain("Honda Beat 2024 — Rp15.000.000 | Berau");
    expect(text).toContain("Mulus, surat lengkap.");
  });

  test("truncates text to the Threads limit", () => {
    const text = buildThreadsText(
      {
        title: "Honda Beat",
        price: 10000000,
        description: "x".repeat(1000),
      },
      { maxLength: 100 },
    );

    expect(text.length).toBeLessThanOrEqual(100);
    expect(text.endsWith("...")).toBe(true);
  });

  test("scheduled preview fingerprint covers the separate promotional reply", () => {
    const fs = require("node:fs");
    const crypto = require("node:crypto");
    const { resolveAssetPath } = require("../src/utils/assetFiles");
    const listing = { title: "Honda Beat", photos: ["test.jpg"] };
    const image = Buffer.from("fixture-image");
    resolveAssetPath.mockReturnValueOnce("fixture.jpg");
    const read = jest.spyOn(fs, "readFileSync").mockReturnValueOnce(image);
    let fingerprint;
    try {
      fingerprint = getThreadsContentFingerprint(listing);
    } finally {
      read.mockRestore();
    }
    const expected = crypto
      .createHash("sha256")
      .update(buildThreadsText(listing))
      .update("\0")
      .update(LISTING_PROMO_REPLY)
      .update("\0")
      .update(image)
      .digest("hex");
    const old = crypto
      .createHash("sha256")
      .update(buildThreadsText(listing))
      .update("\0")
      .update(image)
      .digest("hex");
    expect(fingerprint).toBe(expected);
    expect(fingerprint).not.toBe(old);
  });

  test("normalizes and deduplicates listing ids", () => {
    expect(normalizeListingIds([1, "2", 2, 0, -1, "x"])).toEqual([1, 2]);
  });

  test("selects active listings by newest id or explicit order", () => {
    const listings = [
      { id: 1, title: "Old", isActive: true },
      { id: 2, title: "New", isActive: true },
      { id: 3, title: "Inactive", isActive: false },
    ];

    expect(selectListingsForThreads(listings, { limit: 1 }).map((l) => l.id)).toEqual([2]);
    expect(
      selectListingsForThreads(listings, { listingIds: [1, 2], limit: 2 }).map((l) => l.id),
    ).toEqual([1, 2]);
    expect(selectListingsForThreads(listings, { listingIds: [3], limit: 2 })).toEqual([]);
  });
});

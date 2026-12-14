jest.mock("../src/utils/assetFiles", () => ({ resolveAssetPath: jest.fn() }));

const crypto = require("node:crypto");
const {
  MAX_POSTS_PER_RUN,
  MAX_X_POST_LENGTH,
  buildXPostText,
  getXContentFingerprint,
  normalizeListingIds,
  resolveXImage,
  selectListingsForX,
} = require("../src/services/xContent");

describe("X listing content builder", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test("builds formatted text with price, condition, location, CTA, and no emojis", () => {
    const text = buildXPostText({
      title: "Honda Beat 2024 \u{1F525}",
      price: "15000000",
      condition: "Bekas",
      location: "Berau \u{1F1EE}\u{1F1E9}",
      description: "Mulus surat lengkap pajak hidup.",
    });

    expect(text).toContain("Honda Beat 2024 - Rp15.000.000");
    expect(text).toContain("Bekas | Berau");
    expect(text).toContain("Mulus surat lengkap pajak hidup.");
    expect(text).toContain("Minat? DM langsung.");
    expect(text).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(text.length).toBeLessThanOrEqual(MAX_X_POST_LENGTH);
  });

  test("strictly enforces <= 280 chars even with very long title and description", () => {
    const longDesc = buildXPostText({
      title: "Yamaha NMAX 155 Connected",
      price: 28500000,
      condition: "Bekas Mulus",
      location: "Tanjung Redeb",
      description: "Deskripsi sangat panjang ".repeat(40),
    });

    expect(longDesc.length).toBeLessThanOrEqual(MAX_X_POST_LENGTH);
    expect(longDesc).toContain("Minat? DM langsung.");

    const longTitle = buildXPostText({
      title: "Motor ".repeat(80),
      price: 12000000,
    });
    expect(longTitle.length).toBeLessThanOrEqual(MAX_X_POST_LENGTH);
    expect(longTitle.endsWith("...")).toBe(true);

    const customLimit = buildXPostText(
      {
        title: "Honda Vario 125",
        price: 16000000,
        description: "x".repeat(300),
      },
      { maxLength: 80 },
    );
    expect(customLimit.length).toBeLessThanOrEqual(80);
  });

  test("rejects empty or emoji-only titles", () => {
    expect(() => buildXPostText({})).toThrow("Judul listing X wajib diisi.");
    expect(() => buildXPostText({ title: "   " })).toThrow("Judul listing X wajib diisi.");
    expect(() => buildXPostText({ title: "\u{1F525}\u{1F525}" })).toThrow(
      "Judul listing X wajib diisi.",
    );
  });

  test("resolves optional image safely and returns null for text-only listings", () => {
    const { resolveAssetPath } = require("../src/utils/assetFiles");
    expect(resolveXImage({ title: "No photo" })).toBeNull();
    expect(resolveAssetPath).not.toHaveBeenCalled();

    resolveAssetPath.mockReturnValueOnce(null);
    expect(resolveXImage({ photos: ["missing.jpg", "second.jpg"] })).toBeNull();
    expect(resolveAssetPath).toHaveBeenCalledTimes(1);
    expect(resolveAssetPath).toHaveBeenCalledWith("missing.jpg", { mustExist: true });

    resolveAssetPath.mockReturnValueOnce("/abs/assets/photo.jpg");
    expect(resolveXImage({ photos: ["photo.jpg"] })).toBe("/abs/assets/photo.jpg");
  });

  test("computes sha256 fingerprint from text and imagePath for both text-only and image posts", () => {
    const { resolveAssetPath } = require("../src/utils/assetFiles");
    const listing = { title: "Honda PCX 160", price: 30000000, photos: ["pcx.jpg"] };

    resolveAssetPath.mockReturnValueOnce(null);
    const textOnlyHash = getXContentFingerprint(listing);
    const expectedTextOnly = crypto
      .createHash("sha256")
      .update(buildXPostText(listing), "utf8")
      .update("\0")
      .update("", "utf8")
      .digest("hex");
    expect(textOnlyHash).toBe(expectedTextOnly);

    resolveAssetPath.mockReturnValueOnce("/assets/pcx.jpg");
    const withImageHash = getXContentFingerprint(listing);
    const expectedWithImage = crypto
      .createHash("sha256")
      .update(buildXPostText(listing), "utf8")
      .update("\0")
      .update("/assets/pcx.jpg", "utf8")
      .digest("hex");
    expect(withImageHash).toBe(expectedWithImage);
    expect(withImageHash).not.toBe(textOnlyHash);
  });

  test("normalizes listing ids and selects active listings bounded by MAX_POSTS_PER_RUN", () => {
    expect(MAX_POSTS_PER_RUN).toBe(10);
    expect(normalizeListingIds([1, "2", 2, 0, -5, "abc", 3.5])).toEqual([1, 2]);

    const listings = [
      { id: 1, title: "Old", isActive: true },
      { id: 2, title: "New", isActive: true },
      { id: 3, title: "Inactive", isActive: false },
    ];

    expect(selectListingsForX(listings, { limit: 1 }).map((l) => l.id)).toEqual([2]);
    expect(selectListingsForX(listings, { listingIds: [1, 2], limit: 2 }).map((l) => l.id)).toEqual(
      [1, 2],
    );
    expect(selectListingsForX(listings, { listingIds: [3], limit: 2 })).toEqual([]);
  });
});

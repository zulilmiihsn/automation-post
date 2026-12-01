const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  buildListingKey,
  evaluateListingEligibility,
  findBestListingMatch,
  isRenewVerified,
  parseListingAgeDays,
  parseRupiah,
  titleMatchScore,
} = require("../src/services/sundulRules");
const { parseCliArgs } = require("../scripts/sundul");

describe("Sundul rules", () => {
  const now = new Date(2026, 6, 18, 12, 0, 0);

  test("parses unambiguous rupiah prices and rejects unclear amounts", () => {
    expect(parseRupiah("Rp18.500.000")).toBe(18500000);
    expect(parseRupiah("IDR18,500,000")).toBe(18500000);
    expect(parseRupiah("18500000")).toBe(18500000);
    for (const value of [
      null,
      "",
      "0",
      "Rp18.5",
      "Rp18,5 jt",
      "Rp18.500.000 Rp19.500.000",
      "Rp1,000.50",
    ]) {
      expect(parseRupiah(value)).toBeNull();
    }
  });

  test("parses Indonesian and English relative ages", () => {
    expect(parseListingAgeDays("Ditawarkan 6 hari lalu", now)).toBe(6);
    expect(parseListingAgeDays("Ditawarkan 7 hari lalu", now)).toBe(7);
    expect(parseListingAgeDays("Listed 2 weeks ago", now)).toBe(14);
    expect(parseListingAgeDays("Diperbarui hari ini", now)).toBe(0);
    expect(parseListingAgeDays("Renewed today", now)).toBe(0);
    expect(parseListingAgeDays("Listed yesterday", now)).toBe(1);
  });

  test("parses localized numeric and named dates in English and Indonesian", () => {
    expect(parseListingAgeDays("Ditawarkan pada 10/7", now)).toBe(8);
    expect(parseListingAgeDays("Listed on 7/10", now)).toBe(8);
    expect(parseListingAgeDays("Listed on 17/07", now)).toBe(1);
    expect(parseListingAgeDays("Listed on 10 July", now)).toBe(8);
    expect(parseListingAgeDays("Ditawarkan pada 10 Juli", now)).toBe(8);
    expect(parseListingAgeDays("Listed on July 10, 2026", now)).toBe(8);
  });

  test("uses the youngest plausible age for ambiguous numeric dates regardless of language", () => {
    const november10 = new Date(2026, 10, 10, 12, 0, 0);
    expect(parseListingAgeDays("Listed on 10/11", november10)).toBe(0);
    expect(parseListingAgeDays("Ditawarkan pada 10/11", november10)).toBe(0);
    expect(parseListingAgeDays("Listed on 02/11", november10)).toBe(8);
    expect(parseListingAgeDays("Listed on 21/10", november10)).toBe(20);
    expect(parseListingAgeDays("Listed on 31/02", november10)).toBeNull();
  });

  test("does not treat unknown age as eligible", () => {
    const result = evaluateListingEligibility(
      { title: "Honda Beat 2024", active: true, warning: null, ageText: "" },
      { now },
    );
    expect(result).toMatchObject({ eligible: false, reason: "unknown-age" });
  });

  test("rejects active listings newer than seven days before opening options", () => {
    const result = evaluateListingEligibility(
      {
        title: "Honda Beat 2024",
        listingId: "123",
        active: true,
        warning: null,
        ageText: "Ditawarkan 3 hari lalu",
      },
      { now },
    );
    expect(result).toMatchObject({
      eligible: false,
      reason: "too-new",
      ageDays: 3,
      key: "123",
    });
  });

  test("accepts clean active listing at seven days", () => {
    const result = evaluateListingEligibility(
      {
        title: "Yamaha NMAX 2024",
        href: "https://www.facebook.com/marketplace/item/987654321/",
        active: true,
        warning: null,
        ageText: "Ditawarkan 1 minggu lalu",
      },
      { now },
    );
    expect(result).toMatchObject({ eligible: true, reason: "eligible", key: "987654321" });
  });

  test("blocks listing recorded as renewed in the last seven days", () => {
    const listing = {
      title: "Yamaha NMAX 2024",
      listingId: "987",
      active: true,
      warning: null,
      ageText: "Ditawarkan 2 minggu lalu",
    };
    const result = evaluateListingEligibility(listing, {
      now,
      recentKeys: new Set([buildListingKey(listing)]),
    });
    expect(result).toMatchObject({ eligible: false, reason: "recently-renewed" });
  });

  test("keeps duplicate titles eligible when cards have stable ids", () => {
    const listing = {
      title: "Yamaha NMAX 2024",
      listingId: "987",
      active: true,
      warning: null,
      ageText: "Ditawarkan 2 minggu lalu",
    };

    expect(buildListingKey(listing)).toBe("987");

    const result = evaluateListingEligibility(listing, {
      now,
      recentKeys: new Set(["yamaha nmax 2024"]),
    });
    expect(result).toMatchObject({ eligible: true, reason: "eligible", key: "987" });
  });

  test("blocks cards without stable ids using legacy title keys", () => {
    const result = evaluateListingEligibility(
      {
        title: "Yamaha NMAX 2024",
        active: true,
        warning: null,
        ageText: "Ditawarkan 2 minggu lalu",
      },
      { now, recentKeys: new Set(["yamaha nmax 2024"]) },
    );
    expect(result).toMatchObject({ eligible: false, reason: "recently-renewed" });
  });

  test("rejects conflicting brands while allowing a missing brand", () => {
    expect(titleMatchScore("Honda Beat 2024", "Yamaha Beat 2024")).toBe(0);
    expect(titleMatchScore("Honda Beat 2024", "Beat 2024")).toBe(1);
    expect(titleMatchScore("Honda Beat 2024", "2024 Honda Beat")).toBe(1);
  });

  test("requires matching numeric tokens in fuzzy title matching", () => {
    expect(titleMatchScore("Yamaha Aerox 2019", "Yamaha Aerox 2024")).toBe(0);
    expect(titleMatchScore("Honda Vario Tahun 2025", "Honda Vario 2025")).toBe(1);
  });

  test("returns exact target and rejects ambiguous equal candidates", () => {
    const exact = findBestListingMatch("Honda Beat Deluxe 2024", [
      { title: "Honda Beat Deluxe 2023" },
      { title: "Honda Beat Deluxe 2024" },
    ]);
    expect(exact.listing.title).toBe("Honda Beat Deluxe 2024");

    const ambiguous = findBestListingMatch("Honda Beat 2024", [
      { title: "Honda Beat 2024" },
      { title: "2024 Honda Beat" },
    ]);
    expect(ambiguous).toBeNull();
  });

  test("rejects a different model variant at the safer default threshold", () => {
    expect(
      findBestListingMatch("Honda Beat 2024", [{ title: "Honda Beat Deluxe 2024" }]),
    ).toBeNull();
  });

  test("never reports renew success without Facebook or post-reload evidence", () => {
    expect(isRenewVerified()).toBe(false);
    expect(isRenewVerified({ successSignal: true })).toBe(true);
    expect(isRenewVerified({ renewUnavailable: true })).toBe(true);
  });

  test("parses safe live-test controls", () => {
    expect(parseCliArgs(["--auto", "--dry-run", "--max=1"])).toMatchObject({
      autoMode: true,
      dryRun: true,
      maxActions: 1,
    });
  });

  test("caps default actions at 20 and clamps explicit max at 100", () => {
    expect(parseCliArgs(["--auto"]).maxActions).toBe(20);
    expect(parseCliArgs(["--auto", "--max=5"]).maxActions).toBe(5);
    expect(parseCliArgs(["--auto", "--max=999"]).maxActions).toBe(100);
    expect(parseCliArgs(["--auto", "--max=0"]).maxActions).toBe(20);
  });

  test("reads titles from a JSON file without comma splitting", () => {
    const titlesFile = path.join(
      os.tmpdir(),
      `sundul-titles-test-${process.pid}-${Date.now()}.json`,
    );
    fs.writeFileSync(titlesFile, JSON.stringify(["Honda Beat, 2024", "Vario 125 2025"]));

    const parsed = parseCliArgs([`--titles-file=${titlesFile}`]);

    expect(parsed.titles).toEqual(["Honda Beat, 2024", "Vario 125 2025"]);
    expect(fs.existsSync(titlesFile)).toBe(false);
  });
});

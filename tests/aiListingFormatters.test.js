const {
  formatPriceNatural,
  normalizeListingPrice,
  sanitizeListingDescription,
} = require("../src/services/aiListingFormatters");

describe("AI listing formatters", () => {
  test.each([
    ["18,5 jt", "18500000"],
    ["18.25 jt", "18250000"],
    ["Rp 18,000,000", "18000000"],
    ["Rp. 12.500.000", "12500000"],
    ["12.500.000", "12500000"],
    ["150.000", "150000"],
    ["25 rb", "25000"],
    ["0,5 jt", "500000"],
    ["0.5 jt", "500000"],
    ["850000", "850000"],
    ["18", "18"],
    ["000500", ""],
    ["005 jt", ""],
    ["00.5 jt", ""],
    ["00 rb", ""],
    ["18.5", ""],
    ["12,5", ""],
    ["12..5 jt", ""],
    ["1.2.3 juta", ""],
    ["1rp2", ""],
    ["rp rp 1000", ""],
    ["1,250 jt", ""],
    ["0.0001 rb", ""],
    ["0 rb", ""],
    ["0", ""],
    ["12.500,000", ""],
    ["12,500.000", ""],
    ["0.500", ""],
    ["99999999999999999999", ""],
    ["abc", ""],
  ])("normalizes price %s strictly", (input, expected) => {
    expect(normalizeListingPrice(input)).toBe(expected);
  });

  test("formats natural description prices consistently", () => {
    expect(formatPriceNatural("12500000")).toBe("12,5 jt");
    expect(sanitizeListingDescription("Harga Rp 12500000")).toBe("Harga 12,5 jt");
    expect(sanitizeListingDescription("Harga 12.500.000, nego tipis setelah cek unit.")).toBe(
      "Harga 12,5 jt, nego tipis setelah cek unit.",
    );
    expect(sanitizeListingDescription("Harga 18", "Mebel")).toBe("Harga 18");
  });
});

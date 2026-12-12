const { assessBuyerSignals, annotateBuyerSignals } = require("../src/services/threadsBuyerSignals");
const listings = [
  {
    id: 12,
    title: "Honda Vario Gen 2 2023",
    category: "Kendaraan",
    attributes: { "Jenis kendaraan": "Sepeda Motor" },
    isActive: true,
  },
  {
    id: 11,
    title: "Honda Genio 2025",
    category: "Kendaraan",
    attributes: { "Jenis kendaraan": "Sepeda Motor" },
    isActive: false,
  },
  {
    id: 13,
    title: "Yamaha Nmax 2022",
    category: "Kendaraan",
    attributes: { "Jenis kendaraan": "Sepeda Motor" },
    isActive: true,
  },
];
test("marks buying intent with a motor, model and a local place, with explainable active matches", () => {
  const result = assessBuyerSignals({ body: "Lagi cari motor Vario di Tanjung Redeb" }, listings);
  expect(result.candidate).toBe(true);
  expect(result.score).toBe(130);
  expect(result.matches).toEqual([{ id: 12, title: "Honda Vario Gen 2 2023" }]);
  expect(result.reasons.join(" ")).toMatch(/tanjung redeb/i);
});
test("does not call unrelated local posts, seller copy or negative intent a buyer", () => {
  for (const body of [
    "Cari kerja di Berau",
    "Jual motor, butuh uang",
    "Tidak cari motor di Berau",
    "Motor Vario Berau",
    "Mencari Genio untuk koleksi foto",
  ]) {
    const result = assessBuyerSignals({ body }, listings);
    expect(result.candidate).toBe(false);
  }
});
test("recognizes generic motor intent without asserting a model", () => {
  const r = assessBuyerSignals({ body: "Mau beli motor bekas di Berau" }, listings);
  expect(r.candidate).toBe(true);
  expect(r.matches).toEqual([]);
  expect(assessBuyerSignals({ body: "Ada yg jual motor?" }, listings).candidate).toBe(true);
});
test("never substitutes OCR or catalogue model for explicit buying intent for a motor", () => {
  const result = assessBuyerSignals(
    { body: "Info", ocr_status: "partial", ocr_text: "CARI NMAX BERAU" },
    listings,
  );
  expect(result.candidate).toBe(false);
  expect(result.matches).toEqual([]);
  expect(assessBuyerSignals({ body: "Cari Nmax Berau" }, listings).candidate).toBe(false);
  const failed = assessBuyerSignals(
    { body: "Info", ocr_status: "failed", ocr_text: "cari nmax" },
    listings,
  );
  expect(failed.candidate).toBe(false);
});
test("leaves search results unmodified and annotates feed results", () => {
  const search = { source: "search", results: [{ body: "cari motor" }] };
  expect(annotateBuyerSignals(search, listings)).toBe(search);
  const feed = annotateBuyerSignals(
    { source: "feed", results: [{ body: "cari motor" }] },
    listings,
  );
  expect(feed.results[0].buyer_signals.candidate).toBe(true);
});
test("marks only replies in a conversation and retains their branch context", () => {
  const result = annotateBuyerSignals(
    {
      source: "conversation",
      results: [
        { kind: "root", body: "cari motor Berau" },
        { kind: "quote", body: "cari Vario" },
        {
          kind: "reply",
          body: "Saya cari motor Vario di Berau",
          branch_key: "https://www.threads.com/@a/post/X",
        },
        { kind: "reply", body: "Jual motor, butuh uang" },
      ],
    },
    listings,
  );
  expect(result.results[0].buyer_signals).toBeUndefined();
  expect(result.results[1].buyer_signals).toBeUndefined();
  expect(result.results[2].buyer_signals.candidate).toBe(true);
  expect(result.results[2].buyer_signals.matches[0].id).toBe(12);
  expect(result.results[2].branch_key).toBe("https://www.threads.com/@a/post/X");
  expect(result.results[3].buyer_signals.candidate).toBe(false);
});

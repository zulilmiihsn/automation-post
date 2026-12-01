const INTENT =
  /\b(mencari|nyari|cari|butuh|mau\s+(?:beli|cari)|ingin\s+(?:beli|cari)|pengen\s+(?:beli|cari)|ada(?:kah)?\s+(?:yang|yg)\s+jual|info\s+(?:yang|yg)\s+jual)\b/i;
const MOTOR = /\b(motor|sepeda\s+motor|skuter|matic|moge)\b/i;
const LOCATION =
  /\b(berau|tanjung\s+redeb|tanjungredeb|teluk\s+bayur|sambaliung|gunung\s+tabur)\b/i;
const NEGATED =
  /\b(?:bukan|tidak|tak|gak|ga|nggak|enggak)\s+(?:sedang\s+|lagi\s+|mau\s+|ingin\s+)?(?:cari|nyari|mencari|butuh|beli)\b/i;
const SELLER =
  /\b(?:for\s+sale|ready\s+stock|jual\s+(?:motor|honda|yamaha|kawasaki|suzuki|vario|beat|nmax|aerox|scoopy|genio))\b/i;
const BRANDS = new Set(["honda", "yamaha", "kawasaki", "suzuki", "vespa"]);
const EXCLUDE = new Set([
  "motor",
  "matic",
  "bekas",
  "scooter",
  "surat",
  "lengkap",
  "tahun",
  "injeksi",
  "injection",
  "deluxe",
  "street",
  "unit",
  "dijual",
  "manual",
  "automatic",
  "merah",
  "hitam",
  "putih",
  "biru",
  "gen",
]);
function normalized(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();
}
function hasWord(text, word) {
  return new RegExp(
    `(^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^a-z0-9])`,
    "i",
  ).test(text);
}
function listingModels(listings) {
  return (Array.isArray(listings) ? listings : [])
    .filter(
      (item) =>
        item &&
        item.isActive !== false &&
        item.isActive !== 0 &&
        /motor/i.test(String(item.attributes?.["Jenis kendaraan"] || item.category || "")),
    )
    .map((item) => {
      const words = normalized(item.title).match(/[a-z0-9]+/g) || [];
      const brand = words.findIndex((word) => BRANDS.has(word));
      const candidates = brand >= 0 ? words.slice(brand + 1) : words;
      const model = candidates.find(
        (word) =>
          !EXCLUDE.has(word) &&
          !BRANDS.has(word) &&
          !/^\d+$/.test(word) &&
          (word.length >= 4 || word === "mio"),
      );
      return model ? { id: Number(item.id), title: String(item.title || ""), model } : null;
    })
    .filter((item) => item && Number.isSafeInteger(item.id) && item.id > 0);
}
function assessBuyerSignals(row, listings) {
  const sources = [{ label: "teks posting", text: normalized(row.body) }];
  if (["ok", "partial"].includes(row.ocr_status) && row.ocr_text)
    sources.push({
      label: row.ocr_status === "partial" ? "OCR parsial" : "OCR",
      text: normalized(row.ocr_text),
    });
  const intent = sources.find(
    (s) =>
      INTENT.test(s.text) &&
      !NEGATED.test(s.text) &&
      (!SELLER.test(s.text) ||
        /\b(?:ada(?:kah)?|cari(?:kan)?)\s+(?:yang|yg)\s+jual\b/i.test(s.text)),
  );
  const location = sources
    .map((s) => ({ source: s.label, match: s.text.match(LOCATION) }))
    .find((s) => s.match);
  const matches = [];
  for (const listing of listingModels(listings)) {
    const source = sources.find((s) => hasWord(s.text, listing.model));
    if (source) matches.push({ ...listing, source: source.label });
  }
  matches.sort((a, b) => b.id - a.id);
  const motor =
    sources.find((s) => MOTOR.test(s.text)) ||
    (matches.length ? { label: matches[0].source } : null);
  const candidate = Boolean(intent && motor);
  const reasons = [];
  if (intent) reasons.push(`Kata mencari/membeli (${intent.label})`);
  if (motor) reasons.push(`Motor atau model disebut (${motor.label})`);
  if (location) reasons.push(`Lokasi disebut: ${location.match[0]} (${location.source})`);
  if (matches.length)
    reasons.push(`Model listing cocok (${[...new Set(matches.map((m) => m.source))].join(", ")})`);
  return {
    candidate,
    score: candidate ? 100 + (location ? 10 : 0) + (matches.length ? 20 : 0) : 0,
    reasons,
    matches: matches.slice(0, 5).map(({ id, title }) => ({ id, title })),
  };
}
function annotateBuyerSignals(search, listings) {
  if (!search || !["feed", "conversation", "agent"].includes(search.source)) return search;
  return {
    ...search,
    results: search.results.map((row) =>
      search.source === "conversation" && row.kind !== "reply"
        ? row
        : { ...row, buyer_signals: assessBuyerSignals(row, listings) },
    ),
  };
}
module.exports = { assessBuyerSignals, annotateBuyerSignals };

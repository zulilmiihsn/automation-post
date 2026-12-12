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
        normalized(item.attributes?.["Jenis kendaraan"]) === "sepeda motor",
    )
    .map((item) => {
      const words = normalized(item.title).match(/[a-z0-9]+/g) || [];
      const brand = words.findIndex((word) => BRANDS.has(word));
      if (brand < 0) return null;
      const candidates = words.slice(brand + 1);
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
  const text = normalized(row.body);
  const intent =
    INTENT.test(text) &&
    !NEGATED.test(text) &&
    (!SELLER.test(text) || /\b(?:ada(?:kah)?|cari(?:kan)?)\s+(?:yang|yg)\s+jual\b/i.test(text));
  const location = text.match(LOCATION);
  const matches = listingModels(listings).filter((listing) => hasWord(text, listing.model));
  matches.sort((a, b) => b.id - a.id);
  const motor = MOTOR.test(text);
  const candidate = intent && motor;
  const reasons = [];
  if (intent) reasons.push("Kata mencari/membeli (teks posting)");
  if (motor) reasons.push("Motor disebut (teks posting)");
  if (location) reasons.push(`Lokasi disebut: ${location[0]} (teks posting)`);
  if (matches.length) reasons.push("Model listing cocok (teks posting)");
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

// Strict price parsing: one path, no magnitude guessing. Accepted forms:
// optional single leading "Rp"/"Rp." prefix followed by:
// - explicit unit (jt/juta/rb/ribu) with optional single decimal separator and 1-2 digits
// - thousand-grouped integer with one consistent separator (all dots or all commas, groups of 3)
// - plain digits
// Anything else (including non-positive or unsafe integers) is rejected ("").
const GROUPED_PRICE_RE = /^[1-9]\d{0,2}([.,])\d{3}(?:\1\d{3})*$/;

function normalizeListingPrice(price) {
  if (typeof price !== "string" && typeof price !== "number") return "";
  if (typeof price === "number" && (!Number.isFinite(price) || price <= 0)) return "";

  const value = String(price)
    .trim()
    .toLowerCase()
    .replace(/^rp\.?\s*/i, "")
    .trim();
  if (!value) return "";

  const unitMatch = value.match(/^(0|[1-9]\d*)(?:[.,](\d{1,2}))?\s*(jt|juta|rb|ribu)$/);
  if (unitMatch) {
    const wholeStr = unitMatch[1];
    const fracStr = unitMatch[2] || "";
    const unit = unitMatch[3];
    const whole = Number(wholeStr);
    const multiplier = unit === "jt" || unit === "juta" ? 1_000_000 : 1_000;
    const fracScaled = fracStr ? Number(fracStr.padEnd(2, "0")) * (multiplier / 100) : 0;
    const amount = whole * multiplier + fracScaled;
    return Number.isSafeInteger(whole) && Number.isSafeInteger(amount) && amount > 0
      ? String(amount)
      : "";
  }

  if (GROUPED_PRICE_RE.test(value)) {
    const amount = Number(value.replace(/[.,]/g, ""));
    return Number.isSafeInteger(amount) && amount > 0 ? String(amount) : "";
  }

  if (/^[1-9]\d*$/.test(value)) {
    const amount = Number(value);
    return Number.isSafeInteger(amount) && amount > 0 ? String(amount) : "";
  }

  return "";
}

function formatPriceNatural(price) {
  if (!price && price !== 0) return "";
  const digits = String(price)
    .trim()
    .replace(/[^0-9]/g, "");
  const amount = Number.parseInt(digits, 10);
  if (!Number.isSafeInteger(amount) || amount === 0) return price;

  if (amount >= 1_000_000) {
    const millions = amount / 1_000_000;
    return `${millions.toLocaleString("id-ID", { maximumFractionDigits: 2 })} jt`;
  }
  return `Rp ${amount.toLocaleString("id-ID")}`;
}

function sanitizeListingDescription(description) {
  if (!description) return "";
  const pricePattern =
    /Harga\s+(?:Rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?(?:\s*(?:jt|juta|rb|ribu))?)/gi;
  return String(description).replace(pricePattern, (match, rawPrice) => {
    const hasUnit = /\b(?:jt|juta|rb|ribu)\b/i.test(rawPrice);
    const grouped = GROUPED_PRICE_RE.test(rawPrice.trim());
    const digits = rawPrice.replace(/[^0-9]/g, "");
    if (!hasUnit && !grouped && digits.length < 6) return match;

    const normalized = normalizeListingPrice(rawPrice);
    return normalized ? `Harga ${formatPriceNatural(normalized)}` : match;
  });
}

module.exports = { formatPriceNatural, normalizeListingPrice, sanitizeListingDescription };

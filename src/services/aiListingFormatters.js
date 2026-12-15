// Strict price parsing: one path, no magnitude guessing. Accepted forms:
// explicit unit (jt/juta/rb/ribu), Indonesian thousand-grouped integer
// ("12.500.000", "150.000"), or plain digits. Anything else is rejected
// ("") so callers fail closed instead of publishing a guessed price.
function normalizeListingPrice(price) {
  if (!price && price !== 0) return "";
  const value = String(price).trim().toLowerCase().replace(/rp\.?/g, "").trim();

  const unitMatch = value.match(/^([\d.,]+)\s*(jt|juta|rb|ribu)$/);
  if (unitMatch) {
    const parsed = unitMatch[1].replace(/,(\d{1,2})$/, ".$1");
    const amount = Number.parseFloat(parsed);
    if (!Number.isFinite(amount) || amount <= 0) return "";
    const multiplier = unitMatch[2] === "jt" || unitMatch[2] === "juta" ? 1_000_000 : 1_000;
    return String(Math.round(amount * multiplier));
  }

  if (/^\d{1,3}([.,]\d{3})+$/.test(value)) {
    const amount = Number.parseInt(value.replace(/[.,]/g, ""), 10);
    return Number.isSafeInteger(amount) && amount > 0 ? String(amount) : "";
  }

  if (/^\d+$/.test(value)) {
    const amount = Number.parseInt(value, 10);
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
    const grouped = /^\d{1,3}([.,]\d{3})+$/.test(rawPrice.trim());
    const digits = rawPrice.replace(/[^0-9]/g, "");
    if (!hasUnit && !grouped && digits.length < 6) return match;

    const normalized = normalizeListingPrice(rawPrice);
    return normalized ? `Harga ${formatPriceNatural(normalized)}` : match;
  });
}

module.exports = { formatPriceNatural, normalizeListingPrice, sanitizeListingDescription };

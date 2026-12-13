export function formatRupiah(value, emptyFallback = "Rp 0") {
  if (value === null || value === undefined || value === "") return emptyFallback;
  const numeric = typeof value === "string" ? Number(value.replace(/[^0-9]/g, "")) : Number(value);
  if (Number.isNaN(numeric)) return emptyFallback;
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(numeric);
}
